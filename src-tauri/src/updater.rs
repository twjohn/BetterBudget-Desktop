//! GitHub Releases in-app update checker and self-updater for Windows.
//! Queries `twjohn/BetterBudget-Desktop` latest release, compares semantic versions,
//! downloads `BetterBudget-Windows-x64.zip` (or `.exe`), and swaps the running binary cleanly.

use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::path::PathBuf;
use std::process::Command;

pub const GITHUB_REPO: &str = "twjohn/BetterBudget-Desktop";
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    body: String,
    html_url: String,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

pub fn parse_semver(tag: &str) -> (u64, u64, u64) {
    let clean = tag.trim().trim_start_matches(['v', 'V']);
    let core = clean.split('-').next().unwrap_or(clean);
    let mut parts = core.split('.');
    let major = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (major, minor, patch)
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

pub fn check_latest_release() -> Result<UpdateCheckResult, String> {
    let url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest");
    let client = Client::builder()
        .user_agent(format!("BetterBudget-Desktop/{CURRENT_VERSION}"))
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .map_err(|e| format!("Could not reach GitHub: {e}"))?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateCheckResult {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: CURRENT_VERSION.to_string(),
            update_available: false,
            release_name: "No releases published yet".to_string(),
            release_notes: String::new(),
            release_url: format!("https://github.com/{GITHUB_REPO}/releases"),
            download_url: None,
            asset_name: None,
        });
    }

    if !resp.status().is_success() {
        return Err(format!("GitHub API returned HTTP {}", resp.status()));
    }

    let rel: GhRelease = resp
        .json()
        .map_err(|e| format!("Invalid GitHub release JSON: {e}"))?;

    let latest_clean = rel.tag_name.trim_start_matches(['v', 'V']).to_string();
    let update_available = is_newer_version(CURRENT_VERSION, &latest_clean);

    // Prefer Windows x64 ZIP asset, fallback to any .zip or .exe asset
    let chosen = rel
        .assets
        .iter()
        .find(|a| {
            let n = a.name.to_ascii_lowercase();
            n.ends_with(".zip") && n.contains("windows")
        })
        .or_else(|| {
            rel.assets
                .iter()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".zip"))
        })
        .or_else(|| {
            rel.assets
                .iter()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".exe"))
        });

    Ok(UpdateCheckResult {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: latest_clean,
        update_available,
        release_name: if rel.name.is_empty() {
            rel.tag_name
        } else {
            rel.name
        },
        release_notes: rel.body,
        release_url: rel.html_url,
        download_url: chosen.map(|a| a.browser_download_url.clone()),
        asset_name: chosen.map(|a| a.name.clone()),
    })
}

