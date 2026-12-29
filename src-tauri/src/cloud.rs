use crate::error::{AppError, AppResult};
use crate::models::{today_iso, BudgetConfig};
use crate::secrets;
use crate::storage::StorageManager;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::Local;
use rand::RngCore;
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

const DRIVE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const KEYRING_DRIVE_TOKEN: &str = "google_drive_token";

#[derive(Debug, Clone, Default)]
pub struct SyncProgress {
    pub is_active: bool,
    pub title: String,
    pub current: usize,
    pub total: usize,
    pub message: String,
    pub is_error: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudBackupInfo {
    pub id: String,
    pub name: String,
    #[serde(rename = "createdTime", default)]
    pub created_time: String,
}

#[derive(Debug, Clone, Deserialize)]
struct ClientSecretBlock {
    client_id: String,
    client_secret: String,
    #[serde(default = "default_auth_uri")]
    auth_uri: String,
    #[serde(default = "default_token_uri")]
    token_uri: String,
}

fn default_auth_uri() -> String {
    "https://accounts.google.com/o/oauth2/auth".to_string()
}

fn default_token_uri() -> String {
    "https://oauth2.googleapis.com/token".to_string()
}

#[derive(Debug, Clone, Deserialize)]
struct CredentialsFile {
    installed: Option<ClientSecretBlock>,
    web: Option<ClientSecretBlock>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredToken {
    pub token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub token_uri: Option<String>,
    #[serde(default)]
    pub client_id: Option<String>,
    #[serde(default)]
    pub client_secret: Option<String>,
}

fn load_client_secrets(path: &Path) -> AppResult<ClientSecretBlock> {
    let raw = fs::read_to_string(path)
        .map_err(|_| AppError::Cloud("Missing credentials.json. Import it in Settings first.".into()))?;
    let parsed: CredentialsFile = serde_json::from_str(&raw)?;
    parsed
        .installed
        .or(parsed.web)
        .ok_or_else(|| AppError::Cloud("Invalid credentials.json: missing 'installed' or 'web' block.".into()))
}

pub fn has_credentials(storage: &StorageManager) -> bool {
    storage.credentials_file().exists()
}

pub fn is_authenticated(storage: &StorageManager) -> bool {
    secrets::get_secret(KEYRING_DRIVE_TOKEN).is_some() || storage.token_file().exists()
}

/// Verifies that the stored Drive token is still valid with Google; if Google rejects
/// it with `invalid_grant`, clears the dead token and returns `false`.
pub fn is_authenticated_verified(storage: &StorageManager) -> bool {
    if !is_authenticated(storage) {
        return false;
    }
    match get_valid_access_token(storage) {
        Ok(_) => true,
        Err(_) => is_authenticated(storage), // keeps true if offline/network error, false if auto-disconnected
    }
}

pub fn disconnect_drive(storage: &StorageManager) -> AppResult<()> {
    secrets::delete_secret(KEYRING_DRIVE_TOKEN);
    let tf = storage.token_file();
    if tf.exists() {
        fs::remove_file(tf)?;
    }
    Ok(())
}

fn save_stored_token(storage: &StorageManager, stored: &StoredToken) -> AppResult<()> {
    let json = serde_json::to_string_pretty(stored)?;
    if secrets::set_secret(KEYRING_DRIVE_TOKEN, &json) {
        // Scrub any legacy plaintext token.json once safely stored in Windows Credential Manager
        let tf = storage.token_file();
        if tf.exists() {
            let _ = fs::remove_file(tf);
        }
    } else {
        fs::write(storage.token_file(), json)?;
    }
    Ok(())
}

fn load_stored_token(storage: &StorageManager) -> AppResult<StoredToken> {
    if let Some(raw) = secrets::get_secret(KEYRING_DRIVE_TOKEN) {
        if let Ok(tok) = serde_json::from_str::<StoredToken>(&raw) {
            return Ok(tok);
        }
    }
    let raw = fs::read_to_string(storage.token_file())
        .map_err(|_| AppError::Cloud("Google Drive not authenticated.".into()))?;
    let tok: StoredToken = serde_json::from_str(&raw)?;
    // Transparently migrate plaintext token.json into Windows Credential Manager
    let _ = save_stored_token(storage, &tok);
    Ok(tok)
}

/// Runs a desktop OAuth2 loopback authorization flow on an ephemeral `127.0.0.1:0` port.
/// Must be called from a background thread so it never blocks the UI thread.
pub fn run_oauth_loopback(storage: &StorageManager) -> AppResult<()> {
    let secrets = load_client_secrets(&storage.credentials_file())?;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| AppError::Cloud(format!("Failed to bind local OAuth callback port: {e}")))?;
    let port = listener.local_addr()?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    // PKCE verifier & S256 challenge
    let mut verifier_bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut verifier_bytes);
    let code_verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let challenge_hash = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_hash);

    let mut auth_url = url::Url::parse(&secrets.auth_uri)
        .map_err(|e| AppError::Cloud(format!("Invalid auth_uri: {e}")))?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", &secrets.client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", DRIVE_SCOPE)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent")
        .append_pair("code_challenge", &code_challenge)
        .append_pair("code_challenge_method", "S256");

    open::that(auth_url.as_str())
        .map_err(|e| AppError::Cloud(format!("Failed to open browser: {e}")))?;

    // Wait for Google redirect
    let (mut stream, _) = listener.accept()?;
    let mut buf = [0u8; 4096];
    let n = stream.read(&mut buf)?;
    let req_str = String::from_utf8_lossy(&buf[..n]);
    let first_line = req_str.lines().next().unwrap_or("");
    let path_and_query = first_line.split_whitespace().nth(1).unwrap_or("");
    let parsed_cb = url::Url::parse(&format!("http://127.0.0.1{path_and_query}"))
        .map_err(|e| AppError::Cloud(format!("Invalid OAuth callback URL: {e}")))?;

    let code = parsed_cb
        .query_pairs()
        .find(|(k, _)| k == "code")
        .map(|(_, v)| v.into_owned());

    let html_resp = if code.is_some() {
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<html><body style='font-family:sans-serif;text-align:center;padding:40px;'><h2>BetterBudget Connected!</h2><p>You can close this browser tab and return to the desktop app.</p></body></html>"
    } else {
        "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html\r\n\r\n<html><body><h2>Authorization Cancelled or Failed</h2></body></html>"
    };
    let _ = stream.write_all(html_resp.as_bytes());
    let _ = stream.flush();

    let code = code.ok_or_else(|| AppError::Cloud("Authorization code missing from Google callback.".into()))?;

    // Exchange code for token
    let client = Client::new();
    let resp = client
        .post(&secrets.token_uri)
        .form(&[
            ("code", code.as_str()),
            ("client_id", secrets.client_id.as_str()),
            ("client_secret", secrets.client_secret.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("grant_type", "authorization_code"),
            ("code_verifier", code_verifier.as_str()),
        ])
        .send()?;

    if !resp.status().is_success() {
        let body = resp.text().unwrap_or_default();
        return Err(AppError::Cloud(format!("Token exchange failed: {body}")));
    }

    let val: serde_json::Value = resp.json()?;
    let access_token = val
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::Cloud("Missing access_token in response.".into()))?
        .to_string();
    let refresh_token = val
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .map(String::from);

    let stored = StoredToken {
        token: access_token,
        refresh_token,
        token_uri: Some(secrets.token_uri),
        client_id: Some(secrets.client_id),
        client_secret: Some(secrets.client_secret),
    };
    save_stored_token(storage, &stored)?;
    Ok(())
}

