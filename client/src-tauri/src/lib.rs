use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

#[cfg(windows)]
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager, RunEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;

#[cfg(unix)]
use std::os::unix::{fs::OpenOptionsExt, fs::PermissionsExt, process::CommandExt};
#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const SERVICE_ADDR: &str = "127.0.0.1:38080";
const ACTIVE_PROFILE_FILE: &str = "active-profile.json";
const PROFILE_REGISTRY_FILE: &str = "profiles.json";
static DWS_INSTALL_LOCK: Mutex<()> = Mutex::new(());
static SAVE_JSON_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ProfileRecord {
    profile: String,
    corp_id: String,
    corp_name: String,
    user_id: String,
    user_name: String,
    status: String,
    expires_at: Option<String>,
    last_used_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileSummary {
    profile: String,
    corp_id: String,
    corp_name: String,
    user_id: String,
    user_name: String,
    status: String,
    expires_at: Option<String>,
    last_used_at: Option<String>,
    pending_count: usize,
    local_data: bool,
    active: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LoginResult {
    profiles: Vec<ProfileSummary>,
    current_profile: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DwsVersionInfo {
    installed: bool,
    rollback_available: bool,
    upgrade_supported: bool,
    maintenance_hint: String,
    current: String,
    latest: String,
    update_available: bool,
    checked_at: Option<String>,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DwsUpgradeResult {
    success: bool,
    old_version: String,
    new_version: String,
    backup_path: Option<String>,
    smoke_failures: Vec<String>,
    message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DwsBackupRecord {
    original: String,
    backup: String,
    version: String,
}

pub struct ServiceProcess {
    child: Mutex<Option<Child>>,
    token: String,
    managed: bool,
    global_dir: PathBuf,
    data_dir: Mutex<Option<PathBuf>>,
    profile: Mutex<Option<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapInfo {
    pub base_url: String,
    pub token: String,
    pub managed: bool,
    pub data_dir: String,
    pub profile: Option<String>,
    pub needs_profile: bool,
}

#[cfg(windows)]
fn dpapi_protect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CryptProtectData};
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            0,
            &mut output,
        )
    };
    if ok == 0 {
        return Err("DPAPI 加密失败".to_string());
    }
    let bytes =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe {
        LocalFree(output.pbData as *mut core::ffi::c_void);
    }
    Ok(bytes)
}

#[cfg(windows)]
fn dpapi_unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CryptUnprotectData};
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            0,
            &mut output,
        )
    };
    if ok == 0 {
        return Err("DPAPI 解密失败".to_string());
    }
    let bytes =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe {
        LocalFree(output.pbData as *mut core::ffi::c_void);
    }
    Ok(bytes)
}

#[cfg(windows)]
fn write_protected_token(path: &Path, token: &str) -> std::io::Result<()> {
    if let Ok(protected) = dpapi_protect(token.as_bytes()) {
        return fs::write(path, format!("dpapi:{}", STANDARD.encode(protected)));
    }
    fs::write(path, token)
}

#[cfg(unix)]
fn write_protected_token(path: &Path, token: &str) -> std::io::Result<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)?;
    file.set_permissions(fs::Permissions::from_mode(0o600))?;
    file.write_all(token.as_bytes())
}

fn load_or_create_token(dir: &Path) -> std::io::Result<String> {
    let path = dir.join("install-token");
    if let Ok(existing) = fs::read_to_string(&path) {
        let trimmed = existing.trim();
        #[cfg(windows)]
        if let Some(encoded) = trimmed.strip_prefix("dpapi:")
            && let Ok(decoded) = STANDARD.decode(encoded)
            && let Ok(token) = dpapi_unprotect(&decoded)
            && let Ok(token) = String::from_utf8(token)
            && token.len() >= 32
        {
            return Ok(token);
        }
        if trimmed.len() >= 32 && !trimmed.starts_with("dpapi:") {
            #[cfg(windows)]
            write_protected_token(&path, trimmed)?;
            #[cfg(unix)]
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
            return Ok(trimmed.to_string());
        }
    }
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    fs::create_dir_all(dir)?;
    write_protected_token(&path, &token)?;
    Ok(token)
}

fn configured_dws_binary() -> Option<String> {
    std::env::var("DWS_BIN")
        .ok()
        .filter(|value| !value.trim().is_empty())
}

fn find_dws_binary() -> String {
    if let Some(binary) = configured_dws_binary() {
        return binary;
    }
    if let Some(binary) = downloaded_dws_binary().filter(|path| path.is_file()) {
        return binary.to_string_lossy().into_owned();
    }
    platform_dws_binary()
}

#[cfg(windows)]
fn downloaded_dws_binary() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|appdata| {
        PathBuf::from(appdata)
            .join("npm")
            .join("node_modules")
            .join("dingtalk-workspace-cli")
            .join("vendor")
            .join("dws.exe")
    })
}

#[cfg(not(windows))]
fn downloaded_dws_binary() -> Option<PathBuf> {
    std::env::home_dir().map(|home| home.join(".dws/bin/dws"))
}

#[cfg(windows)]
fn platform_dws_binary() -> String {
    if let Some(home) = std::env::home_dir() {
        let managed = home.join(".dws").join("bin").join("dws.exe");
        if managed.is_file() {
            return managed.to_string_lossy().into_owned();
        }
    }
    "dws.exe".to_string()
}