/// Downloads the release asset, extracts the new binary to a temp staging dir,
/// and spawns a detached Windows helper script that waits for this process to exit,
/// replaces the `.exe` (and `WebView2Loader.dll` if present), and relaunches BetterBudget.
pub fn download_and_stage_update(download_url: &str) -> Result<(), String> {
    if !download_url.starts_with("https://github.com/")
        && !download_url.starts_with("https://objects.githubusercontent.com/")
        && !download_url.starts_with("https://release-assets.githubusercontent.com/")
    {
        return Err("Refusing to download update from untrusted host.".into());
    }

    let current_exe =
        std::env::current_exe().map_err(|e| format!("Cannot locate current executable: {e}"))?;
    let install_dir = current_exe
        .parent()
        .ok_or("Cannot determine install directory.")?
        .to_path_buf();

    let stage_dir = std::env::temp_dir().join(format!(
        "BetterBudget-Update-{}",
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    ));
    fs::create_dir_all(&stage_dir).map_err(|e| format!("Failed to create temp folder: {e}"))?;

    let client = Client::builder()
        .user_agent(format!("BetterBudget-Desktop/{CURRENT_VERSION}"))
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .get(download_url)
        .send()
        .map_err(|e| format!("Download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download returned HTTP {}", resp.status()));
    }
    let bytes = resp
        .bytes()
        .map_err(|e| format!("Failed reading update payload: {e}"))?;

    let mut staged_exe: Option<PathBuf> = None;
    let mut staged_dll: Option<PathBuf> = None;

    if download_url.to_ascii_lowercase().ends_with(".zip") {
        let zip_path = stage_dir.join("update.zip");
        fs::write(&zip_path, &bytes).map_err(|e| format!("Write zip failed: {e}"))?;
        let file = fs::File::open(&zip_path).map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid ZIP: {e}"))?;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
            if entry.is_dir() {
                continue;
            }
            let Some(base) = std::path::Path::new(entry.name())
                .file_name()
                .and_then(|n| n.to_str())
                .map(String::from)
            else {
                continue;
            };
            let lower = base.to_ascii_lowercase();
            if lower.ends_with(".exe") {
                let mut buf = Vec::new();
                entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
                let out = stage_dir.join(&base);
                fs::write(&out, buf).map_err(|e| e.to_string())?;
                staged_exe = Some(out);
            } else if lower == "webview2loader.dll" {
                let mut buf = Vec::new();
                entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
                let out = stage_dir.join(&base);
                fs::write(&out, buf).map_err(|e| e.to_string())?;
                staged_dll = Some(out);
            }
        }
    } else if download_url.to_ascii_lowercase().ends_with(".exe") {
        let out = stage_dir.join("betterbudget-tauri.exe");
        fs::write(&out, &bytes).map_err(|e| format!("Write exe failed: {e}"))?;
        staged_exe = Some(out);
    }

    let new_exe =
        staged_exe.ok_or("Release archive did not contain a Windows .exe executable.")?;
    let pid = std::process::id();

    let dll_copy_line = if let Some(dll_src) = staged_dll {
        let dll_dst = install_dir.join("WebView2Loader.dll");
        format!(
            "Copy-Item -LiteralPath '{}' -Destination '{}' -Force -ErrorAction SilentlyContinue\r\n",
            dll_src.display().to_string().replace('\'', "''"),
            dll_dst.display().to_string().replace('\'', "''")
        )
    } else {
        String::new()
    };

    let ps_script = format!(
        "$ErrorActionPreference = 'SilentlyContinue'\r\n\
         for ($i = 0; $i -lt 40; $i++) {{\r\n\
             if (-not (Get-Process -Id {pid} -ErrorAction SilentlyContinue)) {{ break }}\r\n\
             Start-Sleep -Milliseconds 250\r\n\
         }}\r\n\
         Start-Sleep -Milliseconds 400\r\n\
         Copy-Item -LiteralPath '{new_exe}' -Destination '{cur_exe}' -Force\r\n\
         {dll_copy_line}\
         Start-Process -FilePath '{cur_exe}' -WorkingDirectory '{inst_dir}'\r\n\
         Remove-Item -LiteralPath '{stage_dir}' -Recurse -Force -ErrorAction SilentlyContinue\r\n",
        pid = pid,
        new_exe = new_exe.display().to_string().replace('\'', "''"),
        cur_exe = current_exe.display().to_string().replace('\'', "''"),
        dll_copy_line = dll_copy_line,
        inst_dir = install_dir.display().to_string().replace('\'', "''"),
        stage_dir = stage_dir.display().to_string().replace('\'', "''"),
    );

    let script_path = stage_dir.join("apply_update.ps1");
    fs::write(&script_path, ps_script).map_err(|e| format!("Failed writing updater script: {e}"))?;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-WindowStyle",
                "Hidden",
                "-File",
                &script_path.display().to_string(),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to launch updater helper: {e}"))?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_semver_comparison() {
        assert!(is_newer_version("0.1.0", "0.2.0"));
        assert!(is_newer_version("0.1.0", "v0.1.1"));
        assert!(is_newer_version("0.9.9", "1.0.0"));
        assert!(!is_newer_version("0.2.0", "0.2.0"));
        assert!(!is_newer_version("1.0.0", "0.9.5"));
    }
}
