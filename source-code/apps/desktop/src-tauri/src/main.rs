#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use tauri::Manager;

struct DaemonState {
    spawned_pid: Mutex<Option<u32>>,
}

const DEFAULT_PORT: u16 = 4096;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionInfo {
    base_url: String,
    token: String,
    port: u16,
    pid: u32,
}

fn uncensoredcode_home() -> PathBuf {
    if let Ok(home) = env::var("UNCENSOREDCODE_HOME") {
        let trimmed = home.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    let user_home = env::var("HOME")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| env::var("USERPROFILE").ok().filter(|value| !value.trim().is_empty()))
        .unwrap_or_default();
    PathBuf::from(user_home).join(".uncensoredcode")
}

fn daemon_port() -> u16 {
    env::var("UNCENSOREDCODE_PORT")
        .ok()
        .and_then(|value| value.trim().parse::<u16>().ok())
        .filter(|port| *port > 0)
        .unwrap_or(DEFAULT_PORT)
}

fn daemon_binary_name() -> &'static str {
    if cfg!(windows) {
        "uncensoredcode-daemon.exe"
    } else {
        "uncensoredcode-daemon"
    }
}

fn daemon_sidecar() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(explicit) = env::var("UNCENSOREDCODE_DAEMON_BIN") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    }
    if let Ok(executable) = env::current_exe() {
        if let Some(dir) = executable.parent() {
            candidates.push(dir.join(daemon_binary_name()));
            candidates.push(dir.join("daemon").join(daemon_binary_name()));
            if let Some(contents) = dir.parent() {
                candidates.push(contents.join("Resources").join(daemon_binary_name()));
            }
        }
    }
    candidates.into_iter().find(|candidate| candidate.is_file())
}

fn dev_daemon() -> Option<(PathBuf, PathBuf)> {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(3)?.to_path_buf();
    let entry = repo.join("apps").join("daemon").join("src").join("index.ts");
    if entry.is_file() {
        Some((repo, entry))
    } else {
        None
    }
}

fn configure_background(command: &mut Command) {
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
}

fn spawn_daemon(home: &Path, port: u16) -> Result<Child, String> {
    if cfg!(debug_assertions) {
        if let Some((repo, entry)) = dev_daemon() {
            let bun = env::var("UNCENSOREDCODE_BUN")
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| "bun".to_string());
            let mut command = Command::new(bun);
            command
                .arg(&entry)
                .arg("--port")
                .arg(port.to_string())
                .arg("--home")
                .arg(home)
                .arg("--quiet")
                .current_dir(repo);
            configure_background(&mut command);
            return command
                .spawn()
                .map_err(|error| format!("could not start the development daemon with Bun: {error}"));
        }
    }
    if let Some(sidecar) = daemon_sidecar() {
        let mut command = Command::new(&sidecar);
        command
            .arg("--port")
            .arg(port.to_string())
            .arg("--home")
            .arg(home)
            .arg("--quiet");
        configure_background(&mut command);
        return command
            .spawn()
            .map_err(|error| format!("could not start the bundled daemon {}: {error}", sidecar.display()));
    }
    Err("the bundled UncensoredCode daemon (uncensoredcode-daemon) was not found next to the app".to_string())
}