#[cfg(target_os = "macos")]
fn platform_dws_binary() -> String {
    fn resolve(bin_dir: PathBuf) -> Option<PathBuf> {
        let launcher = bin_dir.join("dws");
        let resolved = launcher.canonicalize().ok()?;
        if resolved.file_name().is_some_and(|name| name == "dws.js") {
            // npm 启动器依赖 Node 的 PATH，直接使用随包安装的原生二进制。
            let native = resolved.parent()?.parent()?.join("vendor/dws");
            return native.is_file().then_some(native);
        }
        resolved.is_file().then_some(launcher)
    }

    let path = std::env::var_os("PATH").unwrap_or_default();
    let home = std::env::home_dir();
    let bin_dirs = std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .chain(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from))
        .chain(home.iter().map(|dir| dir.join(".local/bin")));
    if let Some(binary) = bin_dirs.into_iter().find_map(resolve) {
        return binary.to_string_lossy().into_owned();
    }

    // Finder 启动的应用通常没有 nvm 添加的 PATH。
    if let Some(nvm_dir) = std::env::var_os("NVM_DIR")
        .map(PathBuf::from)
        .or_else(|| home.map(|dir| dir.join(".nvm")))
        && let Ok(versions) = fs::read_dir(nvm_dir.join("versions/node"))
    {
        let binary = versions
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name();
                let mut parts = name.to_str()?.strip_prefix('v')?.split('.');
                let version = (
                    parts.next()?.parse::<u32>().ok()?,
                    parts.next()?.parse::<u32>().ok()?,
                    parts.next()?.parse::<u32>().ok()?,
                );
                Some((version, resolve(entry.path().join("bin"))?))
            })
            .max_by_key(|(version, _)| *version);
        if let Some((_, binary)) = binary {
            return binary.to_string_lossy().into_owned();
        }
    }
    "dws".to_string()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn platform_dws_binary() -> String {
    "dws".to_string()
}

#[cfg(windows)]
fn find_npm() -> String {
    if let Some(program_files) = std::env::var_os("ProgramFiles") {
        let candidate = PathBuf::from(program_files).join("nodejs").join("npm.cmd");
        if candidate.exists() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let candidate = PathBuf::from(appdata).join("npm").join("npm.cmd");
        if candidate.exists() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    "npm.cmd".to_string()
}

fn read_dws_version(binary: impl AsRef<std::ffi::OsStr>) -> Option<String> {
    let mut command = Command::new(binary);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command
        .arg("--version")
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|version| !version.is_empty())
}

#[tauri::command]
async fn dws_is_installed() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| read_dws_version(find_dws_binary()).is_some())
        .await
        .map_err(|error| error.to_string())
}

fn query_dws_version() -> Result<DwsVersionInfo, String> {
    let Some(current) = read_dws_version(find_dws_binary()) else {
        return Ok(DwsVersionInfo {
            installed: false,
            rollback_available: false,
            upgrade_supported: false,
            maintenance_hint: String::new(),
            current: String::new(),
            latest: String::new(),
            update_available: false,
            checked_at: None,
            message: "尚未安装 DWS".to_string(),
        });
    };
    let value = match run_dws(&["auth", "status", "-f", "json"]) {
        Ok(value) => value,
        Err(error) => {
            return Ok(DwsVersionInfo {
                installed: true,
                rollback_available: false,
                upgrade_supported: false,
                maintenance_hint: String::new(),
                current: current.clone(),
                latest: current,
                update_available: false,
                checked_at: None,
                message: error,
            });
        }
    };
    let current_from_status = value
        .pointer("/version_check/current")
        .and_then(Value::as_str)
        .unwrap_or(&current)
        .to_string();
    let latest = value
        .pointer("/version_check/latest")
        .and_then(Value::as_str)
        .unwrap_or(&current)
        .to_string();
    let update_available = value
        .pointer("/version_check/status")
        .and_then(Value::as_str)
        .map(|status| status == "update_available")
        .unwrap_or(false);
    let checked_at = value
        .pointer("/version_check/checked_at")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let message = value
        .pointer("/_notice/update/message")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Ok(DwsVersionInfo {
        installed: true,
        rollback_available: false,
        upgrade_supported: false,
        maintenance_hint: String::new(),
        current: current_from_status,
        latest,
        update_available,
        checked_at,
        message,
    })
}

fn dws_asset_name() -> Result<&'static str, String> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Ok("dws-windows-amd64.zip"),
        ("windows", "aarch64") => Ok("dws-windows-arm64.zip"),
        ("macos", "x86_64") => Ok("dws-darwin-amd64.tar.gz"),
        ("macos", "aarch64") => Ok("dws-darwin-arm64.tar.gz"),
        ("linux", "x86_64") => Ok("dws-linux-amd64.tar.gz"),
        ("linux", "aarch64") => Ok("dws-linux-arm64.tar.gz"),
        (os, arch) => Err(format!("DWS 暂不支持当前设备：{os}/{arch}")),
    }
}

