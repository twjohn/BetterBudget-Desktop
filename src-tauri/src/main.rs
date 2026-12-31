#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod cloud;
mod commands;
mod encrypted_backup;
mod error;
mod finance;
mod models;
mod pdf_import;
mod phone_drop;
mod secrets;
mod storage;
mod tax_tables;
mod updater;

use commands::AppState;
use image::imageops::FilterType;
use phone_drop::PhoneDropState;
use std::fs;
use std::io::Cursor;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};

static SHOULD_QUIT: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
struct SingleInstanceGuard(windows::Win32::Foundation::HANDLE);

#[cfg(target_os = "windows")]
impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

#[cfg(target_os = "windows")]
fn acquire_single_instance_or_focus_existing() -> Option<SingleInstanceGuard> {
    use windows::core::w;
    use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows::Win32::System::Threading::CreateMutexW;
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
    };

    unsafe {
        let handle = CreateMutexW(None, true, w!("Local\\BetterBudgetDesktopSingleInstance")).ok()?;
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let _ = windows::Win32::Foundation::CloseHandle(handle);
            if let Ok(hwnd) = FindWindowW(None, w!("BetterBudget")) {
                if !hwnd.0.is_null() {
                    let _ = ShowWindow(hwnd, SW_SHOW);
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                    let _ = SetForegroundWindow(hwnd);
                }
            }
            return None;
        }
        Some(SingleInstanceGuard(handle))
    }
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn get_or_create_thumbnail(file_path: &Path) -> Option<Vec<u8>> {
    let parent = file_path.parent()?;
    let fname = file_path.file_name()?.to_str()?;
    let thumb_dir = parent.join(".thumbs");
    let thumb_path = thumb_dir.join(format!("{fname}.jpg"));

    if thumb_path.exists() {
        if let Ok(bytes) = fs::read(&thumb_path) {
            if !bytes.is_empty() {
                return Some(bytes);
            }
        }
    }

    let img = image::open(file_path).ok()?;
    let resized = img.resize(380, 380, FilterType::Triangle);
    let mut out = Cursor::new(Vec::new());
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 80);
    enc.encode_image(&resized.to_rgb8()).ok()?;
    let bytes = out.into_inner();
    let _ = fs::create_dir_all(&thumb_dir);
    let _ = fs::write(&thumb_path, &bytes);
    Some(bytes)
}

