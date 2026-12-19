use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::process::Command;
use tokio::time::timeout;

const VERSION_TIMEOUT: Duration = Duration::from_secs(4);
const NPM_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub installed: bool,
    pub status: String,
    pub version: Option<String>,
    pub command: String,
    pub args: Vec<String>,
    pub install_method: String,
    pub install_url: Option<String>,
    pub custom: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct LaunchSpec {
    pub program: String,
    pub args: Vec<String>,
    pub env: HashMap<String, String>,
}

struct Builtin {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    bin: &'static str,
    args: &'static [&'static str],
    npm_packages: &'static [&'static str],
    install_url: &'static str,
}

const BUILTINS: &[Builtin] = &[
    Builtin {
        id: "opencode",
        name: "OpenCode",
        description: "Open-source coding agent with native ACP support.",
        bin: "opencode",
        args: &["acp"],
        npm_packages: &["opencode-ai"],
        install_url: "https://opencode.ai/docs/",
    },
    Builtin {
        id: "claude",
        name: "Claude Code",
        description: "Claude Code via the official ACP adapter.",
        bin: "claude-agent-acp",
        args: &[],
        npm_packages: &[
            "@agentclientprotocol/claude-agent-acp",
            "@anthropic-ai/claude-code",
        ],
        install_url: "https://docs.anthropic.com/en/docs/claude-code",
    },
    Builtin {
        id: "codex",
        name: "Codex",
        description: "OpenAI Codex via the official ACP adapter.",
        bin: "codex-acp",
        args: &[],
        npm_packages: &["@agentclientprotocol/codex-acp", "@openai/codex"],
        install_url: "https://github.com/openai/codex",
    },
    Builtin {
        id: "kiro",
        name: "Kiro",
        description: "Kiro CLI with native ACP support.",
        bin: "kiro-cli",
        args: &["acp"],
        npm_packages: &[],
        install_url: "https://kiro.dev/docs/cli/",
    },
    Builtin {
        id: "cursor",
        name: "Cursor",
        description: "Cursor Agent CLI with native ACP support.",
        bin: "cursor-agent",
        args: &["acp"],
        npm_packages: &[],
        install_url: "https://cursor.com/docs/cli/installation",
    },
];

#[derive(Debug, Clone, Deserialize)]
struct CustomEntry {
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: HashMap<String, String>,
}