fn get_valid_access_token(storage: &StorageManager) -> AppResult<String> {
    let mut stored = load_stored_token(storage)?;

    // Attempt refresh if we have a refresh_token so tokens never fail mid-sync
    if let Some(ref rt) = stored.refresh_token {
        let secrets = load_client_secrets(&storage.credentials_file()).ok();
        let client_id = stored
            .client_id
            .clone()
            .or_else(|| secrets.as_ref().map(|s| s.client_id.clone()));
        let client_secret = stored
            .client_secret
            .clone()
            .or_else(|| secrets.as_ref().map(|s| s.client_secret.clone()));
        let token_uri = stored
            .token_uri
            .clone()
            .unwrap_or_else(default_token_uri);

        if let (Some(cid), Some(csec)) = (client_id, client_secret) {
            let client = Client::new();
            if let Ok(resp) = client
                .post(&token_uri)
                .form(&[
                    ("client_id", cid.as_str()),
                    ("client_secret", csec.as_str()),
                    ("refresh_token", rt.as_str()),
                    ("grant_type", "refresh_token"),
                ])
                .send()
            {
                if resp.status().is_success() {
                    if let Ok(val) = resp.json::<serde_json::Value>() {
                        if let Some(new_tok) = val.get("access_token").and_then(|v| v.as_str()) {
                            stored.token = new_tok.to_string();
                            let _ = save_stored_token(storage, &stored);
                        }
                    }
                } else {
                    let body = resp.text().unwrap_or_default();
                    if body.contains("invalid_grant") || body.contains("unauthorized_client") {
                        let _ = disconnect_drive(storage);
                        return Err(AppError::Cloud(
                            "Google Drive token expired or was revoked. Please reconnect in Settings → Sync & Backup."
                                .into(),
                        ));
                    }
                }
            }
        }
    }

    Ok(stored.token)
}