fn guess_mime(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

fn main() {
    #[cfg(target_os = "windows")]
    let _single_instance_guard = match acquire_single_instance_or_focus_existing() {
        Some(guard) => guard,
        None => return,
    };

    let start_minimized = std::env::args().any(|a| a == "--minimized");
    let app_state = AppState::new();
    let data_dir_for_setup = app_state.storage.data_dir.clone();
    let pd_settings = app_state.storage.data_dir.join("photo_drop_settings.json");
    tauri::Builder::default()
        .manage(app_state)
        .manage(PhoneDropState::new(pd_settings))
        .setup(move |app| {
            // 1. Restore saved window geometry & maximized state
            let win_state_path = data_dir_for_setup.join("window_state.json");
            if let Some(win) = app.get_webview_window("main") {
                if let Ok(raw) = fs::read_to_string(&win_state_path) {
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                        let w = v.get("width").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
                        let h = v.get("height").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
                        let x = v.get("x").and_then(|x| x.as_i64()).map(|n| n as i32);
                        let y = v.get("y").and_then(|x| x.as_i64()).map(|n| n as i32);
                        let max = v.get("maximized").and_then(|x| x.as_bool()).unwrap_or(false);
                        if (960..=7680).contains(&w) && (640..=4320).contains(&h) {
                            let _ = win.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(w, h)));
                        }
                        if let (Some(px), Some(py)) = (x, y) {
                            if (-3200..=7680).contains(&px) && (-1600..=4320).contains(&py) {
                                let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(px, py)));
                            }
                        }
                        if max {
                            let _ = win.maximize();
                        }
                    }
                }
                if !start_minimized {
                    let _ = win.show();
                    let _ = win.set_focus();
                }

                let win_clone = win.clone();
                let save_path = win_state_path.clone();
                win.on_window_event(move |event| {
                    if matches!(
                        event,
                        tauri::WindowEvent::CloseRequested { .. }
                            | tauri::WindowEvent::Resized(_)
                            | tauri::WindowEvent::Moved(_)
                    ) {
                        let maximized = win_clone.is_maximized().unwrap_or(false);
                        let mut payload = fs::read_to_string(&save_path)
                            .ok()
                            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                            .unwrap_or_else(|| serde_json::json!({}));
                        payload["maximized"] = serde_json::json!(maximized);
                        if !maximized {
                            if let Ok(sz) = win_clone.inner_size() {
                                if sz.width >= 960 && sz.height >= 640 {
                                    payload["width"] = serde_json::json!(sz.width);
                                    payload["height"] = serde_json::json!(sz.height);
                                }
                            }
                            if let Ok(pos) = win_clone.outer_position() {
                                if pos.x > -3000 && pos.y > -1500 {
                                    payload["x"] = serde_json::json!(pos.x);
                                    payload["y"] = serde_json::json!(pos.y);
                                }
                            }
                        }
                        if let Ok(s) = serde_json::to_string_pretty(&payload) {
                            let _ = fs::write(&save_path, s);
                        }
                    }

                    // Minimize to system tray on close instead of terminating the app
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        if !SHOULD_QUIT.load(Ordering::SeqCst) {
                            api.prevent_close();
                            let _ = win_clone.hide();
                        }
                    }
                });
            }

            // 1b. System tray icon (left-click restores window; right-click opens Open / Lock / Quit menu)
            let show_item = MenuItem::with_id(app, "tray_show", "Open BetterBudget", true, None::<&str>)?;
            let lock_item = MenuItem::with_id(app, "tray_lock", "Lock App", true, None::<&str>)?;
            let sep_item = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "tray_quit", "Quit BetterBudget", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &lock_item, &sep_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&tray_menu)
                .tooltip("BetterBudget")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "tray_show" => show_main_window(app),
                    "tray_lock" => {
                        let _ = app.emit("bb-tray-lock", ());
                    }
                    "tray_quit" => {
                        SHOULD_QUIT.store(true, Ordering::SeqCst);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } | TrayIconEvent::DoubleClick {
                            button: MouseButton::Left,
                            ..
                        }
                    ) {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder.build(app)?;

            // 2. Gentle background thumbnail pre-warmer so Photo Gallery & Reports are always instant
            let warm_dir = data_dir_for_setup.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                let mut missing = Vec::new();
                if let Ok(entries) = fs::read_dir(&warm_dir) {
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if p.is_dir()
                            && p.file_name()
                                .and_then(|n| n.to_str())
                                .map(|n| n.starts_with("asset_images_"))
                                .unwrap_or(false)
                        {
                            let thumb_dir = p.join(".thumbs");
                            if let Ok(files) = fs::read_dir(&p) {
                                for f in files.flatten() {
                                    let fp = f.path();
                                    if fp.is_file() {
                                        if let Some(fname) = fp.file_name().and_then(|n| n.to_str()) {
                                            if !fname.to_lowercase().ends_with(".pdf")
                                                && !thumb_dir.join(format!("{fname}.jpg")).exists()
                                            {
                                                missing.push(fp);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                for fp in missing {
                    let _ = get_or_create_thumbnail(&fp);
                    std::thread::sleep(std::time::Duration::from_millis(15));
                }
            });

            Ok(())
        })
        .register_uri_scheme_protocol("bbdrop", |ctx, request| {
            let drop_state = ctx.app_handle().state::<PhoneDropState>();
            let raw_name = request.uri().path().trim_start_matches('/');
            let decoded = urlencoding::decode(raw_name)
                .map(|c| c.into_owned())
                .unwrap_or_else(|_| raw_name.to_string());
            let dir = drop_state
                .save_dir
                .lock()
                .map(|p| p.clone())
                .unwrap_or_default();
            let file_path = dir.join(decoded);
            if let Ok(bytes) = fs::read(&file_path) {
                tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type", guess_mime(&file_path))
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Cache-Control", "no-cache")
                    .body(bytes)
                    .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
            } else {
                tauri::http::Response::builder()
                    .status(404)
                    .body(Vec::new())
                    .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
            }
        })
        .register_uri_scheme_protocol("bbimg", |ctx, request| {
            let state = ctx.app_handle().state::<AppState>();
            let active = state.storage.get_active_profile();
            let raw_path = request.uri().path().trim_start_matches('/');
            let want_thumb = request
                .uri()
                .query()
                .map(|q| q.contains("thumb=1"))
                .unwrap_or(false);
            let file_path = state.storage.resolve_image_path(&active, raw_path);
            if want_thumb {
                if let Some(thumb_bytes) = get_or_create_thumbnail(&file_path) {
                    return tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", "image/jpeg")
                        .header("Access-Control-Allow-Origin", "*")
                        .header("Cache-Control", "public, max-age=31536000, immutable")
                        .body(thumb_bytes)
                        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()));
                }
            }
            if let Ok(bytes) = fs::read(&file_path) {
                tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type", guess_mime(&file_path))
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Cache-Control", "public, max-age=3600")
                    .body(bytes)
                    .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
            } else {
                tauri::http::Response::builder()
                    .status(404)
                    .body(Vec::new())
                    .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::auth_status,
            commands::auth_validate,
            commands::auth_unlock_windows_hello,
            commands::auth_setup,
            commands::auth_verify,
            commands::auth_logout,
            commands::auth_change_password,
            commands::auth_sessions,
            commands::auth_2fa_status,
            commands::auth_2fa_setup,
            commands::auth_2fa_enable,
            commands::auth_2fa_disable,
            commands::list_configs,
            commands::switch_config,
            commands::create_config,
            commands::delete_config,
            commands::get_budget_config,
            commands::calculate_budget_cmd,
            commands::estimate_tax_rate_cmd,
            commands::export_file,
            commands::restore_local_zip,
            commands::export_encrypted_backup,
            commands::restore_encrypted_backup,
            commands::open_item_attachment,
            commands::get_backup_health,
            commands::parse_csv_bytes,
            commands::parse_pdf_statement,
            commands::list_pdf_templates,
            commands::save_pdf_template,
            commands::delete_pdf_template,
            commands::get_app_settings,
            commands::save_app_settings,
            commands::get_launch_at_startup,
            commands::set_launch_at_startup,
            commands::create_local_snapshot_now,
            commands::open_data_folder,
            commands::get_storage_diagnostics,
            commands::clear_thumbnail_cache,
            commands::rebuild_thumbnail_cache,
            commands::upload_item_images,
            commands::delete_item_image,
            commands::cleanup_images,
            commands::prune_orphaned_images,
            commands::drive_status,
            commands::drive_upload_credentials,
            commands::drive_connect,
            commands::drive_disconnect,
            commands::drive_sync_status,
            commands::drive_sync_cancel,
            commands::drive_start_sync,
            commands::drive_list_backups,
            commands::drive_restore_backup,
            commands::import_legacy_folder,
            commands::phone_drop_start,
            commands::phone_drop_stop,
            commands::phone_drop_status,
            commands::phone_drop_choose_folder,
            commands::phone_drop_open_folder,
            commands::phone_drop_delete_file,
            commands::phone_drop_attach_to_item,
            commands::get_app_version,
            commands::check_for_updates,
            commands::install_update,
            commands::open_external_url,
            commands::reveal_item_image,
            commands::list_local_snapshots,
            commands::restore_local_snapshot,
            commands::export_insurance_report,
            commands::tax_docs_get_info,
            commands::tax_docs_choose_folder,
            commands::tax_docs_open_folder,
            commands::tax_docs_add_files,
            commands::tax_docs_upload_bytes,
            commands::tax_docs_open_file,
            commands::tax_docs_delete_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running BetterBudget Tauri desktop app");
}