/// Finds an executable on PATH (cross-platform, respects PATHEXT on Windows).
pub fn find_on_path(name: &str) -> Option<PathBuf> {
    let direct = Path::new(name);
    if direct.is_absolute() || direct.components().count() > 1 {
        if direct.is_file() {
            return Some(direct.to_path_buf());
        }
        return None;
    }

    let path_var = std::env::var_os("PATH")?;
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
            .split(';')
            .filter(|e| !e.is_empty())
            .map(|e| e.to_ascii_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };

    for dir in std::env::split_paths(&path_var) {
        let base = dir.join(name);
        if cfg!(windows) {
            for ext in &exts {
                let candidate = if ext.is_empty() {
                    base.clone()
                } else {
                    base.with_extension(ext.trim_start_matches('.'))
                };
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        } else if base.is_file() {
            return Some(base);
        }
    }
    None
}

fn agent_install_dir(data_dir: &Path, id: &str) -> PathBuf {
    let safe: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    data_dir.join("agents").join(safe)
}

fn managed_bin(data_dir: &Path, id: &str, bin: &str) -> Option<PathBuf> {
    let bin_dir = agent_install_dir(data_dir, id)
        .join("node_modules")
        .join(".bin");
    let mut candidates = vec![bin_dir.join(bin)];
    if cfg!(windows) {
        for ext in ["cmd", "exe", "bat", "ps1"] {
            candidates.push(bin_dir.join(format!("{bin}.{ext}")));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn custom_agents(data_dir: &Path) -> Vec<(String, CustomEntry)> {
    let path = data_dir.join("agents.json");
    let Ok(text) = std::fs::read_to_string(&path) else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Vec::new();
    };
    let servers = value
        .get("agent_servers")
        .filter(|v| v.is_object())
        .unwrap_or(&value);
    let Some(map) = servers.as_object() else {
        return Vec::new();
    };
    map.iter()
        .filter_map(|(name, entry)| {
            let parsed: CustomEntry = serde_json::from_value(entry.clone()).ok()?;
            if parsed.command.trim().is_empty() {
                return None;
            }
            Some((name.clone(), parsed))
        })
        .collect()
}

fn npm_program() -> &'static str {
    if cfg!(windows) {
        "npm.cmd"
    } else {
        "npm"
    }
}

async fn capture_output(
    program: &str,
    args: &[String],
    cwd: Option<&Path>,
) -> Result<String, String> {
    let mut cmd = if cfg!(windows) && program.to_ascii_lowercase().ends_with(".cmd") {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(program).args(args);
        c
    } else {
        let mut c = Command::new(program);
        c.args(args);
        c
    };
    if let Some(cwd) = cwd {
        cmd.current_dir(cwd);
    }
    cmd.stdin(std::process::Stdio::null());
    cmd.kill_on_drop(true);
    let output = timeout(VERSION_TIMEOUT, cmd.output())
        .await
        .map_err(|_| "timed out".to_string())?
        .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() {
        Ok(if stdout.is_empty() { stderr } else { stdout })
    } else {
        Err(if stderr.is_empty() { stdout } else { stderr })
    }
}

async fn detect_version(program: &str) -> Option<String> {
    let out = capture_output(program, &["--version".to_string()], None)
        .await
        .ok()?;
    let line = out.lines().next()?.trim();
    if line.is_empty() {
        None
    } else {
        Some(line.chars().take(80).collect())
    }
}

fn builtin_info(data_dir: &Path, b: &Builtin) -> AgentInfo {
    let managed = managed_bin(data_dir, b.id, b.bin);
    let found = managed.or_else(|| find_on_path(b.bin));
    let (installed, command) = match &found {
        Some(p) => (true, p.to_string_lossy().to_string()),
        None => (false, b.bin.to_string()),
    };
    AgentInfo {
        id: b.id.to_string(),
        name: b.name.to_string(),
        description: b.description.to_string(),
        installed,
        status: if installed { "ready" } else { "not_installed" }.to_string(),
        version: None,
        command,
        args: b.args.iter().map(|s| (*s).to_string()).collect(),
        install_method: if b.npm_packages.is_empty() {
            "manual".to_string()
        } else {
            "npm".to_string()
        },
        install_url: Some(b.install_url.to_string()),
        custom: false,
        error: None,
    }
}

fn custom_info(_data_dir: &Path, name: &str, entry: &CustomEntry) -> AgentInfo {
    let found = find_on_path(&entry.command);
    let (installed, command) = match &found {
        Some(p) => (true, p.to_string_lossy().to_string()),
        None => (false, entry.command.clone()),
    };
    AgentInfo {
        id: format!("custom:{name}"),
        name: name.to_string(),
        description: "Custom ACP agent from agents.json".to_string(),
        installed,
        status: if installed { "ready" } else { "not_installed" }.to_string(),
        version: None,
        command,
        args: entry.args.clone(),
        install_method: "manual".to_string(),
        install_url: None,
        custom: true,
        error: None,
    }
}

/// Lists all known agents (built-in + `agents.json`) with detection and version info.
pub async fn list_agents(data_dir: &Path) -> Vec<AgentInfo> {
    let mut infos: Vec<AgentInfo> = BUILTINS.iter().map(|b| builtin_info(data_dir, b)).collect();
    for (name, entry) in custom_agents(data_dir) {
        infos.push(custom_info(data_dir, &name, &entry));
    }

    let mut checks = Vec::new();
    for info in &infos {
        let program = info.command.clone();
        checks.push(async move {
            if info.installed {
                detect_version(&program).await
            } else {
                None
            }
        });
    }
    let versions = futures_join_all(checks).await;
    for (info, version) in infos.iter_mut().zip(versions) {
        info.version = version;
    }
    infos
}

async fn futures_join_all<F: std::future::Future<Output = Option<String>>>(
    futs: Vec<F>,
) -> Vec<Option<String>> {
    let mut out = Vec::with_capacity(futs.len());
    for fut in futs {
        out.push(fut.await);
    }
    out
}

/// Checks a single agent by id.
pub async fn check_agent(data_dir: &Path, id: &str) -> Result<AgentInfo, String> {
    let agents = list_agents(data_dir).await;
    agents
        .into_iter()
        .find(|a| a.id == id)
        .ok_or_else(|| format!("Unknown agent: {id}"))
}

/// Returns the command to spawn an agent, preferring the app-managed install.
pub fn resolve_launch(data_dir: &Path, id: &str) -> Result<LaunchSpec, String> {
    if let Some(b) = BUILTINS.iter().find(|b| b.id == id) {
        let bin_dir = agent_install_dir(data_dir, id)
            .join("node_modules")
            .join(".bin");
        let program_path = managed_bin(data_dir, id, b.bin)
            .or_else(|| find_on_path(b.bin))
            .ok_or_else(|| {
                format!(
                    "{} is not installed. Install it from Settings → Agents.",
                    b.name
                )
            })?;
        let mut env = HashMap::new();
        if bin_dir.is_dir() {
            let current = std::env::var("PATH").unwrap_or_default();
            let sep = if cfg!(windows) { ";" } else { ":" };
            env.insert(
                "PATH".to_string(),
                format!("{}{sep}{current}", bin_dir.to_string_lossy()),
            );
        }
        return Ok(LaunchSpec {
            program: program_path.to_string_lossy().to_string(),
            args: b.args.iter().map(|s| (*s).to_string()).collect(),
            env,
        });
    }

    for (name, entry) in custom_agents(data_dir) {
        if format!("custom:{name}") == id {
            let program_path = find_on_path(&entry.command)
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or(entry.command.clone());
            return Ok(LaunchSpec {
                program: program_path,
                args: entry.args,
                env: entry.env,
            });
        }
    }

    Err(format!("Unknown agent: {id}"))
}

/// Installs or updates an npm-backed agent into the app-managed directory.
pub async fn install_agent(data_dir: &Path, id: &str) -> Result<AgentInfo, String> {
    let b = BUILTINS
        .iter()
        .find(|b| b.id == id)
        .ok_or_else(|| format!("Unknown agent: {id}"))?;
    if b.npm_packages.is_empty() {
        let url = b.install_url;
        return Err(format!(
            "{} cannot be installed automatically. Install it manually: {url}",
            b.name
        ));
    }

    if capture_output(npm_program(), &["--version".to_string()], None)
        .await
        .is_err()
    {
        return Err(
            "npm (Node.js) was not found. Install Node.js 22+ or install the agent manually."
                .to_string(),
        );
    }

    let dir = agent_install_dir(data_dir, id);
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create {}: {e}", dir.display()))?;

    let mut args = vec![
        "install".to_string(),
        "--prefix".to_string(),
        dir.to_string_lossy().to_string(),
        "--no-audit".to_string(),
        "--no-fund".to_string(),
        "--loglevel=error".to_string(),
    ];
    args.extend(b.npm_packages.iter().map(|p| (*p).to_string()));

    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(npm_program()).args(&args);
        c
    } else {
        let mut c = Command::new(npm_program());
        c.args(&args);
        c
    };
    cmd.stdin(std::process::Stdio::null());
    cmd.kill_on_drop(true);

    let output = timeout(NPM_TIMEOUT, cmd.output())
        .await
        .map_err(|_| "npm install timed out".to_string())?
        .map_err(|e| format!("Failed to run npm: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let tail: String = format!("{stdout}\n{stderr}")
            .lines()
            .rev()
            .take(8)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<Vec<_>>()
            .join("\n");
        return Err(format!("npm install failed: {tail}"));
    }

    check_agent(data_dir, id).await
}

/// Stops a process tree cross-platform.
pub fn kill_process_tree(pid: u32) {
    #[cfg(unix)]
    {
        use std::process::Stdio;
        let _ = std::process::Command::new("kill")
            .arg("-TERM")
            .arg(format!("-{pid}"))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(2));
            let _ = std::process::Command::new("kill")
                .arg("-KILL")
                .arg(format!("-{pid}"))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        });
    }
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .output();
    }
    #[cfg(all(not(unix), not(windows)))]
    {
        let _ = std::process::Command::new("kill")
            .arg(pid.to_string())
            .status();
    }
}
