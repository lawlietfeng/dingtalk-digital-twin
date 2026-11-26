use std::fs;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{Manager, RunEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const SERVICE_ADDR: &str = "127.0.0.1:38080";

pub struct ServiceProcess {
    child: Mutex<Option<Child>>,
    token: String,
    managed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BootstrapInfo {
    pub base_url: String,
    pub token: String,
    pub managed: bool,
    pub data_dir: String,
}

/// 读取或生成安装令牌。令牌只保存在本机用户目录。
fn load_or_create_token(dir: &Path) -> String {
    let path = dir.join("install-token");
    if let Ok(existing) = fs::read_to_string(&path) {
        let trimmed = existing.trim();
        if trimmed.len() >= 32 {
            return trimmed.to_string();
        }
    }
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let _ = fs::create_dir_all(dir);
    let _ = fs::write(&path, &token);
    token
}

fn find_dws_binary() -> String {
    if let Ok(value) = std::env::var("DWS_BIN") {
        if !value.trim().is_empty() {
            return value;
        }
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let candidate = PathBuf::from(appdata)
            .join("npm")
            .join("node_modules")
            .join("dingtalk-workspace-cli")
            .join("vendor")
            .join("dws.exe");
        if candidate.exists() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    "dws.exe".to_string()
}

fn find_service_binary() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let candidates = [
        dir.join("twin-service.exe"),
        dir.join("binaries")
            .join("twin-service-x86_64-pc-windows-msvc.exe"),
        dir.join("../../../../target/debug/twin-service.exe"),
    ];
    candidates.into_iter().find(|path| path.exists())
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

fn start_service(data_dir: &Path, token: &str) -> Result<Option<Child>, String> {
    if service_is_running() {
        return Ok(None);
    }
    let Some(binary) = find_service_binary() else {
        return Err("未找到 twin-service.exe".to_string());
    };
    let workspace = data_dir.join("workspaces");
    fs::create_dir_all(&workspace).map_err(|error| format!("创建工作区失败：{error}"))?;
    let mut command = Command::new(binary);
    command
        .arg("--bind")
        .arg(SERVICE_ADDR)
        .arg("--token")
        .arg(token)
        .arg("--data-dir")
        .arg(data_dir)
        .arg("--workspace-root")
        .arg(&workspace)
        .arg("--dws-bin")
        .arg(find_dws_binary())
        .arg("--listen-im")
        .arg("--auto-propose-messages")
        .arg("--exit-on-stdin-close")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command
        .spawn()
        .map(Some)
        .map_err(|error| format!("启动本地服务失败：{error}"))
}

#[tauri::command]
fn get_autostart(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|error| error.to_string())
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
fn bootstrap(state: tauri::State<'_, ServiceProcess>) -> BootstrapInfo {
    BootstrapInfo {
        base_url: format!("http://{SERVICE_ADDR}"),
        token: state.token.clone(),
        managed: state.managed,
        data_dir: String::new(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            set_pending_count,
            notify_pending,
            get_autostart,
            set_autostart
        ])
        .setup(|app| {
            let data_dir = app
                .path()
                .app_local_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let _ = fs::create_dir_all(&data_dir);
            let token = load_or_create_token(&data_dir);
            let child = match start_service(&data_dir, &token) {
                Ok(child) => child,
                Err(error) => {
                    log::error!("{error}");
                    None
                }
            };
            let managed = child.is_some();
            app.manage(ServiceProcess {
                child: Mutex::new(child),
                token,
                managed,
            });
            let mut tray_builder = tauri::tray::TrayIconBuilder::with_id("main")
                .tooltip("Lawliet · 钉钉数字分身");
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
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<ServiceProcess>() {
                if let Ok(mut guard) = state.child.lock() {
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        }
    });
}
