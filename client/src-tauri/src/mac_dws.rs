use super::*;

enum Install {
    Managed(PathBuf),
    Npm {
        node: PathBuf,
        cli: PathBuf,
        prefix: PathBuf,
    },
    Homebrew {
        brew: PathBuf,
        formula: String,
    },
    External,
}

impl Install {
    fn detect() -> Self {
        let Some(binary) = executable_path(&find_dws_binary()) else {
            return Self::External;
        };
        if downloaded_dws_binary()
            .and_then(|path| path.canonicalize().ok())
            .as_ref()
            == Some(&binary)
        {
            return Self::Managed(binary);
        }
        if let Some(prefix) = binary
            .ancestors()
            .find(|path| path.ends_with("lib/node_modules/dingtalk-workspace-cli"))
            .and_then(|package| package.ancestors().nth(3))
        {
            let node = prefix.join("bin/node");
            let cli = prefix.join("lib/node_modules/npm/bin/npm-cli.js");
            if node.is_file() && cli.is_file() {
                return Self::Npm {
                    node,
                    cli,
                    prefix: prefix.to_path_buf(),
                };
            }
        }
        for root in [Path::new("/opt/homebrew"), Path::new("/usr/local")] {
            if let (Ok(path), true) = (
                binary.strip_prefix(root.join("Cellar")),
                root.join("bin/brew").is_file(),
            ) && let Some(formula) = path
                .components()
                .next()
                .and_then(|part| part.as_os_str().to_str())
            {
                return Self::Homebrew {
                    brew: root.join("bin/brew"),
                    formula: formula.to_owned(),
                };
            }
        }
        Self::External
    }

    fn capabilities(&self, global_dir: &Path) -> (bool, bool, String) {
        match self {
            Self::Managed(path) => (
                true,
                read_backup(global_dir, path).is_ok(),
                "客户端安装 · 支持升级及还原上一版".into(),
            ),
            Self::Npm { .. } => (
                true,
                false,
                "npm 安装 · 使用 npm 升级，回滚由包管理器管理".into(),
            ),
            Self::Homebrew { .. } => (
                true,
                false,
                "Homebrew 安装 · 使用 Homebrew 升级，回滚由包管理器管理".into(),
            ),
            Self::External => (false, false, "外部安装 · 请使用原安装方式更新或回滚".into()),
        }
    }
}

fn executable_path(binary: &str) -> Option<PathBuf> {
    if Path::new(binary).is_absolute() {
        return Path::new(binary).canonicalize().ok();
    }
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).find_map(|dir| {
        let file = dir.join(binary);
        file.is_file().then(|| file.canonicalize().ok()).flatten()
    })
}

pub(super) fn capabilities(global_dir: &Path) -> (bool, bool, String) {
    Install::detect().capabilities(global_dir)
}

fn backup_dir(global_dir: &Path) -> PathBuf {
    global_dir.join("backups").join("dws")
}

fn read_backup(global_dir: &Path, binary: &Path) -> Result<DwsBackupRecord, String> {
    let dir = backup_dir(global_dir);
    let bytes =
        fs::read(dir.join("previous.json")).map_err(|_| "没有可用的 DWS 回滚版本".to_string())?;
    let record: DwsBackupRecord =
        serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    if Path::new(&record.original) != binary
        || !Path::new(&record.backup).starts_with(&dir)
        || !Path::new(&record.backup).is_file()
    {
        return Err("DWS 回滚版本和当前安装不匹配".into());
    }
    Ok(record)
}

fn stage_backup(
    global_dir: &Path,
    binary: &Path,
    version: &str,
) -> Result<DwsBackupRecord, String> {
    let dir = backup_dir(global_dir);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let backup = dir.join(format!("dws-{}", uuid::Uuid::new_v4()));
    fs::copy(binary, &backup).map_err(|error| format!("备份 DWS 失败：{error}"))?;
    Ok(DwsBackupRecord {
        original: binary.to_string_lossy().into_owned(),
        backup: backup.to_string_lossy().into_owned(),
        version: version.to_owned(),
    })
}

fn replace_binary(source: &Path, binary: &Path) -> Result<(), String> {
    let temp = binary.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
    let result = fs::copy(source, &temp).and_then(|_| fs::rename(&temp, binary));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|error| format!("替换 DWS 失败：{error}"))
}