fn download_file(url: &str, path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    let mut command = Command::new("curl.exe");
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    #[cfg(not(windows))]
    let mut command = Command::new("curl");
    let output = command
        .args([
            "--disable",
            "--fail",
            "--location",
            "--silent",
            "--show-error",
            "--proto",
            "=https",
            "--connect-timeout",
            "15",
            "--retry",
            "2",
            "--max-time",
            "300",
            "--output",
        ])
        .arg(path)
        .arg(url)
        .output()
        .map_err(|error| format!("启动下载失败：{error}"))?;
    if !output.status.success() {
        let _ = fs::remove_file(path);
        return Err(format!(
            "下载失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

fn extract_dws_archive(archive: &Path, destination: &Path) -> Result<(), String> {
    fs::create_dir_all(destination).map_err(|error| error.to_string())?;
    #[cfg(windows)]
    let result = {
        Command::new("powershell.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .env("LAWLIET_DWS_ARCHIVE", archive)
            .env("LAWLIET_DWS_EXTRACT_DIR", destination)
            .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath $env:LAWLIET_DWS_ARCHIVE -DestinationPath $env:LAWLIET_DWS_EXTRACT_DIR"])
            .output()
    };
    #[cfg(not(windows))]
    let result = Command::new("tar")
        .args(["-xzf"])
        .arg(archive)
        .arg("-C")
        .arg(destination)
        .output();
    let output = result.map_err(|error| format!("解压 DWS 文件失败：{error}"))?;
    if !output.status.success() {
        return Err(format!(
            "解压 DWS 文件失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

fn find_extracted_dws(dir: &Path) -> Option<PathBuf> {
    for entry in fs::read_dir(dir).ok()?.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() {
            if let Some(binary) = find_extracted_dws(&path) {
                return Some(binary);
            }
        } else if kind.is_file()
            && entry.file_name() == if cfg!(windows) { "dws.exe" } else { "dws" }
        {
            return Some(path);
        }
    }
    None
}

fn install_dws_binary() -> Result<String, String> {
    if let Some(version) = read_dws_version(find_dws_binary()) {
        return Ok(version);
    }
    if configured_dws_binary().is_some() {
        return Err("DWS_BIN 指向的 DWS 无法运行，请检查该路径后重试".to_string());
    }
    let target = downloaded_dws_binary().ok_or("无法定位 DWS 安装目录")?;
    download_dws_binary(&target)
}

fn download_dws_binary(target: &Path) -> Result<String, String> {
    let asset = dws_asset_name()?;
    let install_dir = target.parent().ok_or("无法定位 DWS 安装目录")?;
    fs::create_dir_all(install_dir).map_err(|error| error.to_string())?;
    let temp_dir = install_dir.join(format!(".lawliet-dws-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&temp_dir).map_err(|error| error.to_string())?;
    let result = (|| {
        let manifest_path = temp_dir.join("package.json");
        download_file(
            "https://unpkg.com/dingtalk-workspace-cli@latest/package.json",
            &manifest_path,
        )?;
        let manifest: Value =
            serde_json::from_slice(&fs::read(&manifest_path).map_err(|error| error.to_string())?)
                .map_err(|error| format!("读取 DWS 版本信息失败：{error}"))?;
        let version = manifest
            .get("version")
            .and_then(Value::as_str)
            .ok_or("DWS 版本信息缺少版本号")?;
        let asset_info = manifest
            .pointer(&format!("/dwsUpgrade/assets/{asset}"))
            .ok_or("DWS 版本信息中没有当前设备的安装包")?;
        let expected_hash = asset_info
            .get("sha256")
            .and_then(Value::as_str)
            .ok_or("DWS 安装包缺少校验值")?;
        let archive = temp_dir.join(asset);
        let url = format!("https://unpkg.com/dingtalk-workspace-cli@{version}/assets/{asset}");
        download_file(&url, &archive)?;
        let mut file = fs::File::open(&archive).map_err(|error| error.to_string())?;
        let mut hasher = Sha256::new();
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            let read = file.read(&mut buffer).map_err(|error| error.to_string())?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
        }
        let actual_hash = format!("{:x}", hasher.finalize());
        if actual_hash != expected_hash {
            return Err("DWS 安装包校验失败，请重试".to_string());
        }
        let extracted = temp_dir.join("extracted");
        extract_dws_archive(&archive, &extracted)?;
        let binary = find_extracted_dws(&extracted).ok_or("安装包中没有找到 DWS 程序")?;
        #[cfg(unix)]
        fs::set_permissions(&binary, fs::Permissions::from_mode(0o755))
            .map_err(|error| error.to_string())?;
        read_dws_version(&binary).ok_or("下载的 DWS 无法在当前设备运行")?;
        fs::rename(&binary, target).map_err(|error| format!("安装 DWS 程序失败：{error}"))?;
        Ok(version.to_string())
    })();
    let _ = fs::remove_dir_all(&temp_dir);
    result
}

#[tauri::command]
async fn dws_install(state: tauri::State<'_, ServiceProcess>) -> Result<String, String> {
    let version = tauri::async_runtime::spawn_blocking(|| {
        let _install = DWS_INSTALL_LOCK
            .try_lock()
            .map_err(|_| "DWS 正在安装，请稍候".to_string())?;
        install_dws_binary()
    })
    .await
    .map_err(|error| error.to_string())??;
    let profile = state
        .profile
        .lock()
        .ok()
        .and_then(|value| value.clone())
        .or_else(|| read_active_profile(&state.global_dir));
    if let Some(profile) = profile {
        if let Err(error) = restart_service(&state, &profile) {
            log::warn!("DWS 已安装，本地服务启动失败：{error}");
        }
    }
    Ok(version)
}

fn run_dws(args: &[&str]) -> Result<Value, String> {
    let mut command = Command::new(find_dws_binary());
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    let output = command
        .args(args)
        .output()
        .map_err(|error| format!("启动 DWS 失败：{error}"))?;
    if !output.status.success() {
        return Err(format!(
            "DWS 命令失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str(stdout.trim())
        .map_err(|error| format!("DWS 返回非 JSON：{error}: {stdout}"))
}

fn run_dws_with_profile(args: &[&str], profile: &str) -> Result<Value, String> {
    let mut full = vec!["--profile", profile];
    full.extend(args);
    run_dws(&full)
}

fn dws_version_text() -> String {
    read_dws_version(find_dws_binary()).unwrap_or_default()
}

fn find_service_binary() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let suffix = std::env::consts::EXE_SUFFIX;
    let name = format!("twin-service{suffix}");
    let workspace_debug = dir.join("../../../../target/debug").join(&name);
    let bundled = dir.join("binaries").join(format!(
        "twin-service-{}{suffix}",
        env!("TAURI_BUILD_TARGET")
    ));
    let local = dir.join(&name);
    let workspace_release = dir.join("../../../../target/release").join(&name);
    // 开发模式下优先使用刚构建的 workspace 二进制，避免旧 sidecar 副本覆盖新代码。
    let candidates = if cfg!(debug_assertions) {
        [workspace_debug, bundled, local, workspace_release]
    } else {
        [local, bundled, workspace_release, workspace_debug]
    };
    candidates.into_iter().find(|path| path.is_file())
}

fn service_is_running() -> bool {
    let Ok(mut addrs) = SERVICE_ADDR.to_socket_addrs() else {
        return false;
    };
    let Some(addr) = addrs.next() else {
        return false;
    };
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn wait_for_service() -> bool {
    for _ in 0..25 {
        if service_is_running() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    false
}

fn profile_slug(profile: &str) -> String {
    profile
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect()
}

fn profile_data_dir(global_dir: &Path, profile: &str) -> PathBuf {
    global_dir.join("profiles").join(profile_slug(profile))
}

fn profile_workspace_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("workspaces")
}

fn read_active_profile(global_dir: &Path) -> Option<String> {
    let path = global_dir.join(ACTIVE_PROFILE_FILE);
    let raw = fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&raw).ok()?;
    value
        .get("profile")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
}

fn write_active_profile(global_dir: &Path, profile: Option<&str>) -> Result<(), String> {
    fs::create_dir_all(global_dir).map_err(|error| error.to_string())?;
    let path = global_dir.join(ACTIVE_PROFILE_FILE);
    let payload = match profile {
        Some(profile) => json!({ "profile": profile }),
        None => json!({ "profile": null }),
    };
    fs::write(
        path,
        serde_json::to_vec_pretty(&payload).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())
}

fn load_registry(global_dir: &Path) -> Vec<ProfileRecord> {
    let path = global_dir.join(PROFILE_REGISTRY_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<ProfileRecord>>(&raw).ok())
        .unwrap_or_default()
}

fn save_registry(global_dir: &Path, records: &[ProfileRecord]) -> Result<(), String> {
    fs::create_dir_all(global_dir).map_err(|error| error.to_string())?;
    let path = global_dir.join(PROFILE_REGISTRY_FILE);
    let payload = serde_json::to_vec_pretty(records).map_err(|error| error.to_string())?;
    fs::write(path, payload).map_err(|error| error.to_string())
}

fn pending_count(data_dir: &Path) -> usize {
    let path = data_dir.join("tasks.json");
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|value| value.as_array().cloned())
        .map(|tasks| {
            tasks
                .iter()
                .filter(|task| task.get("state").and_then(Value::as_str) == Some("awaiting_owner"))
                .count()
        })
        .unwrap_or(0)
}

fn migrate_legacy_data(global_dir: &Path, data_dir: &Path) -> Result<(), String> {
    if data_dir.join("tasks.json").exists() {
        return Ok(());
    }
    fs::create_dir_all(data_dir).map_err(|error| error.to_string())?;
    for name in [
        "tasks.json",
        "memory.json",
        "settings.json",
        "persona.json",
        "persona_bootstrap.json",
        "observations.json",
        "risk_rules.json",
    ] {
        let source = global_dir.join(name);
        if source.exists() {
            let _ = fs::copy(source, data_dir.join(name));
        }
    }
    Ok(())
}

fn sync_profiles(global_dir: &Path) -> Result<Vec<ProfileSummary>, String> {
    let raw = run_dws(&["profile", "list", "-f", "json"])?;
    let current = raw
        .get("currentProfile")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let mut records: BTreeMap<String, ProfileRecord> = load_registry(global_dir)
        .into_iter()
        .map(|record| (record.profile.clone(), record))
        .collect();
    for item in raw
        .get("profiles")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
    {
        let Some(profile) = item.get("profile").and_then(Value::as_str) else {
            continue;
        };
        let record = ProfileRecord {
            profile: profile.to_string(),
            corp_id: item
                .get("corpId")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            corp_name: item
                .get("corpName")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            user_id: item
                .get("userId")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            user_name: item
                .get("userName")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            status: item
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("active")
                .to_string(),
            expires_at: item
                .get("expiresAt")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned),
            last_used_at: item
                .get("lastUsedAt")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned),
        };
        records.insert(profile.to_string(), record);
    }
    let active_profile = read_active_profile(global_dir).or(current);
    for record in records.values_mut() {
        if record.status != "active" {
            continue;
        }
        if !raw
            .get("profiles")
            .and_then(Value::as_array)
            .map(|profiles| {
                profiles.iter().any(|item| {
                    item.get("profile").and_then(Value::as_str) == Some(record.profile.as_str())
                })
            })
            .unwrap_or(false)
        {
            record.status = "logged_out".to_string();
        }
    }
    let mut values: Vec<ProfileRecord> = records.into_values().collect();
    values.sort_by(|a, b| {
        let active_a = Some(a.profile.as_str()) == active_profile.as_deref();
        let active_b = Some(b.profile.as_str()) == active_profile.as_deref();
        active_b
            .cmp(&active_a)
            .then_with(|| a.corp_name.cmp(&b.corp_name))
            .then_with(|| a.user_name.cmp(&b.user_name))
    });
    save_registry(global_dir, &values)?;
    Ok(values
        .into_iter()
        .map(|record| {
            let data_dir = profile_data_dir(global_dir, &record.profile);
            ProfileSummary {
                active: Some(record.profile.as_str()) == active_profile.as_deref(),
                pending_count: pending_count(&data_dir),
                local_data: data_dir.exists(),
                profile: record.profile,
                corp_id: record.corp_id,
                corp_name: record.corp_name,
                user_id: record.user_id,
                user_name: record.user_name,
                status: record.status,
                expires_at: record.expires_at,
                last_used_at: record.last_used_at,
            }
        })
        .collect())
}

fn start_service(
    global_dir: &Path,
    data_dir: &Path,
    token: &str,
    profile: &str,
) -> Result<Option<Child>, String> {
    if service_is_running() {
        return Ok(None);
    }
    let Some(binary) = find_service_binary() else {
        return Err("未找到本地服务 twin-service".to_string());
    };
    let workspace = profile_workspace_dir(data_dir);
    fs::create_dir_all(&workspace).map_err(|error| format!("创建工作区失败：{error}"))?;
    let mut command = Command::new(binary);
    command
        .arg("--bind")
        .arg(SERVICE_ADDR)
        .arg("--token")
        .arg(token)
        .arg("--data-dir")
        .arg(data_dir)
        .arg("--global-data-dir")
        .arg(global_dir)
        .arg("--workspace-root")
        .arg(&workspace)
        .arg("--dws-bin")
        .arg(find_dws_binary())
        .arg("--dws-profile")
        .arg(profile)
        .arg("--listen-im")
        .arg("--auto-propose-messages")
        .arg("--exit-on-stdin-close")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    #[cfg(unix)]
    command.process_group(0);
    command
        .spawn()
        .map(Some)
        .map_err(|error| format!("启动本地服务失败：{error}"))
}

fn stop_service(state: &ServiceProcess) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            #[cfg(windows)]
            {
                let _ = Command::new("taskkill")
                    .args(["/PID", &child.id().to_string(), "/T", "/F"])
                    .output();
            }
            #[cfg(unix)]
            {
                // 先关闭 stdin，让服务有机会注销 DWS 监听。
                drop(child.stdin.take());
                for _ in 0..15 {
                    match child.try_wait() {
                        Ok(Some(_)) => return,
                        Ok(None) => std::thread::sleep(Duration::from_millis(100)),
                        Err(_) => break,
                    }
                }
                let _ = Command::new("/bin/kill")
                    .args(["-KILL", "--", &format!("-{}", child.id())])
                    .output();
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[cfg(windows)]
fn stop_dws_processes() {
    let _ = Command::new("taskkill")
        .args(["/IM", "dws.exe", "/T", "/F"])
        .output();
    std::thread::sleep(Duration::from_millis(800));
}

fn restart_service(state: &ServiceProcess, profile: &str) -> Result<BootstrapInfo, String> {
    let data_dir = profile_data_dir(&state.global_dir, profile);
    migrate_legacy_data(&state.global_dir, &data_dir)?;
    stop_service(state);
    write_active_profile(&state.global_dir, Some(profile))?;
    let child = start_service(&state.global_dir, &data_dir, &state.token, profile)?;
    if let Ok(mut guard) = state.child.lock() {
        *guard = child;
    }
    if let Ok(mut guard) = state.data_dir.lock() {
        *guard = Some(data_dir.clone());
    }
    if let Ok(mut guard) = state.profile.lock() {
        *guard = Some(profile.to_string());
    }
    let _ = wait_for_service();
    Ok(BootstrapInfo {
        base_url: format!("http://{SERVICE_ADDR}"),
        token: state.token.clone(),
        managed: service_is_running(),
        data_dir: data_dir.to_string_lossy().into_owned(),
        profile: Some(profile.to_string()),
        needs_profile: false,
    })
}

fn login_dws(app: &tauri::AppHandle, device: bool) -> Result<(), String> {
    let mut command = Command::new(find_dws_binary());
    command.arg("auth").arg("login");
    if device {
        command.arg("--device").arg("--no-browser");
    }
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    let mut child = command
        .spawn()
        .map_err(|error| format!("启动 DWS 登录失败：{error}"))?;
    let stderr = child.stderr.take();
    let stderr_app = app.clone();
    let stderr_handle = stderr.map(|stderr| {
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                let _ = stderr_app.emit(
                    "dws-login-output",
                    json!({ "stream": "stderr", "line": line }),
                );
            }
        })
    });
    if let Some(stdout) = child.stdout.take() {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let _ = app.emit(
                "dws-login-output",
                json!({ "stream": "stdout", "line": line }),
            );
        }
    }
    let status = child.wait().map_err(|error| error.to_string())?;
    if let Some(handle) = stderr_handle {
        let _ = handle.join();
    }
    if !status.success() {
        return Err(format!("DWS 登录失败，退出码 {:?}", status.code()));
    }
    Ok(())
}

#[tauri::command]
fn get_autostart(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|error| error.to_string())?;
    } else {
        manager.disable().map_err(|error| error.to_string())?;
    }
    manager.is_enabled().map_err(|error| error.to_string())
}

#[tauri::command]
fn set_pending_count(app: tauri::AppHandle, count: usize) {
    let label = if count > 0 {
        format!("Lawliet · {count} 条待确认")
    } else {
        "Lawliet · 钉钉数字分身".to_string()
    };
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(label.clone()));
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(&label);
    }
}

#[tauri::command]
fn notify_pending(app: tauri::AppHandle, title: String, body: String) {
    let _ = app.notification().builder().title(title).body(body).show();
}

#[tauri::command]
async fn save_json(
    window: tauri::WebviewWindow,
    filename: String,
    content: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _dialog = SAVE_JSON_LOCK
            .try_lock()
            .map_err(|_| "已有保存窗口打开".to_string())?;
        let selected = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("保存 JSON")
            .set_file_name(filename)
            .add_filter("JSON", &["json"])
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(None);
        };
        let path = selected.into_path().map_err(|error| error.to_string())?;
        #[cfg(unix)]
        let destination =
            path.with_file_name(format!(".lawliet-export-{}.tmp", uuid::Uuid::new_v4()));
        #[cfg(not(unix))]
        let destination = path.clone();
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        options.mode(0o600);
        let result = options
            .open(&destination)
            .and_then(|mut file| file.write_all(content.as_bytes()));
        #[cfg(unix)]
        let result = result
            .and_then(|_| fs::rename(&destination, &path))
            .inspect_err(|_| {
                let _ = fs::remove_file(&destination);
            });
        result.map_err(|error| format!("保存文件失败：{error}"))?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn open_web_link(url: String) -> Result<(), String> {
    let url = tauri::Url::parse(&url).map_err(|_| "链接格式无效".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("仅支持打开 HTTP 或 HTTPS 链接".to_string());
    }
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>).map_err(|error| error.to_string())
}