fn get_or_create_folder(
    client: &Client,
    token: &str,
    parent_id: &str,
    folder_name: &str,
) -> AppResult<String> {
    let q = format!(
        "'{parent_id}' in parents and mimeType='application/vnd.google-apps.folder' and name='{folder_name}' and trashed=false"
    );
    let resp = client
        .get("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(token)
        .query(&[("q", q.as_str()), ("spaces", "drive"), ("fields", "files(id)")])
        .send()?;
    let val: serde_json::Value = resp.json()?;
    if let Some(id) = val
        .get("files")
        .and_then(|f| f.as_array())
        .and_then(|arr| arr.first())
        .and_then(|item| item.get("id"))
        .and_then(|id| id.as_str())
    {
        return Ok(id.to_string());
    }

    let body = serde_json::json!({
        "name": folder_name,
        "mimeType": "application/vnd.google-apps.folder",
        "parents": [parent_id]
    });
    let created = client
        .post("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(token)
        .query(&[("fields", "id")])
        .json(&body)
        .send()?;
    let cval: serde_json::Value = created.json()?;
    cval.get("id")
        .and_then(|v| v.as_str())
        .map(String::from)
        .ok_or_else(|| AppError::Cloud(format!("Failed to create folder '{folder_name}': {cval}")))
}

fn upload_bytes_multipart(
    client: &Client,
    token: &str,
    parent_id: &str,
    drive_filename: &str,
    content_mime: &str,
    bytes: Vec<u8>,
    to_sheet: bool,
) -> AppResult<String> {
    let mut meta = serde_json::json!({
        "name": drive_filename,
        "parents": [parent_id]
    });
    if to_sheet {
        meta["mimeType"] = serde_json::json!("application/vnd.google-apps.spreadsheet");
    }

    let meta_part = reqwest::blocking::multipart::Part::text(meta.to_string())
        .mime_str("application/json")
        .map_err(|e| AppError::Cloud(e.to_string()))?;
    let file_part = reqwest::blocking::multipart::Part::bytes(bytes)
        .mime_str(content_mime)
        .map_err(|e| AppError::Cloud(e.to_string()))?;

    let form = reqwest::blocking::multipart::Form::new()
        .part("metadata", meta_part)
        .part("file", file_part);

    let resp = client
        .post("https://www.googleapis.com/upload/drive/v3/files")
        .bearer_auth(token)
        .query(&[("uploadType", "multipart"), ("fields", "id,webViewLink")])
        .multipart(form)
        .send()?;

    if !resp.status().is_success() {
        let txt = resp.text().unwrap_or_default();
        return Err(AppError::Cloud(format!("Drive upload failed: {txt}")));
    }

    let val: serde_json::Value = resp.json()?;
    Ok(val
        .get("webViewLink")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string())
}

fn capitalize_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        None => String::new(),
        Some(f) => f.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

pub fn list_cloud_backups(
    storage: &StorageManager,
    profile: &str,
    config: &BudgetConfig,
) -> AppResult<Vec<CloudBackupInfo>> {
    let folder_id = config
        .drive_folders
        .effective_folder_id("mainFolder")
        .ok_or_else(|| AppError::Cloud("Google Drive Folder ID is not configured.".into()))?;
    let token = get_valid_access_token(storage)?;
    let client = Client::new();
    let profile_folder_name = format!("Budget Profile - {}", capitalize_first(profile));
    let profile_folder_id = get_or_create_folder(&client, &token, folder_id, &profile_folder_name)?;

    let q = format!(
        "'{profile_folder_id}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false"
    );
    let resp = client
        .get("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(&token)
        .query(&[
            ("q", q.as_str()),
            ("spaces", "drive"),
            ("fields", "files(id,name,createdTime)"),
            ("orderBy", "createdTime desc"),
        ])
        .send()?;
    let val: serde_json::Value = resp.json()?;
    let mut out = Vec::new();
    if let Some(arr) = val.get("files").and_then(|f| f.as_array()) {
        for item in arr {
            if let Ok(info) = serde_json::from_value::<CloudBackupInfo>(item.clone()) {
                if info.name.starts_with("Backup - ") {
                    out.push(info);
                }
            }
        }
    }
    Ok(out)
}

pub fn restore_cloud_backup(
    storage: &StorageManager,
    profile: &str,
    backup_folder_id: &str,
) -> AppResult<BudgetConfig> {
    let token = get_valid_access_token(storage)?;
    let client = Client::new();
    let q = format!(
        "'{backup_folder_id}' in parents and name='budget_config_backup.json' and trashed=false"
    );
    let resp = client
        .get("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(&token)
        .query(&[("q", q.as_str()), ("spaces", "drive"), ("fields", "files(id)")])
        .send()?;
    let val: serde_json::Value = resp.json()?;
    let file_id = val
        .get("files")
        .and_then(|f| f.as_array())
        .and_then(|a| a.first())
        .and_then(|f| f.get("id"))
        .and_then(|id| id.as_str())
        .ok_or_else(|| {
            AppError::Cloud("No 'budget_config_backup.json' found in selected backup folder.".into())
        })?;

    let media = client
        .get(format!("https://www.googleapis.com/drive/v3/files/{file_id}"))
        .bearer_auth(&token)
        .query(&[("alt", "media")])
        .send()?;
    let body = media.text()?;
    let cfg: BudgetConfig = serde_json::from_str(&body)?;
    storage.save_config(profile, &cfg)?;
    Ok(cfg)
}

/// Full cancellable background cloud sync pipeline:
/// 1. Local orphaned image prune
/// 2. Cloud orphaned image prune
/// 3. Upload missing local images & record Drive links
/// 4. Upload JSON backup, CSV export, and Google Sheet into timestamped backup folder
pub fn run_full_cloud_sync<F>(
    storage: StorageManager,
    profile: String,
    mut config: BudgetConfig,
    progress: Arc<Mutex<SyncProgress>>,
    cancel: Arc<AtomicBool>,
    on_progress: F,
) -> AppResult<BudgetConfig>
where
    F: Fn(&SyncProgress),
{
    let update = |cur: usize, tot: usize, msg: &str| {
        if let Ok(mut p) = progress.lock() {
            p.is_active = true;
            p.title = "Google Drive Cloud Sync".to_string();
            p.current = cur;
            p.total = tot.max(1);
            p.message = msg.to_string();
            p.is_error = false;
            on_progress(&p);
        }
    };

    let folder_id = config
        .drive_folders
        .effective_folder_id("mainFolder")
        .ok_or_else(|| AppError::Cloud("Google Drive Folder ID is not configured.".into()))?
        .to_string();

    update(0, 1, "Authenticating with Google Drive...");
    let token = get_valid_access_token(&storage)?;
    let client = Client::new();

    // 1. Local Prune
    update(0, 1, "Pruning local orphaned images...");
    let local_deleted = storage.prune_orphaned_images(&profile, &config)?;
    if cancel.load(Ordering::Relaxed) {
        return Err(AppError::Cloud("Sync cancelled.".into()));
    }

    // 2. Ensure Profile & Images folders on Drive
    let profile_folder_name = format!("Budget Profile - {}", capitalize_first(&profile));
    let profile_folder_id = get_or_create_folder(&client, &token, &folder_id, &profile_folder_name)?;
    let images_folder_id = get_or_create_folder(&client, &token, &profile_folder_id, "Images")?;

    // Map existing cloud images
    update(0, 1, "Listing existing cloud images...");
    let mut existing_cloud: HashMap<String, (String, String)> = HashMap::new();
    let mut page_token: Option<String> = None;
    loop {
        let q = format!("'{images_folder_id}' in parents and trashed=false");
        let mut req = client
            .get("https://www.googleapis.com/drive/v3/files")
            .bearer_auth(&token)
            .query(&[
                ("q", q.as_str()),
                ("spaces", "drive"),
                ("fields", "nextPageToken,files(id,name,webViewLink)"),
            ]);
        if let Some(ref pt) = page_token {
            req = req.query(&[("pageToken", pt.as_str())]);
        }
        let val: serde_json::Value = req.send()?.json()?;
        if let Some(arr) = val.get("files").and_then(|f| f.as_array()) {
            for item in arr {
                if let (Some(id), Some(name)) = (
                    item.get("id").and_then(|v| v.as_str()),
                    item.get("name").and_then(|v| v.as_str()),
                ) {
                    let link = item
                        .get("webViewLink")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    existing_cloud.insert(name.to_string(), (id.to_string(), link));
                }
            }
        }
        page_token = val
            .get("nextPageToken")
            .and_then(|v| v.as_str())
            .map(String::from);
        if page_token.is_none() {
            break;
        }
    }

    let active_images = StorageManager::active_image_filenames(&config);
    let mut cloud_deleted = 0usize;
    let cloud_names: Vec<String> = existing_cloud.keys().cloned().collect();
    for (i, name) in cloud_names.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err(AppError::Cloud("Sync cancelled.".into()));
        }
        if !active_images.contains(name) {
            update(i + 1, cloud_names.len(), &format!("Cloud prune: deleting {name}"));
            if let Some((fid, _)) = existing_cloud.remove(name) {
                let _ = client
                    .delete(format!("https://www.googleapis.com/drive/v3/files/{fid}"))
                    .bearer_auth(&token)
                    .send();
                cloud_deleted += 1;
            }
        }
    }

    // 3. Upload missing local images (with local incremental manifest cache)
    let manifest_path = storage
        .data_dir
        .join(format!("drive_manifest_{}.json", profile.to_lowercase()));
    let mut manifest: HashMap<String, (u64, String)> = fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let img_dir = storage.images_dir(&profile);
    let local_files: Vec<String> = fs::read_dir(&img_dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_file())
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();

    let mut url_map: HashMap<String, String> = HashMap::new();
    let mut uploaded_count = 0usize;
    let mut skipped_count = 0usize;
    for (i, filename) in local_files.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err(AppError::Cloud("Sync cancelled.".into()));
        }
        let key = format!("/api/images/{filename}");
        let file_path = img_dir.join(filename);
        let file_len = fs::metadata(&file_path).map(|m| m.len()).unwrap_or(0);

        if let Some((_, link)) = existing_cloud.get(filename) {
            manifest.insert(filename.clone(), (file_len, link.clone()));
            url_map.insert(key, link.clone());
            skipped_count += 1;
            continue;
        }
        if let Some((cached_len, cached_link)) = manifest.get(filename) {
            if *cached_len == file_len && !cached_link.is_empty() && existing_cloud.contains_key(filename) {
                url_map.insert(key, cached_link.clone());
                skipped_count += 1;
                continue;
            }
        }
        update(
            i + 1,
            local_files.len(),
            &format!("Uploading image ({} skipped): {filename}", skipped_count),
        );
        let bytes = fs::read(&file_path)?;
        let link = upload_bytes_multipart(
            &client,
            &token,
            &images_folder_id,
            filename,
            "application/octet-stream",
            bytes,
            false,
        )?;
        manifest.insert(filename.clone(), (file_len, link.clone()));
        url_map.insert(key, link);
        uploaded_count += 1;
    }
    if let Ok(m_json) = serde_json::to_string(&manifest) {
        let _ = fs::write(&manifest_path, m_json);
    }

    // Update drive_image_urls in config
    for cat in &mut config.physical_assets {
        for item in &mut cat.items {
            item.drive_image_urls = item
                .image_urls
                .iter()
                .map(|u| url_map.get(u).cloned().unwrap_or_else(|| u.clone()))
                .collect();
        }
        for sub in &mut cat.subcategories {
            for item in &mut sub.items {
                item.drive_image_urls = item
                    .image_urls
                    .iter()
                    .map(|u| url_map.get(u).cloned().unwrap_or_else(|| u.clone()))
                    .collect();
            }
        }
    }
    for pur in &mut config.purchases {
        pur.drive_image_urls = pur
            .image_urls
            .iter()
            .map(|u| url_map.get(u).cloned().unwrap_or_else(|| u.clone()))
            .collect();
    }
    storage.save_config(&profile, &config)?;

    // 4. Upload JSON, CSV, and Google Sheet
    let stamp = Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    let backup_folder_name = format!("Backup - {stamp}");
    update(1, 3, "Uploading JSON backup...");
    let backup_folder_id =
        get_or_create_folder(&client, &token, &profile_folder_id, &backup_folder_name)?;

    let json_bytes = serde_json::to_string_pretty(&config)?.into_bytes();
    upload_bytes_multipart(
        &client,
        &token,
        &backup_folder_id,
        "budget_config_backup.json",
        "application/json",
        json_bytes,
        false,
    )?;

    update(2, 3, "Uploading CSV export...");
    let csv_bytes = StorageManager::generate_csv_string(&config)?.into_bytes();
    let csv_name = format!("budget_export_{profile}_{}.csv", today_iso());
    upload_bytes_multipart(
        &client,
        &token,
        &backup_folder_id,
        &csv_name,
        "text/csv",
        csv_bytes.clone(),
        false,
    )?;

    update(3, 3, "Creating Google Sheet...");
    let sheet_name = format!("Budget_Export_{profile}_{}", today_iso());
    upload_bytes_multipart(
        &client,
        &token,
        &backup_folder_id,
        &sheet_name,
        "text/csv",
        csv_bytes,
        true,
    )?;

    if let Ok(mut p) = progress.lock() {
        p.is_active = false;
        p.current = p.total;
        p.message = format!(
            "Sync Complete! Local pruned: {local_deleted} | Cloud pruned: {cloud_deleted} | Uploaded: {uploaded_count}"
        );
        p.is_error = false;
    }

    Ok(config)
}