fn record_backup(global_dir: &Path, binary: &Path, backup: &DwsBackupRecord) -> Result<(), String> {
    let previous = read_backup(global_dir, binary).ok();
    let path = backup_dir(global_dir).join("previous.json");
    let temp = path.with_extension("tmp");
    let data = serde_json::to_vec(backup).map_err(|error| error.to_string())?;
    fs::write(&temp, data)
        .and_then(|_| fs::rename(&temp, &path))
        .map_err(|error| error.to_string())?;
    if let Some(previous) = previous {
        let _ = fs::remove_file(previous.backup);
    }
    Ok(())
}

fn apply_version(
    install: &Install,
    global_dir: &Path,
    rollback: bool,
    old_version: &str,
) -> Result<(Option<String>, String), String> {
    if let Install::Managed(binary) = install {
        let previous = if rollback {
            Some(read_backup(global_dir, binary)?)
        } else {
            None
        };
        let backup = stage_backup(global_dir, binary, old_version)?;
        let change = match previous {
            Some(previous) => {
                replace_binary(Path::new(&previous.backup), binary).map(|_| previous.version)
            }
            None => download_dws_binary(binary),
        };
        if let Err(error) = change {
            let _ = fs::remove_file(&backup.backup);
            return Err(error);
        }
        if read_dws_version(binary).is_none() {
            replace_binary(Path::new(&backup.backup), binary)?;
            let _ = fs::remove_file(&backup.backup);
            return Err("新版本无法启动，已恢复原版本".into());
        }
        if let Err(error) = record_backup(global_dir, binary, &backup) {
            replace_binary(Path::new(&backup.backup), binary)?;
            let _ = fs::remove_file(&backup.backup);
            return Err(error);
        }
        return Ok((Some(backup.backup), "DWS 版本已切换".into()));
    }

    let output = match install {
        Install::Npm { node, cli, prefix } => {
            let current_path = std::env::var_os("PATH").unwrap_or_default();
            let path = std::env::join_paths(
                std::iter::once(prefix.join("bin")).chain(std::env::split_paths(&current_path)),
            )
            .map_err(|error| error.to_string())?;
            Command::new(node)
                .arg(cli)
                .args(["install", "--global", "--prefix"])
                .arg(prefix)
                .args([
                    "--allow-scripts=dingtalk-workspace-cli",
                    "dingtalk-workspace-cli@latest",
                ])
                .env("PATH", path)
                .output()
        }
        Install::Homebrew { brew, formula } => {
            Command::new(brew).args(["upgrade", formula]).output()
        }
        _ => return Err("请使用原安装方式更新 DWS".into()),
    }
    .map_err(|error| format!("启动包管理器失败：{error}"))?;
    if !output.status.success() {
        return Err(format!(
            "DWS 升级失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok((None, String::from_utf8_lossy(&output.stdout).trim().into()))
}

pub(super) fn change_version(
    state: &ServiceProcess,
    rollback: bool,
) -> Result<DwsUpgradeResult, String> {
    let _operation = DWS_INSTALL_LOCK
        .try_lock()
        .map_err(|_| "DWS 正在安装或升级，请稍候".to_string())?;
    let install = Install::detect();
    let (can_upgrade, can_rollback, guidance) = install.capabilities(&state.global_dir);
    if (rollback && !can_rollback) || (!rollback && !can_upgrade) {
        return Err(guidance);
    }
    let profile = state
        .profile
        .lock()
        .map_err(|error| error.to_string())?
        .clone();
    let old_version = dws_version_text();
    stop_service(state);
    let changed = apply_version(&install, &state.global_dir, rollback, &old_version);
    let restart = profile
        .as_deref()
        .map(|profile| restart_service(state, profile))
        .transpose();
    let (backup_path, message) = changed.map_err(|error| match &restart {
        Err(restart_error) => format!("{error}；本地服务启动失败：{restart_error}"),
        _ => error,
    })?;
    if restart?.is_some_and(|info| !info.managed) {
        return Err("DWS 版本已切换，本地服务未能启动".into());
    }
    let smoke_failures = profile.as_deref().map(smoke_test_dws).unwrap_or_default();
    Ok(DwsUpgradeResult {
        success: smoke_failures.is_empty(),
        old_version,
        new_version: dws_version_text(),
        backup_path,
        smoke_failures,
        message,
    })
}