fn http_health(port: u16) -> Option<serde_json::Value> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(250)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
    stream
        .write_all(b"GET /v1/health HTTP/1.1\r\nHost: 127.0.0.1\r\nAccept: application/json\r\nConnection: close\r\n\r\n")
        .ok()?;
    let mut response = Vec::new();
    let mut buffer = [0u8; 1024];
    loop {
        match stream.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => {
                response.extend_from_slice(&buffer[..count]);
                if response.len() >= 8192 {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let text = String::from_utf8_lossy(&response);
    let (_, body) = text.split_once("\r\n\r\n")?;
    serde_json::from_str::<serde_json::Value>(body.trim()).ok()
}

fn daemon_is_healthy(port: u16) -> bool {
    http_health(port)
        .and_then(|value| value.get("name").and_then(|item| item.as_str()).map(|name| name == "uncensoredcode"))
        .unwrap_or(false)
}

fn daemon_pid_from_health(health: &serde_json::Value) -> Option<u32> {
    let home = health.get("home").and_then(|item| item.as_str())?;
    let raw = fs::read_to_string(Path::new(home).join("daemon.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    value.get("pid").and_then(|item| item.as_u64()).map(|pid| pid as u32)
}

fn stop_daemon(pid: u32) {
    #[cfg(windows)]
    {
        let mut command = Command::new("taskkill");
        command.arg("/PID").arg(pid.to_string()).arg("/T").arg("/F");
        configure_background(&mut command);
        let _ = command.status();
    }
    #[cfg(not(windows))]
    {
        let mut command = Command::new("kill");
        command.arg("-TERM").arg(pid.to_string());
        configure_background(&mut command);
        let _ = command.status();
    }
}

fn ensure_daemon() -> Option<u32> {
    let port = daemon_port();
    if let Some(health) = http_health(port) {
        if health.get("name").and_then(|item| item.as_str()) == Some("uncensoredcode") {
            let running_version = health.get("version").and_then(|item| item.as_str()).unwrap_or_default();
            if running_version == env!("CARGO_PKG_VERSION") {
                return None;
            }
            let Some(pid) = daemon_pid_from_health(&health) else {
                eprintln!("UncensoredCode: the running daemon is version {running_version}, expected {}, and its process could not be identified.", env!("CARGO_PKG_VERSION"));
                return None;
            };
            stop_daemon(pid);
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline && daemon_is_healthy(port) {
                thread::sleep(Duration::from_millis(100));
            }
            if daemon_is_healthy(port) {
                eprintln!("UncensoredCode: could not restart the older daemon (pid {pid}).");
                return None;
            }
        }
    }
    let home = uncensoredcode_home();
    if let Err(error) = fs::create_dir_all(&home) {
        eprintln!("UncensoredCode: could not create {}: {error}", home.display());
        return None;
    }
    let mut child = match spawn_daemon(&home, port) {
        Ok(child) => child,
        Err(error) => {
            eprintln!("UncensoredCode: {error}");
            return None;
        }
    };
    let pid = child.id();
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        if daemon_is_healthy(port) {
            return Some(pid);
        }
        if let Ok(Some(status)) = child.try_wait() {
            eprintln!("UncensoredCode: the local daemon exited during startup ({status}).");
            return None;
        }
        thread::sleep(Duration::from_millis(100));
    }
    eprintln!("UncensoredCode: the local daemon did not answer on http://127.0.0.1:{port} within 10 seconds.");
    Some(pid)
}

fn read_port(value: &serde_json::Value) -> u16 {
    if let Some(port) = value.get("port").and_then(|item| item.as_u64()) {
        if port > 0 && port <= u16::MAX as u64 {
            return port as u16;
        }
    }
    if let Some(base_url) = value.get("baseUrl").and_then(|item| item.as_str()) {
        if let Some(port) = base_url.rsplit(':').next().and_then(|tail| tail.trim_end_matches('/').parse::<u16>().ok()) {
            return port;
        }
    }
    DEFAULT_PORT
}

fn read_connection_file(path: &Path) -> Result<ConnectionInfo, String> {
    let raw = fs::read_to_string(path).map_err(|error| {
        format!(
            "UncensoredCode daemon is not running yet: couldn't read {} ({error})",
            path.display()
        )
    })?;
    let value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|error| format!("daemon.json is not valid JSON: {error}"))?;
    let port = read_port(&value);
    let token = value
        .get("token")
        .and_then(|item| item.as_str())
        .unwrap_or_default()
        .to_string();
    if token.is_empty() {
        return Err(format!(
            "{} has no daemon token yet; the daemon may still be starting",
            path.display()
        ));
    }
    let pid = value.get("pid").and_then(|item| item.as_u64()).unwrap_or(0) as u32;
    Ok(ConnectionInfo {
        base_url: format!("http://127.0.0.1:{port}"),
        token,
        port,
        pid,
    })
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http and https links can be opened".to_string());
    }
    let mut command = if cfg!(windows) {
        let mut command = Command::new("rundll32");
        command.arg("url.dll,FileProtocolHandler").arg(trimmed);
        command
    } else if cfg!(target_os = "macos") {
        let mut command = Command::new("open");
        command.arg(trimmed);
        command
    } else {
        let mut command = Command::new("xdg-open");
        command.arg(trimmed);
        command
    };
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open the browser: {error}"))
}

#[tauri::command]
fn connection_info() -> Result<ConnectionInfo, String> {
    let local_path = uncensoredcode_home().join("daemon.json");
    let local = read_connection_file(&local_path);
    let mut ports = Vec::new();
    if let Ok(info) = &local {
        ports.push(info.port);
    }
    let default_port = daemon_port();
    if !ports.contains(&default_port) {
        ports.push(default_port);
    }
    for port in ports {
        let Some(health) = http_health(port) else {
            continue;
        };
        if health.get("name").and_then(|item| item.as_str()) != Some("uncensoredcode") {
            continue;
        }
        if let Some(home) = health.get("home").and_then(|item| item.as_str()) {
            if let Ok(discovered) = read_connection_file(&Path::new(home).join("daemon.json")) {
                return Ok(discovered);
            }
        }
    }
    local
}

fn main() {
    let app = tauri::Builder::default()
        .manage(DaemonState {
            spawned_pid: Mutex::new(None),
        })
        .setup(|app| {
            if let Some(pid) = ensure_daemon() {
                if let Some(state) = app.try_state::<DaemonState>() {
                    if let Ok(mut guard) = state.spawned_pid.lock() {
                        *guard = Some(pid);
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![connection_info, open_external])
        .build(tauri::generate_context!())
        .expect("error while building UncensoredCode");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<DaemonState>() {
                if let Ok(mut guard) = state.spawned_pid.lock() {
                    if let Some(pid) = guard.take() {
                        stop_daemon(pid);
                    }
                }
            }
        }
    });
}