#[tauri::command]
async fn choose_directory(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let selected = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("选择媒体目录")
            .blocking_pick_folder();
        selected
            .map(|path| {
                path.into_path()
                    .map(|path| path.to_string_lossy().into_owned())
                    .map_err(|error| error.to_string())
            })
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn open_cached_media(
    state: tauri::State<'_, ServiceProcess>,
    filename: String,
) -> Result<(), String> {
    if filename.is_empty() || filename.contains(['/', '\\', ':']) || filename.contains("..") {
        return Err("附件文件名无效".to_string());
    }
    let data_dir = state
        .data_dir
        .lock()
        .map_err(|error| error.to_string())?
        .clone()
        .ok_or("当前没有活跃账号")?;
    let settings: Value = fs::read(data_dir.join("settings.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let configured = Path::new(settings["media_dir"].as_str().unwrap_or("work/media"));
    let primary = data_dir.join(configured);
    let legacy = std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join(configured);
    let path = [primary, legacy]
        .into_iter()
        .find_map(|root| {
            let root = root.canonicalize().ok()?;
            let path = root.join(&filename).canonicalize().ok()?;
            (path.starts_with(&root) && path.is_file()).then_some(path)
        })
        .ok_or("附件尚未下载或缓存已清理")?;
    let has_preview_app = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "jpg"
                    | "jpeg"
                    | "png"
                    | "gif"
                    | "webp"
                    | "bmp"
                    | "heic"
                    | "tiff"
                    | "pdf"
                    | "txt"
                    | "md"
                    | "json"
                    | "csv"
                    | "doc"
                    | "docx"
                    | "xls"
                    | "xlsx"
                    | "ppt"
                    | "pptx"
                    | "mp3"
                    | "mp4"
                    | "mov"
                    | "wav"
            )
        });
    if has_preview_app {
        tauri_plugin_opener::open_path(path, None::<&str>)
    } else {
        tauri_plugin_opener::reveal_item_in_dir(&path)
    }
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn bootstrap(state: tauri::State<'_, ServiceProcess>) -> BootstrapInfo {
    let profile = state.profile.lock().ok().and_then(|value| value.clone());
    let data_dir = state
        .data_dir
        .lock()
        .ok()
        .and_then(|value| value.clone())
        .unwrap_or_else(|| state.global_dir.clone());
    BootstrapInfo {
        base_url: format!("http://{SERVICE_ADDR}"),
        token: state.token.clone(),
        managed: state.managed || service_is_running(),
        data_dir: data_dir.to_string_lossy().into_owned(),
        needs_profile: profile.is_none() && !service_is_running(),
        profile,
    }
}

#[tauri::command]
async fn profiles_list(
    state: tauri::State<'_, ServiceProcess>,
) -> Result<Vec<ProfileSummary>, String> {
    let global_dir = state.global_dir.clone();
    tauri::async_runtime::spawn_blocking(move || sync_profiles(&global_dir))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn profiles_login(
    app: tauri::AppHandle,
    state: tauri::State<'_, ServiceProcess>,
    device: bool,
) -> Result<LoginResult, String> {
    let app_handle = app.clone();
    let login_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || login_dws(&login_app, device))
        .await
        .map_err(|error| error.to_string())??;
    let current_profile = tauri::async_runtime::spawn_blocking(|| {
        run_dws(&["profile", "list", "-f", "json"])
            .ok()
            .and_then(|value| {
                value
                    .get("currentProfile")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
    })
    .await
    .map_err(|error| error.to_string())?;
    if let Some(profile) = current_profile.clone() {
        let _ = restart_service(&state, &profile)?;
    }
    let global_dir = state.global_dir.clone();
    let profiles = tauri::async_runtime::spawn_blocking(move || sync_profiles(&global_dir))
        .await
        .map_err(|error| error.to_string())??;
    let _ = app_handle.emit("dws-login-finished", json!({ "profile": current_profile }));
    Ok(LoginResult {
        profiles,
        current_profile,
    })
}

#[tauri::command]
fn profiles_switch(
    state: tauri::State<'_, ServiceProcess>,
    profile: String,
) -> Result<BootstrapInfo, String> {
    let value = profile.trim();
    if value.is_empty() {
        return Err("profile 不能为空".to_string());
    }
    let profiles = sync_profiles(&state.global_dir)?;
    let target = profiles
        .iter()
        .find(|item| item.profile == value)
        .ok_or_else(|| "未找到该企业账号".to_string())?;
    if target.status != "active" {
        return Err("该企业已退出登录，请先重新登录".to_string());
    }
    restart_service(&state, value)
}

#[tauri::command]
async fn profiles_logout(
    state: tauri::State<'_, ServiceProcess>,
    profile: String,
) -> Result<Vec<ProfileSummary>, String> {
    let active = state.profile.lock().ok().and_then(|value| value.clone());
    if active.as_deref() == Some(profile.as_str()) {
        stop_service(&state);
        write_active_profile(&state.global_dir, None)?;
        if let Ok(mut guard) = state.profile.lock() {
            *guard = None;
        }
    }
    let logout_profile = profile.clone();
    tauri::async_runtime::spawn_blocking(move || {
        run_dws(&["auth", "logout", "--profile", &logout_profile])
    })
    .await
    .map_err(|error| error.to_string())??;
    let global_dir = state.global_dir.clone();
    let mut profiles = tauri::async_runtime::spawn_blocking(move || sync_profiles(&global_dir))
        .await
        .map_err(|error| error.to_string())??;
    for item in &mut profiles {
        if item.profile == profile {
            item.status = "logged_out".to_string();
            item.active = false;
        }
    }
    Ok(profiles)
}

#[tauri::command]
fn profiles_delete_data(
    state: tauri::State<'_, ServiceProcess>,
    profile: String,
    confirm: bool,
) -> Result<(), String> {
    if !confirm {
        return Err("删除数据必须显式确认".to_string());
    }
    let active = state.profile.lock().ok().and_then(|value| value.clone());
    if active.as_deref() == Some(profile.as_str()) {
        stop_service(&state);
        write_active_profile(&state.global_dir, None)?;
        if let Ok(mut guard) = state.profile.lock() {
            *guard = None;
        }
    }
    let data_dir = profile_data_dir(&state.global_dir, &profile);
    if data_dir.exists() {
        fs::remove_dir_all(&data_dir).map_err(|error| error.to_string())?;
    }
    let mut records = load_registry(&state.global_dir);
    records.retain(|record| record.profile != profile);
    save_registry(&state.global_dir, &records)?;
    Ok(())
}

#[tauri::command]
async fn dws_version_info(
    state: tauri::State<'_, ServiceProcess>,
) -> Result<DwsVersionInfo, String> {
    let global_dir = state.global_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut info = query_dws_version()?;
        #[cfg(target_os = "macos")]
        if info.installed {
            (
                info.upgrade_supported,
                info.rollback_available,
                info.maintenance_hint,
            ) = mac_dws::capabilities(&global_dir);
        }
        #[cfg(windows)]
        {
            info.upgrade_supported = info.installed;
            info.rollback_available = global_dir.join("dws-backup.json").is_file();
        }
        Ok(info)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(windows)]
fn backup_dws_binary(global_dir: &Path) -> Result<DwsBackupRecord, String> {
    let original = PathBuf::from(find_dws_binary());
    if !original.exists() {
        return Err(format!("未找到 DWS 二进制：{}", original.display()));
    }
    let version = dws_version_text();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let backup_dir = global_dir.join("backups");
    fs::create_dir_all(&backup_dir).map_err(|error| error.to_string())?;
    let backup = backup_dir.join(format!("dws.exe.bak-{stamp}"));
    fs::copy(&original, &backup).map_err(|error| format!("备份 DWS 失败：{error}"))?;
    let record = DwsBackupRecord {
        original: original.to_string_lossy().into_owned(),
        backup: backup.to_string_lossy().into_owned(),
        version,
    };
    fs::create_dir_all(global_dir).map_err(|error| error.to_string())?;
    fs::write(
        global_dir.join("dws-backup.json"),
        serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    Ok(record)
}

fn smoke_test_dws(profile: &str) -> Vec<String> {
    let checks = [
        ("auth status", vec!["auth", "status", "-f", "json"]),
        ("profile list", vec!["profile", "list", "-f", "json"]),
        ("calendar today", vec!["calendar", "+today", "-f", "json"]),
        (
            "todo related",
            vec!["todo", "+get-related-tasks", "-f", "json"],
        ),
        ("event status", vec!["event", "status", "-f", "json"]),
    ];
    checks
        .into_iter()
        .filter_map(|(name, args)| match run_dws_with_profile(&args, profile) {
            Ok(_) => None,
            Err(error) => Some(format!("{name}: {error}")),
        })
        .collect()
}

#[cfg(windows)]
#[tauri::command]
async fn dws_upgrade(state: tauri::State<'_, ServiceProcess>) -> Result<DwsUpgradeResult, String> {
    let profile = state
        .profile
        .lock()
        .ok()
        .and_then(|value| value.clone())
        .ok_or_else(|| "当前没有活跃企业，不能升级 DWS".to_string())?;
    let global_dir = state.global_dir.clone();
    stop_service(&state);
    stop_dws_processes();
    let backup = match tauri::async_runtime::spawn_blocking(move || backup_dws_binary(&global_dir))
        .await
        .map_err(|error| error.to_string())?
    {
        Ok(backup) => backup,
        Err(error) => {
            let _ = restart_service(&state, &profile);
            return Err(error);
        }
    };
    let old_version = backup.version.clone();
    let latest = tauri::async_runtime::spawn_blocking(query_dws_version)
        .await
        .map_err(|error| error.to_string())?
        .map(|info| info.latest)
        .unwrap_or_default();
    let npm_prefix = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .map(|path| path.join("npm"))
        .unwrap_or_else(|| PathBuf::from("."));
    let npm_package = if latest.trim().is_empty() {
        "dingtalk-workspace-cli@latest".to_string()
    } else {
        format!("dingtalk-workspace-cli@{latest}")
    };
    let npm_output = tauri::async_runtime::spawn_blocking(move || {
        let system_root = std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("C:\\Windows"));
        let program_files = std::env::var_os("ProgramFiles")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("C:\\Program Files"));
        let ps_module_path = format!(
            "{};{};{}",
            system_root
                .join("System32")
                .join("WindowsPowerShell")
                .join("v1.0")
                .join("Modules")
                .display(),
            program_files
                .join("WindowsPowerShell")
                .join("Modules")
                .display(),
            program_files.join("PowerShell").join("Modules").display(),
        );
        Command::new(find_npm())
            .env("PSModulePath", ps_module_path)
            .args([
                "install",
                "--prefix",
                npm_prefix.to_string_lossy().as_ref(),
                "--registry",
                "https://registry.npmjs.org",
                "--global",
                "--allow-scripts=dingtalk-workspace-cli",
                npm_package.as_str(),
            ])
            .output()
            .map_err(|error| format!("启动 npm 升级失败：{error}"))
    })
    .await
    .map_err(|error| error.to_string())?;
    let output = match npm_output {
        Ok(output) if output.status.success() => output,
        Ok(output) => {
            let _ = fs::copy(&backup.backup, &backup.original);
            let _ = restart_service(&state, &profile);
            return Err(format!(
                "DWS 升级失败：{}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        Err(error) => {
            let _ = fs::copy(&backup.backup, &backup.original);
            let _ = restart_service(&state, &profile);
            return Err(error);
        }
    };
    let new_version = dws_version_text();
    let _ = restart_service(&state, &profile);
    let smoke_failures = tauri::async_runtime::spawn_blocking({
        let profile = profile.clone();
        move || smoke_test_dws(&profile)
    })
    .await
    .map_err(|error| error.to_string())?;
    Ok(DwsUpgradeResult {
        success: true,
        old_version,
        new_version,
        backup_path: Some(backup.backup),
        smoke_failures,
        message: String::from_utf8_lossy(&output.stdout).trim().to_string(),
    })
}

#[cfg(windows)]
#[tauri::command]
async fn dws_rollback(state: tauri::State<'_, ServiceProcess>) -> Result<String, String> {
    let profile = state
        .profile
        .lock()
        .ok()
        .and_then(|value| value.clone())
        .ok_or_else(|| "当前没有活跃企业，不能回滚 DWS".to_string())?;
    let path = state.global_dir.join("dws-backup.json");
    let raw = fs::read_to_string(&path).map_err(|error| format!("没有可用备份：{error}"))?;
    let record: DwsBackupRecord = serde_json::from_str(&raw).map_err(|error| error.to_string())?;
    if !Path::new(&record.backup).exists() {
        return Err("备份文件不存在".to_string());
    }
    stop_service(&state);
    fs::copy(&record.backup, &record.original).map_err(|error| format!("回滚失败：{error}"))?;
    let _ = restart_service(&state, &profile);
    Ok(format!("已回滚到 {}", record.version))
}

#[cfg(target_os = "macos")]
mod mac_dws;

#[cfg(target_os = "macos")]
#[tauri::command]
async fn dws_upgrade(app: tauri::AppHandle) -> Result<DwsUpgradeResult, String> {
    tauri::async_runtime::spawn_blocking(move || mac_dws::change_version(&app.state(), false))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn dws_rollback(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = mac_dws::change_version(&app.state(), true)?;
        if result.smoke_failures.is_empty() {
            Ok(format!("已回滚到 {}", result.new_version))
        } else {
            Ok(format!(
                "已回滚到 {}，只读检查异常：{}",
                result.new_version,
                result.smoke_failures.join("；")
            ))
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(not(any(target_os = "macos", windows)))]
#[tauri::command]
fn dws_upgrade() -> Result<DwsUpgradeResult, String> {
    Err("请使用原安装方式更新 DWS".into())
}

#[cfg(not(any(target_os = "macos", windows)))]
#[tauri::command]
fn dws_rollback() -> Result<String, String> {
    Err("请使用原安装方式恢复 DWS".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            profiles_list,
            profiles_login,
            profiles_switch,
            profiles_logout,
            profiles_delete_data,
            dws_version_info,
            dws_is_installed,
            dws_install,
            dws_upgrade,
            dws_rollback,
            set_pending_count,
            notify_pending,
            save_json,
            choose_directory,
            open_web_link,
            open_cached_media,
            get_autostart,
            set_autostart
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                let main_window = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = main_window.hide();
                    }
                });
            }
            let global_dir = app
                .path()
                .app_local_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let token = load_or_create_token(&global_dir)?;
            let active = match sync_profiles(&global_dir) {
                Ok(profiles) => profiles
                    .iter()
                    .filter(|profile| profile.status == "active")
                    .max_by_key(|profile| profile.active)
                    .map(|profile| profile.profile.clone()),
                Err(error) => {
                    log::warn!("读取 DWS 账号失败：{error}");
                    read_active_profile(&global_dir)
                }
            };
            let mut child = None;
            let mut data_dir = None;
            let mut active_profile = None;
            if let Some(profile) = active {
                let dir = profile_data_dir(&global_dir, &profile);
                let _ = migrate_legacy_data(&global_dir, &dir);
                let _ = write_active_profile(&global_dir, Some(&profile));
                match start_service(&global_dir, &dir, &token, &profile) {
                    Ok(started) => {
                        child = started;
                        data_dir = Some(dir);
                        active_profile = Some(profile);
                    }
                    Err(error) => log::error!("{error}"),
                }
            }
            let managed = child.is_some() || service_is_running();
            app.manage(ServiceProcess {
                child: Mutex::new(child),
                token,
                managed,
                global_dir,
                data_dir: Mutex::new(data_dir),
                profile: Mutex::new(active_profile),
            });
            let mut tray_builder =
                tauri::tray::TrayIconBuilder::with_id("main").tooltip("Lawliet · 钉钉数字分身");
            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder
                .on_tray_icon_event(|tray, event| {
                    if matches!(event, tauri::tray::TrayIconEvent::Click { .. })
                        && let Some(window) = tray.app_handle().get_webview_window("main")
                    {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                })
                .build(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { .. } = event
            && let Some(window) = app_handle.get_webview_window("main")
        {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<ServiceProcess>() {
                stop_service(&state);
            }
        }
    });
}
