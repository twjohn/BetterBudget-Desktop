use crate::auth;
use crate::cloud::{self, SyncProgress};
use crate::finance::calculate_budget;
use crate::models::{today_iso, BudgetConfig};
use crate::phone_drop::{self, PhoneDropInfo, PhoneDropState};
use crate::storage::StorageManager;
use crate::updater::{self, UpdateCheckResult};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use image::{ImageBuffer, Luma};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::Cursor;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

pub struct AppState {
    pub storage: StorageManager,
    pub unlocked: AtomicBool,
    pub sync_progress: Arc<Mutex<SyncProgress>>,
    pub sync_cancel: Arc<AtomicBool>,
}

impl AppState {
    pub fn new() -> Self {
        let storage = StorageManager::new_default().expect("Failed to init BetterBudget data dir");
        Self {
            storage,
            unlocked: AtomicBool::new(false),
            sync_progress: Arc::new(Mutex::new(SyncProgress::default())),
            sync_cancel: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UploadedFile {
    pub name: String,
    pub bytes: Vec<u8>,
}

// --- AUTH COMMANDS ---

#[tauri::command]
pub fn auth_status(state: State<'_, AppState>) -> Value {
    let rec = auth::load_auth(&state.storage.auth_file());
    json!({
        "needs_setup": false,
        "has_legacy_password": rec.has_password(),
        "unlocked": state.unlocked.load(Ordering::Relaxed)
    })
}

#[tauri::command]
pub fn auth_validate(state: State<'_, AppState>) -> Value {
    json!({ "valid": state.unlocked.load(Ordering::Relaxed) })
}

#[tauri::command]
pub async fn auth_unlock_windows_hello(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    #[cfg(target_os = "windows")]
    let hwnd_raw = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_raw: isize = {
        let _ = &window;
        0
    };

    let verified = tauri::async_runtime::spawn_blocking(move || {
        prompt_windows_hello_or_password(hwnd_raw, "Unlock BetterBudget")
    })
    .await
    .map_err(|e| e.to_string())??;

    if !verified {
        return Err("Windows verification was cancelled.".to_string());
    }
    state.unlocked.store(true, Ordering::Relaxed);
    Ok(json!({
        "status": "success",
        "session_id": "desktop-windows-hello"
    }))
}

#[tauri::command]
pub fn auth_setup(state: State<'_, AppState>, password: String) -> Result<Value, String> {
    auth::setup_password(&state.storage.auth_file(), &password).map_err(|e| e.to_string())?;
    let _ = auth::create_desktop_session(&state.storage.auth_file(), 7);
    state.unlocked.store(true, Ordering::Relaxed);
    Ok(json!({
        "status": "success",
        "session_id": "desktop-local",
        "message": "Password set successfully."
    }))
}

#[tauri::command]
pub fn auth_verify(
    state: State<'_, AppState>,
    password: String,
    totp_code: Option<String>,
) -> Result<Value, String> {
    let rec = auth::load_auth(&state.storage.auth_file());
    if !rec.has_password() {
        state.unlocked.store(true, Ordering::Relaxed);
        return Ok(json!({ "status": "success", "session_id": "desktop-local" }));
    }
    match auth::verify_password(&state.storage.auth_file(), &password, totp_code.as_deref()) {
        Ok(_) => {
            let _ = auth::create_desktop_session(&state.storage.auth_file(), 7);
            state.unlocked.store(true, Ordering::Relaxed);
            Ok(json!({ "status": "success", "session_id": "desktop-local" }))
        }
        Err(e) => {
            let msg = e.to_string();
            if msg.contains("2FA code required") {
                Err("2fa_required".to_string())
            } else if msg.contains("Invalid 2FA") {
                Err("Invalid 2FA code.".to_string())
            } else {
                Err("Invalid password.".to_string())
            }
        }
    }
}

#[tauri::command]
pub fn auth_logout(state: State<'_, AppState>) -> Value {
    let _ = auth::clear_desktop_session(&state.storage.auth_file());
    state.unlocked.store(false, Ordering::Relaxed);
    json!({ "status": "success" })
}

#[tauri::command]
pub fn auth_change_password(
    state: State<'_, AppState>,
    current_password: String,
    new_password: String,
    totp_code: Option<String>,
) -> Result<Value, String> {
    auth::change_password(
        &state.storage.auth_file(),
        &current_password,
        &new_password,
        totp_code.as_deref(),
    )
    .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success", "message": "Password updated successfully." }))
}

#[tauri::command]
pub fn auth_sessions(state: State<'_, AppState>) -> Value {
    let rec = auth::load_auth(&state.storage.auth_file());
    let now = chrono::Utc::now().timestamp();
    let created = rec.session_created_at.unwrap_or(now);
    let expires = rec.session_expires_at.unwrap_or(now + 7 * 86400);
    json!({
        "status": "success",
        "sessions": [{
            "id": "desktop-local",
            "created_at": created,
            "expires_at": expires,
            "user_agent": "BetterBudget Native Desktop (Windows)",
            "is_current": true
        }]
    })
}

#[tauri::command]
pub fn auth_2fa_status(state: State<'_, AppState>) -> Value {
    let rec = auth::load_auth(&state.storage.auth_file());
    json!({ "totp_enabled": rec.totp_enabled })
}

#[tauri::command]
pub fn auth_2fa_setup(state: State<'_, AppState>) -> Result<Value, String> {
    let (secret, uri) =
        auth::begin_totp_setup(&state.storage.auth_file()).map_err(|e| e.to_string())?;
    let code = qrcode::QrCode::new(uri.as_bytes()).map_err(|e| e.to_string())?;
    let img: ImageBuffer<Luma<u8>, Vec<u8>> = code.render::<Luma<u8>>().min_dimensions(220, 220).build();
    let mut png_bytes = Cursor::new(Vec::new());
    image::DynamicImage::ImageLuma8(img)
        .write_to(&mut png_bytes, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    let b64 = BASE64_STD.encode(png_bytes.into_inner());
    Ok(json!({
        "status": "success",
        "secret": secret,
        "qr_code": format!("data:image/png;base64,{b64}")
    }))
}

#[tauri::command]
pub fn auth_2fa_enable(state: State<'_, AppState>, totp_code: String) -> Result<Value, String> {
    auth::enable_totp(&state.storage.auth_file(), &totp_code).map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success" }))
}

#[tauri::command]
pub fn auth_2fa_disable(state: State<'_, AppState>, totp_code: String) -> Result<Value, String> {
    auth::disable_totp(&state.storage.auth_file(), &totp_code).map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success" }))
}

// --- PROFILES & CORE BUDGET COMMANDS ---

#[tauri::command]
pub fn list_configs(state: State<'_, AppState>) -> Value {
    let profiles = state.storage.list_profiles();
    let active = state.storage.get_active_profile();
    json!({
        "status": "success",
        "profiles": profiles,
        "active": active
    })
}

#[tauri::command]
pub fn switch_config(state: State<'_, AppState>, profile: String) -> Result<Value, String> {
    let p = profile.trim();
    if p.is_empty() {
        return Err("Invalid profile name.".into());
    }
    state
        .storage
        .set_active_profile(p)
        .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success", "active": p }))
}

#[tauri::command]
pub fn create_config(state: State<'_, AppState>, profile: String) -> Result<Value, String> {
    let created = state
        .storage
        .create_profile(&profile)
        .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success", "active": created }))
}

#[tauri::command]
pub fn delete_config(state: State<'_, AppState>, profile: String) -> Result<Value, String> {
    let next = state
        .storage
        .delete_profile(&profile)
        .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success", "active": next }))
}

#[tauri::command]
pub fn get_budget_config(state: State<'_, AppState>) -> Result<Value, String> {
    let active = state.storage.get_active_profile();
    let cfg = state
        .storage
        .load_config(&active)
        .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success", "data": cfg }))
}

#[tauri::command]
pub fn estimate_tax_rate_cmd(
    request: crate::tax_tables::TaxRateRequest,
) -> Result<crate::tax_tables::TaxRateEstimate, String> {
    Ok(crate::tax_tables::estimate_tax_rates(&request))
}

#[tauri::command]
pub fn calculate_budget_cmd(
    state: State<'_, AppState>,
    mut payload: BudgetConfig,
) -> Result<Value, String> {
    let calc = calculate_budget(&mut payload, &today_iso());
    let active = state.storage.get_active_profile();
    state
        .storage
        .save_config(&active, &payload)
        .map_err(|e| e.to_string())?;

    Ok(json!({
        "status": "success",
        "calculations": {
            "gross_monthly": calc.gross_monthly,
            "stipend": calc.stipend,
            "total_gross_monthly": calc.total_gross_monthly,
            "deduction_401k_monthly": calc.deduction_401k_monthly,
            "annual_401k": calc.annual_401k,
            "pretax_deductions_monthly": calc.pretax_deductions_monthly,
            "monthly_deductions_total": calc.monthly_deductions_total,
            "ira_monthly_cash_flow": calc.ira_monthly_cash_flow,
            "raw_annual_ira": calc.raw_annual_ira,
            "ira_match_annual": calc.ira_match_annual,
            "taxable_income_monthly": calc.taxable_income_monthly,
            "taxes": calc.taxes,
            "net_income": calc.net_income,
            "savings_monthly": calc.savings_monthly,
            "needs_total": calc.needs_total,
            "wants_total": calc.wants_total,
            "debts_total": calc.debts_total,
            "total_expenses": calc.total_expenses,
            "yearly_expenses_total": calc.yearly_expenses_total,
            "remaining_balance": calc.remaining_balance,
            "excess_401k": calc.excess_401k,
            "excess_401k_taxed": calc.excess_401k_taxed,
            "excess_ira": calc.excess_ira,
            "excess_ira_taxed": calc.excess_ira_taxed,
            "yearly_remaining_balance": calc.yearly_remaining_balance,
            "total_liquid": calc.total_liquid,
            "total_assets": calc.total_assets,
            "total_debt": calc.total_debt,
            "net_worth": calc.net_worth,
            "retirement_projections": {
                "fv_401k": calc.retirement.fv_401k,
                "fv_ira": calc.retirement.fv_ira,
                "total_nest_egg": calc.retirement.total_nest_egg,
                "years_to_grow": calc.retirement.years_to_grow,
                "timeline": calc.retirement.timeline
            }
        }
    }))
}

// --- EXPORTS, RESTORE & CSV IMPORT ---

#[tauri::command]
pub async fn export_file(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    kind: String,
    default_filename: String,
) -> Result<Value, String> {
    let storage = state.storage.clone();
    let active = storage.get_active_profile();
    let config = storage.load_config(&active).map_err(|e| e.to_string())?;

    let mut dlg = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_file_name(&default_filename);
    dlg = match kind.as_str() {
        "json" => dlg.add_filter("JSON File", &["json"]),
        "csv" => dlg.add_filter("CSV Spreadsheet", &["csv"]),
        "excel" => dlg.add_filter("Excel Workbook", &["xlsx"]),
        _ => dlg.add_filter("ZIP Archive", &["zip"]),
    };
    let Some(handle) = dlg.save_file().await else {
        return Ok(json!({ "status": "cancelled" }));
    };
    let dest = handle.path().to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let emit_prog = |active_flag: bool, cur: usize, tot: usize, msg: &str, err: bool| {
            let _ = app.emit(
                "sync-progress",
                json!({
                    "is_active": active_flag,
                    "title": "Local Export",
                    "current": cur,
                    "total": tot.max(1),
                    "message": msg,
                    "error": err,
                    "cancellable": false,
                    "lock_ui": false
                }),
            );
        };

        emit_prog(true, 0, 1, "Starting local export...", false);

        let res: Result<(), String> = match kind.as_str() {
            "json" => serde_json::to_string_pretty(&config)
                .map_err(|e| e.to_string())
                .and_then(|s| fs::write(&dest, s).map_err(|e| e.to_string())),
            "csv" => StorageManager::generate_csv_string(&config)
                .map_err(|e| e.to_string())
                .and_then(|s| fs::write(&dest, s).map_err(|e| e.to_string())),
            "excel" => StorageManager::generate_xlsx_bytes(&config)
                .map_err(|e| e.to_string())
                .and_then(|bytes| fs::write(&dest, bytes).map_err(|e| e.to_string())),
            "all" | "images" => storage
                .export_complete_zip(&active, &config, &dest, |cur, tot, msg| {
                    emit_prog(true, cur, tot, msg, false);
                })
                .map_err(|e| e.to_string()),
            _ => Err(format!("Unknown export kind: {kind}")),
        };

        match res {
            Ok(()) => {
                if kind == "all" {
                    let meta_path = storage.data_dir.join("backup_health_meta.json");
                    let mut meta = fs::read_to_string(&meta_path)
                        .ok()
                        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                        .unwrap_or_else(|| json!({}));
                    meta["lastZipExportAt"] = json!(chrono::Utc::now().to_rfc3339());
                    if let Ok(s) = serde_json::to_string_pretty(&meta) {
                        let _ = fs::write(&meta_path, s);
                    }
                }
                emit_prog(
                    false,
                    1,
                    1,
                    &format!("Export Complete! Saved to {}", dest.display()),
                    false,
                );
                Ok(json!({ "status": "success", "path": dest.display().to_string() }))
            }
            Err(e) => {
                emit_prog(false, 1, 1, &format!("Export failed: {e}"), true);
                Err(e)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_local_zip(
    state: State<'_, AppState>,
    bytes: Vec<u8>,
    totp_code: Option<String>,
) -> Result<Value, String> {
    let mut auth_rec = auth::load_auth(&state.storage.auth_file());
    if auth_rec.totp_enabled {
        let code = totp_code.as_deref().ok_or("2FA code required.")?;
        let secret = auth::load_totp_secret(&state.storage.auth_file(), &mut auth_rec)
            .ok_or("2FA secret missing.")?;
        if !auth::verify_totp_secret(&secret, code).map_err(|e| e.to_string())? {
            return Err("Invalid 2FA code.".into());
        }
    }

    let storage = state.storage.clone();
    let active = storage.get_active_profile();
    tauri::async_runtime::spawn_blocking(move || {
        let tmp = std::env::temp_dir().join(format!("bb_restore_{}.zip", uuid::Uuid::new_v4()));
        fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
        let res = storage.restore_from_zip(&active, &tmp);
        let _ = fs::remove_file(&tmp);
        res.map_err(|e| e.to_string())?;
        Ok(json!({ "status": "success", "message": "Local backup restored successfully." }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn parse_csv_bytes(bytes: Vec<u8>) -> Result<Value, String> {
    let tmp = std::env::temp_dir().join(format!("bb_cards_{}.csv", uuid::Uuid::new_v4()));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    let res = StorageManager::parse_trading_cards_csv(&tmp);
    let _ = fs::remove_file(&tmp);
    let items = res.map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success", "items": items }))
}

// --- IMAGE COMMANDS ---

#[tauri::command]
pub fn upload_item_images(
    state: State<'_, AppState>,
    prefix: String,
    files: Vec<UploadedFile>,
) -> Result<Value, String> {
    let active = state.storage.get_active_profile();
    let dir = state.storage.images_dir(&active);
    let mut urls = Vec::new();
    for f in files {
        let ext = f
            .name
            .rsplit('.')
            .next()
            .filter(|e| e.len() <= 5)
            .unwrap_or("png")
            .to_lowercase();
        let uid = &uuid::Uuid::new_v4().simple().to_string()[..8];
        let filename = format!("{prefix}_{uid}.{ext}");
        fs::write(dir.join(&filename), f.bytes).map_err(|e| e.to_string())?;
        urls.push(format!("/api/images/{filename}"));
    }
    Ok(json!({ "status": "success", "image_urls": urls }))
}

#[tauri::command]
pub fn delete_item_image(
    state: State<'_, AppState>,
    kind: String,
    item_id: String,
    image_url: String,
) -> Result<Value, String> {
    if state
        .sync_progress
        .lock()
        .map(|p| p.is_active)
        .unwrap_or(false)
    {
        return Err("Cannot delete images while background sync is running.".into());
    }
    let active = state.storage.get_active_profile();
    state.storage.delete_image_file(&active, &image_url);

    if let Ok(mut cfg) = state.storage.load_config(&active) {
        let mut updated = false;
        if kind == "purchase" {
            for pur in &mut cfg.purchases {
                if pur.id == item_id {
                    if let Some(pos) = pur.image_urls.iter().position(|u| u == &image_url) {
                        pur.image_urls.remove(pos);
                        if pos < pur.drive_image_urls.len() {
                            pur.drive_image_urls.remove(pos);
                        }
                        updated = true;
                    }
                }
            }
        } else {
            for cat in &mut cfg.physical_assets {
                for item in &mut cat.items {
                    if item.id == item_id {
                        if let Some(pos) = item.image_urls.iter().position(|u| u == &image_url) {
                            item.image_urls.remove(pos);
                            if pos < item.drive_image_urls.len() {
                                item.drive_image_urls.remove(pos);
                            }
                            updated = true;
                        }
                    }
                }
                for sub in &mut cat.subcategories {
                    for item in &mut sub.items {
                        if item.id == item_id {
                            if let Some(pos) = item.image_urls.iter().position(|u| u == &image_url) {
                                item.image_urls.remove(pos);
                                if pos < item.drive_image_urls.len() {
                                    item.drive_image_urls.remove(pos);
                                }
                                updated = true;
                            }
                        }
                    }
                }
            }
        }
        if updated {
            let _ = state.storage.save_config(&active, &cfg);
        }
    }

    Ok(json!({ "status": "success" }))
}

#[tauri::command]
pub fn cleanup_images(state: State<'_, AppState>, image_urls: Vec<String>) -> Value {
    let active = state.storage.get_active_profile();
    for url in image_urls {
        state.storage.delete_image_file(&active, &url);
    }
    json!({ "status": "success" })
}

#[tauri::command]
pub fn prune_orphaned_images(app: AppHandle, state: State<'_, AppState>) -> Value {
    let active = state.storage.get_active_profile();
    let cfg = state.storage.load_config(&active).unwrap_or_default();
    let deleted = state
        .storage
        .prune_orphaned_images(&active, &cfg)
        .unwrap_or(0);
    let _ = app.emit(
        "sync-progress",
        json!({
            "is_active": false,
            "title": "System Maintenance",
            "current": 1,
            "total": 1,
            "message": format!("Prune Complete! Deleted {deleted} orphaned local images."),
            "error": false,
            "cancellable": false,
            "lock_ui": false
        }),
    );
    json!({ "status": "started", "deleted": deleted })
}

// --- GOOGLE DRIVE COMMANDS ---

#[tauri::command]
pub async fn drive_status(state: State<'_, AppState>) -> Result<Value, String> {
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let authenticated = cloud::is_authenticated_verified(&storage);
        let has_credentials = cloud::has_credentials(&storage);
        Ok(json!({
            "has_credentials": has_credentials,
            "authenticated": authenticated
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn drive_upload_credentials(state: State<'_, AppState>, bytes: Vec<u8>) -> Result<Value, String> {
    fs::write(state.storage.credentials_file(), bytes).map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success" }))
}

#[tauri::command]
pub async fn drive_connect(state: State<'_, AppState>) -> Result<Value, String> {
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || cloud::run_oauth_loopback(&storage))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success" }))
}

#[tauri::command]
pub fn drive_disconnect(state: State<'_, AppState>) -> Result<Value, String> {
    cloud::disconnect_drive(&state.storage).map_err(|e| e.to_string())?;
    Ok(json!({ "status": "disconnected" }))
}

#[tauri::command]
pub fn drive_sync_status(state: State<'_, AppState>) -> Value {
    let p = state.sync_progress.lock().map(|g| g.clone()).unwrap_or_default();
    json!({
        "is_active": p.is_active,
        "title": p.title,
        "current": p.current,
        "total": p.total,
        "message": p.message,
        "error": p.is_error,
        "cancellable": p.is_active,
        "lock_ui": false
    })
}

#[tauri::command]
pub fn drive_sync_cancel(state: State<'_, AppState>) -> Value {
    state.sync_cancel.store(true, Ordering::Relaxed);
    json!({ "status": "success", "message": "Cancellation requested." })
}

#[tauri::command]
pub fn drive_start_sync(app: AppHandle, state: State<'_, AppState>) -> Value {
    if state
        .sync_progress
        .lock()
        .map(|p| p.is_active)
        .unwrap_or(false)
    {
        return json!({ "status": "error", "message": "Task already in progress." });
    }
    state.sync_cancel.store(false, Ordering::Relaxed);
    let storage = state.storage.clone();
    let profile = storage.get_active_profile();
    let config = storage.load_config(&profile).unwrap_or_default();
    let progress = state.sync_progress.clone();
    let cancel = state.sync_cancel.clone();

    if let Ok(mut p) = progress.lock() {
        p.is_active = true;
        p.title = "Cloud Sync".into();
        p.current = 0;
        p.total = 1;
        p.message = "Initializing Google Drive sync...".into();
        p.is_error = false;
    }

    std::thread::spawn(move || {
        let app_for_cb = app.clone();
        let res = cloud::run_full_cloud_sync(
            storage,
            profile,
            config,
            progress.clone(),
            cancel,
            move |p| {
                let _ = app_for_cb.emit(
                    "sync-progress",
                    json!({
                        "is_active": p.is_active,
                        "title": p.title,
                        "current": p.current,
                        "total": p.total,
                        "message": p.message,
                        "error": p.is_error,
                        "cancellable": p.is_active,
                        "lock_ui": false
                    }),
                );
            },
        );
        if let Err(e) = res {
            if let Ok(mut p) = progress.lock() {
                p.is_active = false;
                p.message = format!("Error: {e}");
                p.is_error = true;
            }
        }
        let final_p = progress.lock().map(|g| g.clone()).unwrap_or_default();
        let _ = app.emit(
            "sync-progress",
            json!({
                "is_active": final_p.is_active,
                "title": final_p.title,
                "current": final_p.current,
                "total": final_p.total,
                "message": final_p.message,
                "error": final_p.is_error,
                "cancellable": false,
                "lock_ui": false
            }),
        );
    });

    json!({ "status": "started", "message": "Background cloud sync initiated." })
}

#[tauri::command]
pub async fn drive_list_backups(state: State<'_, AppState>) -> Result<Value, String> {
    let storage = state.storage.clone();
    let profile = storage.get_active_profile();
    let config = storage.load_config(&profile).map_err(|e| e.to_string())?;
    let backups = tauri::async_runtime::spawn_blocking(move || {
        cloud::list_cloud_backups(&storage, &profile, &config)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;

    Ok(json!({ "status": "success", "backups": backups }))
}

#[tauri::command]
pub async fn drive_restore_backup(
    state: State<'_, AppState>,
    backup_folder_id: String,
    totp_code: Option<String>,
) -> Result<Value, String> {
    let mut auth_rec = auth::load_auth(&state.storage.auth_file());
    if auth_rec.totp_enabled {
        let code = totp_code.as_deref().ok_or("2FA code required.")?;
        let secret = auth::load_totp_secret(&state.storage.auth_file(), &mut auth_rec)
            .ok_or("2FA secret missing.")?;
        if !auth::verify_totp_secret(&secret, code).map_err(|e| e.to_string())? {
            return Err("Invalid 2FA code.".into());
        }
    }
    let storage = state.storage.clone();
    let profile = storage.get_active_profile();
    tauri::async_runtime::spawn_blocking(move || {
        cloud::restore_cloud_backup(&storage, &profile, &backup_folder_id)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;

    Ok(json!({ "status": "success", "message": "Cloud backup restored successfully." }))
}

#[tauri::command]
pub async fn import_legacy_folder(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(dir) = rfd::FileDialog::new()
            .set_parent(&window)
            .set_title("Select Legacy BetterBudget 'data' Folder")
            .pick_folder()
        else {
            return Ok(json!({ "status": "cancelled" }));
        };
        let count = storage
            .import_legacy_data_dir(&dir)
            .map_err(|e| e.to_string())?;
        Ok(json!({
            "status": "success",
            "imported": count,
            "path": dir.display().to_string()
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

// --- IPHONE LAN PHOTO DROP COMMANDS ---

#[tauri::command]
pub fn phone_drop_start(
    app: AppHandle,
    drop_state: State<'_, PhoneDropState>,
) -> Result<PhoneDropInfo, String> {
    phone_drop::start_server(app, &drop_state)
}

#[tauri::command]
pub fn phone_drop_stop(drop_state: State<'_, PhoneDropState>) -> PhoneDropInfo {
    phone_drop::stop_server(&drop_state);
    drop_state.snapshot()
}

#[tauri::command]
pub fn phone_drop_status(drop_state: State<'_, PhoneDropState>) -> PhoneDropInfo {
    drop_state.snapshot()
}

#[tauri::command]
pub async fn phone_drop_choose_folder(
    window: tauri::WebviewWindow,
    drop_state: State<'_, PhoneDropState>,
) -> Result<PhoneDropInfo, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_parent(&window)
            .set_title("Choose Photo Drop Save Folder")
            .pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(dir) = picked {
        drop_state.set_save_dir(dir);
    }
    Ok(drop_state.snapshot())
}

#[cfg(target_os = "windows")]
fn open_folder_on_same_monitor(hwnd_raw: isize, dir: &std::path::Path) -> Result<(), String> {
    use std::collections::HashSet;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowRect, IsWindowVisible, SetForegroundWindow,
        SetWindowPos, SWP_NOSIZE, SWP_SHOWWINDOW,
    };

    unsafe extern "system" fn collect_explorer(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if IsWindowVisible(hwnd).as_bool() {
            let mut buf = [0u16; 64];
            let len = GetClassNameW(hwnd, &mut buf);
            if len > 0 && String::from_utf16_lossy(&buf[..len as usize]) == "CabinetWClass" {
                let set = &mut *(lparam.0 as *mut HashSet<isize>);
                set.insert(hwnd.0 as isize);
            }
        }
        BOOL(1)
    }

    let mut before = HashSet::<isize>::new();
    unsafe {
        let _ = EnumWindows(
            Some(collect_explorer),
            LPARAM(&mut before as *mut HashSet<isize> as isize),
        );
    }

    std::process::Command::new("explorer")
        .arg(dir)
        .spawn()
        .map_err(|e| format!("Failed to open folder: {e}"))?;

    if hwnd_raw != 0 {
        std::thread::spawn(move || {
            let app_hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
            let app_mon = unsafe { MonitorFromWindow(app_hwnd, MONITOR_DEFAULTTONEAREST) };
            let mut mi = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if !unsafe { GetMonitorInfoW(app_mon, &mut mi).as_bool() } {
                return;
            }
            let work = mi.rcWork;
            for _ in 0..24 {
                std::thread::sleep(std::time::Duration::from_millis(80));
                let mut now = HashSet::<isize>::new();
                unsafe {
                    let _ = EnumWindows(
                        Some(collect_explorer),
                        LPARAM(&mut now as *mut HashSet<isize> as isize),
                    );
                }
                if let Some(&new_raw) = now.difference(&before).next() {
                    let exp_hwnd = HWND(new_raw as *mut std::ffi::c_void);
                    let exp_mon = unsafe { MonitorFromWindow(exp_hwnd, MONITOR_DEFAULTTONEAREST) };
                    if exp_mon != app_mon {
                        let mut r = RECT::default();
                        let (w, h) = if unsafe { GetWindowRect(exp_hwnd, &mut r).is_ok() } {
                            ((r.right - r.left).max(400), (r.bottom - r.top).max(300))
                        } else {
                            (960, 640)
                        };
                        let x = work.left + ((work.right - work.left - w) / 2).max(24);
                        let y = work.top + ((work.bottom - work.top - h) / 2).max(24);
                        unsafe {
                            let _ = SetWindowPos(
                                exp_hwnd,
                                HWND::default(),
                                x,
                                y,
                                0,
                                0,
                                SWP_NOSIZE | SWP_SHOWWINDOW,
                            );
                        }
                    }
                    unsafe {
                        let _ = SetForegroundWindow(exp_hwnd);
                    }
                    break;
                }
            }
        });
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn open_folder_on_same_monitor(_hwnd_raw: isize, dir: &std::path::Path) -> Result<(), String> {
    open::that(dir).map_err(|e| format!("Failed to open folder: {e}"))
}

#[tauri::command]
pub fn phone_drop_open_folder(
    window: tauri::WebviewWindow,
    drop_state: State<'_, PhoneDropState>,
) -> Result<(), String> {
    let dir = drop_state
        .save_dir
        .lock()
        .map(|p| p.clone())
        .map_err(|_| "Lock error".to_string())?;
    let _ = fs::create_dir_all(&dir);
    #[cfg(target_os = "windows")]
    let hwnd_raw = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_raw: isize = { let _ = &window; 0 };
    open_folder_on_same_monitor(hwnd_raw, &dir)
}

#[tauri::command]
pub fn phone_drop_delete_file(
    drop_state: State<'_, PhoneDropState>,
    filename: String,
) -> Result<PhoneDropInfo, String> {
    drop_state.delete_photo(&filename)?;
    Ok(drop_state.snapshot())
}

#[tauri::command]
pub fn phone_drop_attach_to_item(
    state: State<'_, AppState>,
    drop_state: State<'_, PhoneDropState>,
    filename: String,
    kind: String,
    item_id: String,
    remove_after: bool,
) -> Result<Value, String> {
    let src_path = drop_state.resolve_photo_path(&filename)?;
    if !src_path.exists() {
        return Err(format!("Photo '{filename}' not found in Photo Drop folder."));
    }
    let active = state.storage.get_active_profile();
    let prefix = if kind == "purchase" {
        format!("pur_{item_id}")
    } else {
        item_id.clone()
    };
    let image_url = state
        .storage
        .import_image(&active, &prefix, &src_path)
        .map_err(|e| e.to_string())?;

    let mut cfg = state
        .storage
        .load_config(&active)
        .map_err(|e| e.to_string())?;
    let mut attached = false;
    if kind == "purchase" {
        for pur in &mut cfg.purchases {
            if pur.id == item_id {
                pur.image_urls.insert(0, image_url.clone());
                attached = true;
                break;
            }
        }
    } else {
        'outer: for cat in &mut cfg.physical_assets {
            for item in &mut cat.items {
                if item.id == item_id {
                    item.image_urls.insert(0, image_url.clone());
                    attached = true;
                    break 'outer;
                }
            }
            for sub in &mut cat.subcategories {
                for item in &mut sub.items {
                    if item.id == item_id {
                        item.image_urls.insert(0, image_url.clone());
                        attached = true;
                        break 'outer;
                    }
                }
            }
        }
    }

    if !attached {
        return Err("Target item not found.".into());
    }
    state
        .storage
        .save_config(&active, &cfg)
        .map_err(|e| e.to_string())?;

    if remove_after {
        let _ = drop_state.delete_photo(&filename);
    }

    Ok(json!({
        "status": "success",
        "image_url": image_url,
        "photo_drop": drop_state.snapshot()
    }))
}

// --- GITHUB RELEASES IN-APP UPDATER ---

#[tauri::command]
pub fn get_app_version() -> Value {
    json!({
        "version": updater::CURRENT_VERSION,
        "repo": updater::GITHUB_REPO
    })
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(updater::check_latest_release)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn install_update(app: AppHandle, download_url: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || updater::download_and_stage_update(&download_url))
        .await
        .map_err(|e| e.to_string())??;
    // Exit cleanly so the detached helper replaces the running binary and relaunches
    app.exit(0);
    Ok(json!({ "status": "restarting" }))
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<Value, String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http:// and https:// URLs are allowed.".into());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Invalid URL characters.".into());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    Ok(json!({ "status": "ok" }))
}

#[tauri::command]
pub async fn export_encrypted_backup(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    passphrase: String,
) -> Result<Value, String> {
    if passphrase.len() < 6 {
        return Err("Passphrase must be at least 6 characters long.".into());
    }
    let storage = state.storage.clone();
    let active = storage.get_active_profile();
    let config = storage.load_config(&active).map_err(|e| e.to_string())?;

    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let default_name = format!("betterbudget_encrypted_{today}.bbenc");
    let Some(handle) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_file_name(&default_name)
        .add_filter("BetterBudget Encrypted Backup", &["bbenc"])
        .save_file()
        .await
    else {
        return Ok(json!({ "status": "cancelled" }));
    };
    let dest = handle.path().to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let emit_prog = |active_flag: bool, cur: usize, tot: usize, msg: &str, err: bool| {
            let _ = app.emit(
                "sync-progress",
                json!({
                    "is_active": active_flag,
                    "title": "Encrypted Backup Export",
                    "current": cur,
                    "total": tot.max(1),
                    "message": msg,
                    "error": err,
                    "cancellable": false,
                    "lock_ui": false
                }),
            );
        };

        emit_prog(true, 0, 3, "Building profile archive...", false);
        let tmp_zip = std::env::temp_dir().join(format!("bb_enc_{}.zip", uuid::Uuid::new_v4()));
        let zip_res = storage
            .export_complete_zip(&active, &config, &tmp_zip, |cur, tot, msg| {
                emit_prog(true, cur, tot, msg, false);
            })
            .map_err(|e| e.to_string());
        if let Err(e) = zip_res {
            let _ = fs::remove_file(&tmp_zip);
            emit_prog(false, 1, 1, &format!("Export failed: {e}"), true);
            return Err(e);
        }

        emit_prog(true, 2, 3, "Encrypting backup with AES-256-GCM...", false);
        let zip_bytes = match fs::read(&tmp_zip) {
            Ok(b) => {
                let _ = fs::remove_file(&tmp_zip);
                b
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp_zip);
                emit_prog(false, 1, 1, &format!("Read temp archive failed: {e}"), true);
                return Err(e.to_string());
            }
        };

        let encrypted = match crate::encrypted_backup::encrypt_bytes(&zip_bytes, &passphrase) {
            Ok(b) => b,
            Err(e) => {
                emit_prog(false, 1, 1, &e, true);
                return Err(e);
            }
        };

        if let Err(e) = fs::write(&dest, &encrypted) {
            emit_prog(false, 1, 1, &format!("Write failed: {e}"), true);
            return Err(e.to_string());
        }

        let meta_path = storage.data_dir.join("backup_health_meta.json");
        let mut meta = fs::read_to_string(&meta_path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or_else(|| json!({}));
        meta["lastEncryptedExportAt"] = json!(chrono::Utc::now().to_rfc3339());
        if let Ok(s) = serde_json::to_string_pretty(&meta) {
            let _ = fs::write(&meta_path, s);
        }

        emit_prog(
            false,
            3,
            3,
            &format!("Encrypted backup saved ({} KB)", encrypted.len() / 1024),
            false,
        );
        Ok(json!({
            "status": "success",
            "path": dest.to_string_lossy(),
            "bytes": encrypted.len()
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_encrypted_backup(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    passphrase: String,
) -> Result<Value, String> {
    if passphrase.len() < 6 {
        return Err("Passphrase must be at least 6 characters long.".into());
    }
    let Some(handle) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("BetterBudget Encrypted Backup", &["bbenc"])
        .pick_file()
        .await
    else {
        return Ok(json!({ "status": "cancelled" }));
    };
    let src = handle.path().to_path_buf();
    let storage = state.storage.clone();
    let active = storage.get_active_profile();

    tauri::async_runtime::spawn_blocking(move || {
        let blob = fs::read(&src).map_err(|e| format!("Failed to read backup file: {e}"))?;
        let zip_bytes = crate::encrypted_backup::decrypt_bytes(&blob, &passphrase)?;
        let tmp_zip = std::env::temp_dir().join(format!("bb_dec_{}.zip", uuid::Uuid::new_v4()));
        fs::write(&tmp_zip, &zip_bytes).map_err(|e| e.to_string())?;
        let res = storage.restore_from_zip(&active, &tmp_zip);
        let _ = fs::remove_file(&tmp_zip);
        res.map_err(|e| e.to_string())?;
        Ok(json!({
            "status": "success",
            "message": "Encrypted backup decrypted and restored successfully."
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn open_item_attachment(state: State<'_, AppState>, image_url: String) -> Result<Value, String> {
    let raw = image_url.trim();
    let rel = raw
        .strip_prefix("http://bbimg.localhost/")
        .or_else(|| raw.strip_prefix("/api/images/"))
        .unwrap_or(raw)
        .split('?')
        .next()
        .unwrap_or("");
    let decoded = urlencoding::decode(rel)
        .map(|c| c.into_owned())
        .unwrap_or_else(|_| rel.to_string());
    let active = state.storage.get_active_profile();
    let path = state.storage.resolve_image_path(&active, &decoded);
    if !path.exists() {
        return Err("Attachment file not found on disk.".into());
    }
    open::that(&path).map_err(|e| format!("Failed to open attachment: {e}"))?;
    Ok(json!({ "status": "ok" }))
}

#[tauri::command]
pub fn get_backup_health(state: State<'_, AppState>) -> Value {
    let active = state.storage.get_active_profile();
    let mut issues: Vec<String> = Vec::new();

    // 1. Validate active config JSON & attachment references
    let mut total_attachment_refs = 0usize;
    let mut missing_attachments: Vec<String> = Vec::new();
    let config_valid = match state.storage.load_config(&active) {
        Ok(cfg) => {
            let mut check_url = |u: &str| {
                if u.trim().is_empty() {
                    return;
                }
                total_attachment_refs += 1;
                let rel = u
                    .trim()
                    .strip_prefix("http://bbimg.localhost/")
                    .or_else(|| u.trim().strip_prefix("/api/images/"))
                    .unwrap_or(u.trim())
                    .split('?')
                    .next()
                    .unwrap_or("");
                let decoded = urlencoding::decode(rel)
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| rel.to_string());
                if !state.storage.resolve_image_path(&active, &decoded).exists() {
                    missing_attachments.push(decoded);
                }
            };
            for p in &cfg.purchases {
                for u in &p.image_urls {
                    check_url(u);
                }
            }
            for cat in &cfg.physical_assets {
                for item in &cat.items {
                    for u in &item.image_urls {
                        check_url(u);
                    }
                }
                for sub in &cat.subcategories {
                    for item in &sub.items {
                        for u in &item.image_urls {
                            check_url(u);
                        }
                    }
                }
            }
            true
        }
        Err(_) => {
            issues.push("Active profile JSON could not be parsed.".to_string());
            false
        }
    };

    if !missing_attachments.is_empty() {
        issues.push(format!(
            "{} image/PDF attachment reference(s) missing on disk.",
            missing_attachments.len()
        ));
    }

    // 2. Latest local snapshot freshness & JSON readability
    let snap_dir = state.storage.data_dir.join("snapshots");
    let mut snaps: Vec<(std::path::PathBuf, std::time::SystemTime)> = Vec::new();
    if let Ok(entries) = fs::read_dir(&snap_dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_file() && p.extension().and_then(|x| x.to_str()) == Some("json") {
                if let Ok(meta) = e.metadata() {
                    if let Ok(mod_time) = meta.modified() {
                        snaps.push((p, mod_time));
                    }
                }
            }
        }
    }
    snaps.sort_by(|a, b| b.1.cmp(&a.1));
    let snapshot_count = snaps.len();
    let (latest_snapshot_name, latest_snapshot_age_hours, latest_snapshot_valid) =
        if let Some((path, mtime)) = snaps.first() {
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            let age_hrs = std::time::SystemTime::now()
                .duration_since(*mtime)
                .map(|d| (d.as_secs_f64() / 3600.0 * 10.0).round() / 10.0)
                .unwrap_or(0.0);
            let valid = fs::read_to_string(path)
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .is_some();
            if !valid {
                issues.push("Latest local snapshot JSON failed integrity check.".to_string());
            } else if age_hrs > 168.0 {
                issues.push("Latest local snapshot is over 7 days old.".to_string());
            }
            (Some(name), Some(age_hrs), valid)
        } else {
            issues.push("No local snapshots found yet — click Snapshot Now.".to_string());
            (None, None, false)
        };

    // 3. Export timestamps & Drive status
    let meta_path = state.storage.data_dir.join("backup_health_meta.json");
    let meta = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or_else(|| json!({}));
    let last_zip_export_at = meta
        .get("lastZipExportAt")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let last_encrypted_export_at = meta
        .get("lastEncryptedExportAt")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let manifest_path = state
        .storage
        .data_dir
        .join(format!("drive_manifest_{active}.json"));
    let last_drive_sync_at = fs::metadata(&manifest_path)
        .ok()
        .and_then(|m| m.modified().ok())
        .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339());
    let drive_connected = cloud::has_credentials(&state.storage) || last_drive_sync_at.is_some();

    let overall_status = if !config_valid || !missing_attachments.is_empty() || (snapshot_count > 0 && !latest_snapshot_valid) {
        "attention"
    } else if !issues.is_empty() {
        "warning"
    } else {
        "healthy"
    };

    json!({
        "overallStatus": overall_status,
        "configValid": config_valid,
        "snapshotCount": snapshot_count,
        "latestSnapshotName": latest_snapshot_name,
        "latestSnapshotAgeHours": latest_snapshot_age_hours,
        "latestSnapshotValid": latest_snapshot_valid,
        "totalAttachmentRefs": total_attachment_refs,
        "missingAttachmentCount": missing_attachments.len(),
        "missingAttachments": missing_attachments.into_iter().take(10).collect::<Vec<_>>(),
        "driveConnected": drive_connected,
        "lastDriveSyncAt": last_drive_sync_at,
        "lastZipExportAt": last_zip_export_at,
        "lastEncryptedExportAt": last_encrypted_export_at,
        "issues": issues
    })
}

#[tauri::command]
pub fn reveal_item_image(state: State<'_, AppState>, image_url: String) -> Result<Value, String> {
    let raw = image_url.trim();
    let rel = raw
        .strip_prefix("http://bbimg.localhost/")
        .or_else(|| raw.strip_prefix("/api/images/"))
        .unwrap_or(raw)
        .split('?')
        .next()
        .unwrap_or("");
    let decoded = urlencoding::decode(rel)
        .map(|c| c.into_owned())
        .unwrap_or_else(|_| rel.to_string());
    let active = state.storage.get_active_profile();
    let path = state.storage.resolve_image_path(&active, &decoded);
    if !path.exists() {
        return Err("Image file not found on disk.".into());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", path.display()))
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Failed to reveal file: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(parent) = path.parent() {
            std::process::Command::new("xdg-open")
                .arg(parent)
                .spawn()
                .map_err(|e| format!("Failed to open folder: {e}"))?;
        }
    }
    Ok(json!({ "status": "ok" }))
}

#[tauri::command]
pub async fn parse_pdf_statement(bytes: Vec<u8>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let res = crate::pdf_import::parse_pdf_bytes(&bytes)?;
        serde_json::to_value(res).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn pdf_templates_path(state: &AppState) -> std::path::PathBuf {
    state.storage.data_dir.join("pdf_templates.json")
}

#[tauri::command]
pub fn list_pdf_templates(state: State<'_, AppState>) -> Value {
    let path = pdf_templates_path(&state);
    let list: Vec<Value> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    json!({ "templates": list })
}

#[tauri::command]
pub fn save_pdf_template(state: State<'_, AppState>, template: Value) -> Result<Value, String> {
    let path = pdf_templates_path(&state);
    let mut list: Vec<Value> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let id = template
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if id.is_empty() {
        return Err("Template missing id.".into());
    }
    if let Some(pos) = list
        .iter()
        .position(|t| t.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
    {
        list[pos] = template;
    } else {
        list.push(template);
    }
    let body = serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("Failed to save templates: {e}"))?;
    Ok(json!({ "status": "ok", "templates": list }))
}

#[tauri::command]
pub fn delete_pdf_template(state: State<'_, AppState>, id: String) -> Result<Value, String> {
    let path = pdf_templates_path(&state);
    let mut list: Vec<Value> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    list.retain(|t| t.get("id").and_then(|v| v.as_str()) != Some(id.as_str()));
    let body = serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("Failed to delete template: {e}"))?;
    Ok(json!({ "status": "ok", "templates": list }))
}

#[tauri::command]
pub fn get_app_settings(state: State<'_, AppState>) -> Value {
    let path = state.storage.data_dir.join("app_settings.json");
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or_else(|| json!({}))
}

#[tauri::command]
pub fn save_app_settings(state: State<'_, AppState>, settings: Value) -> Result<Value, String> {
    let path = state.storage.data_dir.join("app_settings.json");
    let body = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("Failed to save app settings: {e}"))?;
    Ok(json!({ "status": "ok" }))
}

fn format_startup_command(exe_path: &str, start_minimized: bool) -> String {
    if start_minimized {
        format!("\"{exe_path}\" --minimized")
    } else {
        format!("\"{exe_path}\"")
    }
}

fn parse_startup_minimized(cmd: &str) -> bool {
    cmd.split_whitespace().any(|tok| tok == "--minimized")
}

#[tauri::command]
pub fn get_launch_at_startup() -> Result<Value, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::core::w;
        use windows::Win32::System::Registry::{
            RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
            REG_VALUE_TYPE,
        };
        let mut hkey = HKEY::default();
        let opened = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
                0,
                KEY_READ,
                &mut hkey,
            )
        };
        if opened.is_err() {
            return Ok(json!({ "enabled": false, "startMinimized": true }));
        }
        let mut buf_size: u32 = 0;
        let mut val_type = REG_VALUE_TYPE::default();
        let probe = unsafe {
            RegQueryValueExW(
                hkey,
                w!("BetterBudget"),
                None,
                Some(&mut val_type),
                None,
                Some(&mut buf_size),
            )
        };
        if probe.is_err() || buf_size == 0 {
            unsafe {
                let _ = RegCloseKey(hkey);
            }
            return Ok(json!({ "enabled": false, "startMinimized": true }));
        }
        let mut raw = vec![0u8; buf_size as usize];
        let read = unsafe {
            RegQueryValueExW(
                hkey,
                w!("BetterBudget"),
                None,
                Some(&mut val_type),
                Some(raw.as_mut_ptr()),
                Some(&mut buf_size),
            )
        };
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        if read.is_err() {
            return Ok(json!({ "enabled": false, "startMinimized": true }));
        }
        let wide: Vec<u16> = raw
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|&ch| ch != 0)
            .collect();
        let cmd = String::from_utf16_lossy(&wide);
        let start_minimized = parse_startup_minimized(&cmd);
        return Ok(json!({ "enabled": !cmd.trim().is_empty(), "startMinimized": start_minimized }));
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(json!({ "enabled": false, "startMinimized": true }))
    }
}

#[tauri::command]
pub fn set_launch_at_startup(enabled: bool, start_minimized: bool) -> Result<Value, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::core::w;
        use windows::Win32::System::Registry::{
            RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
            KEY_WRITE, REG_SZ,
        };
        let mut hkey = HKEY::default();
        let opened = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
                0,
                KEY_WRITE,
                &mut hkey,
            )
        };
        if let Err(e) = opened.ok() {
            return Err(format!("Could not open Windows Startup registry key: {e}"));
        }
        let result = if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Could not resolve executable path: {e}"))?;
            let exe_str = exe.to_string_lossy().to_string();
            let cmd = format_startup_command(&exe_str, start_minimized);
            let wide: Vec<u16> = cmd.encode_utf16().chain(std::iter::once(0)).collect();
            let bytes: &[u8] =
                unsafe { std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2) };
            unsafe { RegSetValueExW(hkey, w!("BetterBudget"), 0, REG_SZ, Some(bytes)) }
                .ok()
                .map_err(|e| format!("Failed to write startup entry: {e}"))
        } else {
            let _ = unsafe { RegDeleteValueW(hkey, w!("BetterBudget")) };
            Ok(())
        };
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        result?;
        return Ok(json!({ "status": "ok", "enabled": enabled, "startMinimized": start_minimized }));
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (enabled, start_minimized);
        Err("Windows startup registration is only supported on Windows.".to_string())
    }
}

#[cfg(test)]
mod startup_tests {
    use super::*;

    #[test]
    fn test_startup_command_formatting_and_parsing() {
        let min_cmd = format_startup_command("C:\\Apps\\BetterBudget.exe", true);
        assert_eq!(min_cmd, "\"C:\\Apps\\BetterBudget.exe\" --minimized");
        assert!(parse_startup_minimized(&min_cmd));

        let normal_cmd = format_startup_command("C:\\Apps\\BetterBudget.exe", false);
        assert_eq!(normal_cmd, "\"C:\\Apps\\BetterBudget.exe\"");
        assert!(!parse_startup_minimized(&normal_cmd));
    }
}

#[tauri::command]
pub fn create_local_snapshot_now(state: State<'_, AppState>) -> Result<Value, String> {
    let profile = state.storage.get_active_profile();
    state.storage.force_record_snapshot(&profile)?;
    Ok(json!({ "status": "ok" }))
}

#[tauri::command]
pub fn open_data_folder(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let dir = &state.storage.data_dir;
    #[cfg(target_os = "windows")]
    let hwnd_raw = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_raw: isize = { let _ = &window; 0 };
    open_folder_on_same_monitor(hwnd_raw, dir)?;
    Ok(json!({ "status": "ok" }))
}

fn dir_size_and_count(dir: &std::path::Path) -> (u64, u64) {
    let mut bytes = 0u64;
    let mut count = 0u64;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                let (b, c) = dir_size_and_count(&p);
                bytes += b;
                count += c;
            } else if let Ok(meta) = entry.metadata() {
                bytes += meta.len();
                count += 1;
            }
        }
    }
    (bytes, count)
}

#[tauri::command]
pub fn get_storage_diagnostics(state: State<'_, AppState>) -> Value {
    let root = &state.storage.data_dir;
    let mut json_bytes = 0u64;
    let mut json_count = 0u64;
    let mut photo_bytes = 0u64;
    let mut photo_count = 0u64;
    let mut thumb_bytes = 0u64;
    let mut thumb_count = 0u64;
    let mut snapshot_bytes = 0u64;
    let mut snapshot_count = 0u64;

    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten() {
            let p = entry.path();
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if p.is_file() {
                if let Ok(meta) = entry.metadata() {
                    json_bytes += meta.len();
                    json_count += 1;
                }
            } else if p.is_dir() && name == "snapshots" {
                let (b, c) = dir_size_and_count(&p);
                snapshot_bytes += b;
                snapshot_count += c;
            } else if p.is_dir() && name.starts_with("asset_images_") {
                if let Ok(sub) = std::fs::read_dir(&p) {
                    for f in sub.flatten() {
                        let fp = f.path();
                        if fp.is_dir()
                            && fp.file_name().and_then(|n| n.to_str()) == Some(".thumbs")
                        {
                            let (b, c) = dir_size_and_count(&fp);
                            thumb_bytes += b;
                            thumb_count += c;
                        } else if fp.is_file() {
                            if let Ok(meta) = f.metadata() {
                                photo_bytes += meta.len();
                                photo_count += 1;
                            }
                        }
                    }
                }
            }
        }
    }

    json!({
        "dataDir": root.to_string_lossy(),
        "jsonBytes": json_bytes,
        "jsonCount": json_count,
        "photoBytes": photo_bytes,
        "photoCount": photo_count,
        "thumbBytes": thumb_bytes,
        "thumbCount": thumb_count,
        "snapshotBytes": snapshot_bytes,
        "snapshotCount": snapshot_count,
        "totalBytes": json_bytes + photo_bytes + thumb_bytes + snapshot_bytes
    })
}

#[tauri::command]
pub fn clear_thumbnail_cache(state: State<'_, AppState>) -> Result<Value, String> {
    let root = &state.storage.data_dir;
    let mut freed_bytes = 0u64;
    let mut removed_files = 0u64;
    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten() {
            let p = entry.path();
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if p.is_dir() && name.starts_with("asset_images_") {
                let thumb_dir = p.join(".thumbs");
                if thumb_dir.exists() {
                    let (b, c) = dir_size_and_count(&thumb_dir);
                    if std::fs::remove_dir_all(&thumb_dir).is_ok() {
                        freed_bytes += b;
                        removed_files += c;
                    }
                }
            }
        }
    }
    Ok(json!({ "status": "ok", "freedBytes": freed_bytes, "removedFiles": removed_files }))
}

#[tauri::command]
pub fn rebuild_thumbnail_cache(state: State<'_, AppState>) -> Result<Value, String> {
    let root = state.storage.data_dir.clone();
    let mut missing: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            let p = entry.path();
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if p.is_dir() && name.starts_with("asset_images_") {
                let thumb_dir = p.join(".thumbs");
                if let Ok(files) = std::fs::read_dir(&p) {
                    for f in files.flatten() {
                        let fp = f.path();
                        if fp.is_file() {
                            if let Some(fname) = fp.file_name().and_then(|n| n.to_str()) {
                                if !thumb_dir.join(format!("{fname}.jpg")).exists() {
                                    missing.push(fp);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    let queued = missing.len();
    std::thread::spawn(move || {
        for fp in missing {
            let _ = crate::get_or_create_thumbnail(&fp);
        }
    });
    Ok(json!({ "status": "ok", "queued": queued }))
}

#[tauri::command]
pub fn list_local_snapshots(state: State<'_, AppState>) -> Value {
    let profile = state.storage.get_active_profile();
    let snaps = state.storage.list_snapshots(&profile);
    json!({ "status": "success", "profile": profile, "snapshots": snaps })
}

#[tauri::command]
pub fn restore_local_snapshot(state: State<'_, AppState>, filename: String) -> Result<Value, String> {
    let profile = state.storage.get_active_profile();
    state
        .storage
        .restore_snapshot(&profile, &filename)
        .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "success" }))
}

#[tauri::command]
pub async fn export_insurance_report(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let storage = state.storage.clone();
    let profile = storage.get_active_profile();
    let default_name = format!("betterbudget_insurance_report_{profile}.html");
    let Some(handle) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_file_name(&default_name)
        .add_filter("Printable HTML Report", &["html"])
        .save_file()
        .await
    else {
        return Ok(json!({ "status": "cancelled" }));
    };
    let save_path = handle.path().to_path_buf();

    tauri::async_runtime::spawn_blocking(move || {
        let emit_prog = |active_flag: bool, cur: usize, tot: usize, msg: &str, err: bool| {
            let _ = app.emit(
                "sync-progress",
                json!({
                    "is_active": active_flag,
                    "title": "Insurance Report",
                    "current": cur,
                    "total": tot.max(1),
                    "message": msg,
                    "error": err,
                    "cancellable": false,
                    "lock_ui": false
                }),
            );
        };
        let config = storage.load_config(&profile).map_err(|e| e.to_string())?;
        let html = storage.build_insurance_report_html(&profile, &config, |cur, tot, msg| {
            emit_prog(true, cur, tot, msg, false);
        });
        if let Err(e) = std::fs::write(&save_path, html) {
            emit_prog(false, 1, 1, &format!("Export failed: {e}"), true);
            return Err(e.to_string());
        }
        emit_prog(false, 1, 1, "Insurance Report saved & opened!", false);
        let _ = open::that(&save_path);
        Ok(json!({
            "status": "success",
            "path": save_path.to_string_lossy().to_string()
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}


// --- TAX DOCUMENTS VAULT (LOCAL DIRECTORY + PER-YEAR FILE PLACEMENT) ---

fn read_tax_docs_dir_from_settings(data_dir: &std::path::Path) -> String {
    let path = data_dir.join("app_settings.json");
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.get("taxDocsDir").and_then(|d| d.as_str()).map(|s| s.to_string()))
        .unwrap_or_default()
}

fn write_tax_docs_dir_to_settings(data_dir: &std::path::Path, dir: &str) -> Result<(), String> {
    let path = data_dir.join("app_settings.json");
    let mut obj = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    obj.insert("taxDocsDir".to_string(), Value::String(dir.to_string()));
    let body = serde_json::to_string_pretty(&Value::Object(obj)).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("Failed to save tax docs directory: {e}"))
}

fn sanitize_tax_filename(raw: &str) -> String {
    let base = std::path::Path::new(raw)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("document.pdf");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ' | '(' | ')') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "document.pdf".to_string()
    } else {
        trimmed.to_string()
    }
}

fn sanitize_tax_year(raw: &str) -> Option<String> {
    let t = raw.trim();
    if t.len() == 4 && t.chars().all(|c| c.is_ascii_digit()) {
        Some(t.to_string())
    } else {
        None
    }
}

fn unique_dest_path(dir: &std::path::Path, filename: &str) -> std::path::PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let p = std::path::Path::new(filename);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("document");
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
    for i in 1..10_000 {
        let next_name = if ext.is_empty() {
            format!("{stem}_{i}")
        } else {
            format!("{stem}_{i}.{ext}")
        };
        let next = dir.join(next_name);
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}_{}", chrono::Utc::now().timestamp()))
}

fn validate_inside_tax_dir(base_dir: &str, target: &str) -> Result<std::path::PathBuf, String> {
    if base_dir.trim().is_empty() {
        return Err("Tax documents directory is not configured.".to_string());
    }
    let canon_base = std::fs::canonicalize(base_dir)
        .map_err(|e| format!("Invalid tax documents directory: {e}"))?;
    let canon_target =
        std::fs::canonicalize(target).map_err(|e| format!("Document not found: {e}"))?;
    if !canon_target.starts_with(&canon_base) {
        return Err("Access denied: file is outside the configured Tax Documents directory.".to_string());
    }
    Ok(canon_target)
}

fn scan_tax_docs_dir(base_dir: &str, year_filter: Option<&str>) -> Value {
    if base_dir.trim().is_empty() {
        return json!({ "dir": "", "exists": false, "files": [], "years": [] });
    }
    let root = std::path::PathBuf::from(base_dir);
    if !root.exists() || !root.is_dir() {
        return json!({ "dir": base_dir, "exists": false, "files": [], "years": [] });
    }

    let filter_yr = year_filter.and_then(sanitize_tax_year);
    let mut years_set: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    let mut files: Vec<Value> = Vec::new();

    let push_file = |fp: &std::path::Path, yr_label: &str, out: &mut Vec<Value>| {
        if !fp.is_file() {
            return;
        }
        let name = match fp.file_name().and_then(|n| n.to_str()) {
            Some(n) if !n.starts_with('.') => n.to_string(),
            _ => return,
        };
        let meta = std::fs::metadata(fp).ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified_ms = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let ext = fp
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_uppercase();
        out.push(json!({
            "name": name,
            "fullPath": fp.to_string_lossy().to_string(),
            "year": yr_label,
            "sizeBytes": size,
            "modifiedMs": modified_ms,
            "ext": ext
        }));
    };

    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                if let Some(dname) = p.file_name().and_then(|n| n.to_str()) {
                    if let Some(yr) = sanitize_tax_year(dname) {
                        years_set.insert(yr.clone());
                        if filter_yr.is_none() || filter_yr.as_deref() == Some(yr.as_str()) {
                            if let Ok(sub_entries) = std::fs::read_dir(&p) {
                                for sub in sub_entries.flatten() {
                                    push_file(&sub.path(), &yr, &mut files);
                                }
                            }
                        }
                    }
                }
            } else if p.is_file() && filter_yr.is_none() {
                push_file(&p, "Root", &mut files);
            }
        }
    }

    files.sort_by(|a, b| {
        let ma = a.get("modifiedMs").and_then(|v| v.as_u64()).unwrap_or(0);
        let mb = b.get("modifiedMs").and_then(|v| v.as_u64()).unwrap_or(0);
        mb.cmp(&ma)
    });

    let years: Vec<String> = years_set.into_iter().rev().collect();
    json!({
        "dir": base_dir,
        "exists": true,
        "files": files,
        "years": years
    })
}

fn detect_cloud_sync_warning(dir: &str) -> Option<String> {
    let lower = dir.to_lowercase();
    for (needle, label) in [
        ("onedrive", "OneDrive"),
        ("dropbox", "Dropbox"),
        ("google drive", "Google Drive"),
        ("googledrive", "Google Drive"),
        ("iclouddrive", "iCloud Drive"),
        ("\\users\\public", "Windows Public folder"),
    ] {
        if lower.contains(needle) {
            return Some(format!(
                "This folder appears to be inside {label}. For maximum privacy, consider a local-only folder or BitLocker-encrypted drive."
            ));
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn prompt_windows_hello_or_password(hwnd_raw: isize, reason: &str) -> Result<bool, String> {
    use windows::core::{factory, HSTRING};
    use windows::Foundation::IAsyncOperation;
    use windows::Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::IUserConsentVerifierInterop;

    let msg = HSTRING::from(reason);
    let op: IAsyncOperation<UserConsentVerificationResult> = if hwnd_raw != 0 {
        let interop: IUserConsentVerifierInterop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()
            .map_err(|e| format!("Windows Security interop unavailable: {e}"))?;
        unsafe {
            interop
                .RequestVerificationForWindowAsync(HWND(hwnd_raw as *mut std::ffi::c_void), &msg)
                .map_err(|e| format!("Windows Security prompt unavailable: {e}"))?
        }
    } else {
        UserConsentVerifier::RequestVerificationAsync(&msg)
            .map_err(|e| format!("Windows Security prompt unavailable: {e}"))?
    };

    let res = op
        .get()
        .map_err(|e| format!("Windows Security verification failed: {e}"))?;

    match res {
        UserConsentVerificationResult::Verified => Ok(true),
        UserConsentVerificationResult::Canceled
        | UserConsentVerificationResult::RetriesExhausted
        | UserConsentVerificationResult::DeviceBusy
        | UserConsentVerificationResult::DisabledByPolicy => Ok(false),
        UserConsentVerificationResult::DeviceNotPresent
        | UserConsentVerificationResult::NotConfiguredForUser => {
            Err("Windows Hello / PIN is not configured on this Windows account. Set up a Windows PIN in Windows Settings -> Accounts -> Sign-in options, or turn off Windows verification for the vault.".to_string())
        }
        _ => Ok(false),
    }
}

#[cfg(not(target_os = "windows"))]
fn prompt_windows_hello_or_password(_hwnd_raw: isize, _reason: &str) -> Result<bool, String> {
    Ok(true)
}

#[tauri::command]
pub fn tax_docs_get_info(state: State<'_, AppState>, year: Option<String>) -> Value {
    let dir = read_tax_docs_dir_from_settings(&state.storage.data_dir);
    let cloud_warning = detect_cloud_sync_warning(&dir);
    let mut info = scan_tax_docs_dir(&dir, year.as_deref());
    if let Some(obj) = info.as_object_mut() {
        obj.insert(
            "cloudWarning".to_string(),
            cloud_warning.map(Value::String).unwrap_or(Value::Null),
        );
    }
    info
}

#[tauri::command]
pub async fn tax_docs_choose_folder(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    year: Option<String>,
) -> Result<Value, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_parent(&window)
            .set_title("Choose Tax Documents Directory")
            .pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Some(dir) = picked {
        let dir_str = dir.to_string_lossy().to_string();
        write_tax_docs_dir_to_settings(&state.storage.data_dir, &dir_str)?;
        return Ok(scan_tax_docs_dir(&dir_str, year.as_deref()));
    }
    let existing = read_tax_docs_dir_from_settings(&state.storage.data_dir);
    Ok(scan_tax_docs_dir(&existing, year.as_deref()))
}

#[tauri::command]
pub fn tax_docs_open_folder(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    year: Option<String>,
) -> Result<(), String> {
    let base = read_tax_docs_dir_from_settings(&state.storage.data_dir);
    if base.trim().is_empty() {
        return Err("No Tax Documents directory configured yet.".to_string());
    }
    let mut target = std::path::PathBuf::from(&base);
    if let Some(yr) = year.as_deref().and_then(sanitize_tax_year) {
        target = target.join(yr);
    }
    std::fs::create_dir_all(&target).map_err(|e| format!("Failed to create folder: {e}"))?;
    #[cfg(target_os = "windows")]
    let hwnd_raw = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_raw: isize = { let _ = &window; 0 };
    open_folder_on_same_monitor(hwnd_raw, &target)
}

#[tauri::command]
pub async fn tax_docs_add_files(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    year: String,
) -> Result<Value, String> {
    let base = read_tax_docs_dir_from_settings(&state.storage.data_dir);
    if base.trim().is_empty() {
        return Err("Choose a Tax Documents directory first.".to_string());
    }
    let clean_yr = sanitize_tax_year(&year);
    let picked = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_parent(&window)
            .set_title("Select Tax Documents to Place in Vault")
            .add_filter(
                "Tax Documents",
                &["pdf", "png", "jpg", "jpeg", "webp", "csv", "xlsx", "xls", "docx", "doc", "txt"],
            )
            .add_filter("All Files", &["*"])
            .pick_files()
    })
    .await
    .map_err(|e| e.to_string())?;

    let mut added = 0usize;
    if let Some(paths) = picked {
        let mut dest_dir = std::path::PathBuf::from(&base);
        if let Some(ref yr) = clean_yr {
            dest_dir = dest_dir.join(yr);
        }
        std::fs::create_dir_all(&dest_dir)
            .map_err(|e| format!("Failed to create tax year folder: {e}"))?;
        for src in paths {
            let fname = sanitize_tax_filename(
                src.file_name().and_then(|n| n.to_str()).unwrap_or("document.pdf"),
            );
            let dest = unique_dest_path(&dest_dir, &fname);
            std::fs::copy(&src, &dest)
                .map_err(|e| format!("Failed to copy {}: {e}", fname))?;
            added += 1;
        }
    }

    let info = scan_tax_docs_dir(&base, clean_yr.as_deref());
    Ok(json!({ "added": added, "info": info }))
}

#[tauri::command]
pub fn tax_docs_upload_bytes(
    state: State<'_, AppState>,
    year: String,
    filename: String,
    bytes: Vec<u8>,
) -> Result<Value, String> {
    let base = read_tax_docs_dir_from_settings(&state.storage.data_dir);
    if base.trim().is_empty() {
        return Err("Choose a Tax Documents directory first.".to_string());
    }
    if bytes.len() > 50 * 1024 * 1024 {
        return Err("File exceeds 50 MB limit.".to_string());
    }
    let clean_yr = sanitize_tax_year(&year);
    let mut dest_dir = std::path::PathBuf::from(&base);
    if let Some(ref yr) = clean_yr {
        dest_dir = dest_dir.join(yr);
    }
    std::fs::create_dir_all(&dest_dir)
        .map_err(|e| format!("Failed to create tax year folder: {e}"))?;
    let fname = sanitize_tax_filename(&filename);
    let dest = unique_dest_path(&dest_dir, &fname);
    std::fs::write(&dest, &bytes).map_err(|e| format!("Failed to write file: {e}"))?;
    let info = scan_tax_docs_dir(&base, clean_yr.as_deref());
    Ok(json!({ "savedAs": dest.file_name().and_then(|n| n.to_str()).unwrap_or(&fname), "info": info }))
}

#[tauri::command]
pub fn tax_docs_open_file(state: State<'_, AppState>, full_path: String) -> Result<(), String> {
    let base = read_tax_docs_dir_from_settings(&state.storage.data_dir);
    let valid = validate_inside_tax_dir(&base, &full_path)?;
    open::that(&valid).map_err(|e| format!("Failed to open document: {e}"))
}

#[tauri::command]
pub fn tax_docs_delete_file(
    state: State<'_, AppState>,
    full_path: String,
    year: Option<String>,
) -> Result<Value, String> {
    let base = read_tax_docs_dir_from_settings(&state.storage.data_dir);
    let valid = validate_inside_tax_dir(&base, &full_path)?;
    std::fs::remove_file(&valid).map_err(|e| format!("Failed to delete document: {e}"))?;
    Ok(scan_tax_docs_dir(&base, year.as_deref()))
}
