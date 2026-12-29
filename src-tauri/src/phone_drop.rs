//! Local LAN Photo Drop receiver (PairDrop-style, zero cloud).
//! Uses a non-blocking `std::net::TcpListener` so closing the Photo Drop modal
//! drops the listener and closes the OS socket immediately.

use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use directories::UserDirs;
use image::{ImageBuffer, Luma};
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader, Cursor, Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceivedPhoto {
    pub filename: String,
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PhoneDropInfo {
    pub running: bool,
    pub url: String,
    pub qr_code: String,
    pub save_dir: String,
    pub received: Vec<ReceivedPhoto>,
}

pub struct PhoneDropState {
    pub running: Arc<AtomicBool>,
    pub save_dir: Arc<Mutex<PathBuf>>,
    pub settings_file: PathBuf,
    pub current_url: Arc<Mutex<String>>,
    pub current_qr: Arc<Mutex<String>>,
    pub received: Arc<Mutex<Vec<ReceivedPhoto>>>,
}

impl PhoneDropState {
    pub fn new(settings_file: PathBuf) -> Self {
        let saved_dir = fs::read_to_string(&settings_file)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v.get("save_dir").and_then(|d| d.as_str()).map(PathBuf::from))
            .filter(|p| !p.as_os_str().is_empty());

        let default_dir = saved_dir.unwrap_or_else(|| {
            UserDirs::new()
                .and_then(|u| {
                    u.picture_dir().map(|p| {
                        let legacy = p.join("PhoneDrop");
                        if legacy.exists() {
                            legacy
                        } else {
                            p.join("PhotoDrop")
                        }
                    })
                })
                .unwrap_or_else(|| PathBuf::from("PhotoDrop"))
        });
        let _ = fs::create_dir_all(&default_dir);

        Self {
            running: Arc::new(AtomicBool::new(false)),
            save_dir: Arc::new(Mutex::new(default_dir)),
            settings_file,
            current_url: Arc::new(Mutex::new(String::new())),
            current_qr: Arc::new(Mutex::new(String::new())),
            received: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub fn set_save_dir(&self, dir: PathBuf) {
        let _ = fs::create_dir_all(&dir);
        if let Ok(mut guard) = self.save_dir.lock() {
            *guard = dir.clone();
        }
        let val = serde_json::json!({ "save_dir": dir.display().to_string() });
        if let Ok(json) = serde_json::to_string_pretty(&val) {
            if let Some(parent) = self.settings_file.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::write(&self.settings_file, json);
        }
    }

    pub fn snapshot(&self) -> PhoneDropInfo {
        let dir = self
            .save_dir
            .lock()
            .map(|p| p.clone())
            .unwrap_or_else(|_| PathBuf::from("PhotoDrop"));
        let files = list_folder_photos(&dir);
        PhoneDropInfo {
            running: self.running.load(Ordering::Relaxed),
            url: self.current_url.lock().map(|s| s.clone()).unwrap_or_default(),
            qr_code: self.current_qr.lock().map(|s| s.clone()).unwrap_or_default(),
            save_dir: dir.display().to_string(),
            received: files,
        }
    }

    pub fn resolve_photo_path(&self, filename: &str) -> Result<PathBuf, String> {
        let base = Path::new(filename)
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("Invalid filename.")?;
        let dir = self
            .save_dir
            .lock()
            .map(|p| p.clone())
            .map_err(|_| "Lock error".to_string())?;
        Ok(dir.join(base))
    }

    pub fn delete_photo(&self, filename: &str) -> Result<(), String> {
        let target = self.resolve_photo_path(filename)?;
        let base = target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(filename);
        if target.exists() && target.is_file() {
            fs::remove_file(&target).map_err(|e| format!("Failed to delete {base}: {e}"))?;
        }
        if let Ok(mut list) = self.received.lock() {
            list.retain(|item| item.filename != base);
        }
        Ok(())
    }
}

fn list_folder_photos(dir: &Path) -> Vec<ReceivedPhoto> {
    let mut entries: Vec<(std::time::SystemTime, ReceivedPhoto)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            if !path.is_file() {
                return None;
            }
            let filename = path.file_name()?.to_str()?.to_string();
            if !is_allowed_image_ext(&filename) {
                return None;
            }
            let meta = e.metadata().ok()?;
            let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
            Some((
                mtime,
                ReceivedPhoto {
                    filename,
                    path: path.display().to_string(),
                    size_bytes: meta.len(),
                },
            ))
        })
        .collect();
    entries.sort_by_key(|a| std::cmp::Reverse(a.0));
    entries.into_iter().map(|(_, item)| item).collect()
}

fn detect_lan_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("1.1.1.1:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if !ip.starts_with("127.") {
                    return ip;
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

fn generate_token() -> String {
    const CHARSET: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
    let mut rng = rand::thread_rng();
    (0..12)
        .map(|_| {
            let idx = rng.gen_range(0..CHARSET.len());
            CHARSET[idx] as char
        })
        .collect()
}

fn generate_qr_data_url(url: &str) -> Result<String, String> {
    let code = qrcode::QrCode::new(url.as_bytes()).map_err(|e| e.to_string())?;
    let img: ImageBuffer<Luma<u8>, Vec<u8>> = code
        .render::<Luma<u8>>()
        .min_dimensions(240, 240)
        .build();
    let mut buf = Cursor::new(Vec::new());
    image::DynamicImage::ImageLuma8(img)
        .write_to(&mut buf, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "data:image/png;base64,{}",
        BASE64_STD.encode(buf.into_inner())
    ))
}

const MAX_IMAGE_BYTES: u64 = 50 * 1024 * 1024; // 50 MB max per image

const ALLOWED_IMAGE_EXTS: &[&str] = &[
    "jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "avif", "bmp", "tif", "tiff",
];

fn is_allowed_image_ext(filename: &str) -> bool {
    Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            ALLOWED_IMAGE_EXTS.contains(&lower.as_str())
        })
        .unwrap_or(false)
}

/// Verifies the binary file header (magic bytes) matches a real image format.
fn is_valid_image_magic(bytes: &[u8]) -> bool {
    if bytes.len() < 12 {
        return false;
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return true;
    }
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        return true;
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return true;
    }
    if bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return true;
    }
    if bytes.starts_with(b"BM") {
        return true;
    }
    if bytes.starts_with(&[0x49, 0x49, 0x2A, 0x00]) || bytes.starts_with(&[0x4D, 0x4D, 0x00, 0x2A])
    {
        return true;
    }
    if &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        if matches!(
            brand,
            b"heic" | b"heix" | b"hevc" | b"hevx" | b"mif1" | b"msf1" | b"avif" | b"avis"
        ) {
            return true;
        }
    }
    false
}

fn sanitize_filename(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("photo.jpg");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        format!("photo_{}.jpg", &uuid::Uuid::new_v4().simple().to_string()[..6])
    } else {
        trimmed.to_string()
    }
}

fn unique_dest_path(dir: &Path, filename: &str) -> (String, PathBuf) {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return (filename.to_string(), candidate);
    }
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("photo");
    let ext = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    for n in 1..10000 {
        let name = if ext.is_empty() {
            format!("{stem}_{n}")
        } else {
            format!("{stem}_{n}.{ext}")
        };
        let p = dir.join(&name);
        if !p.exists() {
            return (name, p);
        }
    }
    let fallback = format!(
        "{stem}_{}.{ext}",
        &uuid::Uuid::new_v4().simple().to_string()[..6]
    );
    (fallback.clone(), dir.join(fallback))
}

const MOBILE_UPLOAD_HTML: &str = r#"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>BetterBudget Photo Drop</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
    background: #0C0C0B; color: #F6F2EA;
    min-height: 100dvh; display: flex; flex-direction: column;
    align-items: center; padding: 28px 18px;
  }
  .card {
    width: 100%; max-width: 420px; background: #191815;
    border: 1px solid rgba(235, 226, 208, 0.12); border-radius: 10px;
    padding: 24px 20px; box-shadow: 0 20px 50px rgba(0,0,0,0.5);
  }
  .brand { font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; color: #D8B574; margin-bottom: 6px; }
  h1 { font-size: 24px; font-weight: 600; margin-bottom: 6px; }
  .sub { font-size: 13px; color: #A49D90; margin-bottom: 22px; line-height: 1.4; }
  .pick-btn {
    display: flex; align-items: center; justify-content: center; gap: 10px;
    width: 100%; padding: 16px; border-radius: 8px;
    background: #C49C58; color: #0C0C0B; font-weight: 700; font-size: 16px;
    border: none; cursor: pointer; text-align: center;
  }
  .pick-btn:active { opacity: 0.85; transform: scale(0.99); }
  input[type="file"] { display: none; }
  .list { margin-top: 20px; display: flex; flex-direction: column; gap: 10px; }
  .row {
    background: #121210; border: 1px solid rgba(235, 226, 208, 0.08);
    border-radius: 6px; padding: 10px 12px; font-size: 13px;
  }
  .row-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .fname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 72%; }
  .status { font-size: 11px; font-weight: 600; color: #D8B574; }
  .status.ok { color: #6BBF9B; }
  .status.err { color: #DF7A66; }
  .bar-bg { width: 100%; height: 4px; background: #2E2C27; border-radius: 2px; margin-top: 8px; overflow: hidden; }
  .bar { height: 100%; width: 0%; background: #D8B574; transition: width 0.15s ease; }
  .bar.ok { background: #6BBF9B; }
</style>
</head>
<body>
  <div class="card">
    <div class="brand">BetterBudget · Photo Drop</div>
    <h1>Send Photos to PC</h1>
    <p class="sub">Photos transfer directly over your local network straight to your PC — no cloud, full quality.</p>
    <label class="pick-btn" for="picker">Choose Photos or Take Photo</label>
    <input id="picker" type="file" accept="image/*" multiple />
    <div id="list" class="list"></div>
  </div>
<script>
  const token = new URLSearchParams(window.location.search).get('t') || '';
  const picker = document.getElementById('picker');
  const list = document.getElementById('list');

  picker.addEventListener('change', async () => {
    const files = Array.from(picker.files || []);
    for (const file of files) {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `<div class="row-top"><span class="fname">${file.name}</span><span class="status">Sending...</span></div><div class="bar-bg"><div class="bar"></div></div>`;
      list.prepend(row);
      const st = row.querySelector('.status');
      const bar = row.querySelector('.bar');

      try {
        await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', `/upload?t=${encodeURIComponent(token)}&name=${encodeURIComponent(file.name)}`);
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) bar.style.width = Math.round((e.loaded / e.total) * 100) + '%';
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              bar.style.width = '100%';
              bar.classList.add('ok');
              st.textContent = 'Saved on PC';
              st.classList.add('ok');
              resolve();
            } else {
              reject(new Error(xhr.responseText || 'Upload failed'));
            }
          };
          xhr.onerror = () => reject(new Error('Network error'));
          xhr.send(file);
        });
      } catch (e) {
        st.textContent = e.message || 'Failed';
        st.classList.add('err');
      }
    }
    picker.value = '';
  });
</script>
</body>
</html>"#;

fn write_http_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_client(
    mut stream: TcpStream,
    token: &str,
    save_dir: &Arc<Mutex<PathBuf>>,
    received: &Arc<Mutex<Vec<ReceivedPhoto>>>,
    app: &AppHandle,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));

    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut req_line = String::new();
    if reader.read_line(&mut req_line).unwrap_or(0) == 0 {
        return;
    }
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");

    let mut content_length: u64 = 0;
    let mut expect_continue = false;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let vl = v.trim();
            if kl == "content-length" {
                content_length = vl.parse::<u64>().unwrap_or(0);
            } else if kl == "expect" && vl.eq_ignore_ascii_case("100-continue") {
                expect_continue = true;
            }
        }
    }

    let parsed = url::Url::parse(&format!("http://localhost{raw_target}")).ok();
    let path = parsed.as_ref().map(|u| u.path()).unwrap_or("/");
    let provided_token = parsed
        .as_ref()
        .and_then(|u| {
            u.query_pairs()
                .find(|(k, _)| k == "t")
                .map(|(_, v)| v.into_owned())
        })
        .unwrap_or_default();

    if provided_token != token {
        write_http_response(
            &mut stream,
            "403 Forbidden",
            "text/plain; charset=utf-8",
            b"Forbidden: scan the current QR code.",
        );
        return;
    }

    if path == "/" && method.eq_ignore_ascii_case("GET") {
        write_http_response(
            &mut stream,
            "200 OK",
            "text/html; charset=utf-8",
            MOBILE_UPLOAD_HTML.as_bytes(),
        );
        return;
    }

    if path == "/upload" && method.eq_ignore_ascii_case("POST") {
        let raw_name = parsed
            .as_ref()
            .and_then(|u| {
                u.query_pairs()
                    .find(|(k, _)| k == "name")
                    .map(|(_, v)| v.into_owned())
            })
            .unwrap_or_else(|| "photo.jpg".to_string());

        let clean_name = sanitize_filename(&raw_name);
        if !is_allowed_image_ext(&clean_name) {
            write_http_response(
                &mut stream,
                "415 Unsupported Media Type",
                "text/plain; charset=utf-8",
                b"Unsupported file type: only image files are accepted.",
            );
            return;
        }

        if content_length > MAX_IMAGE_BYTES {
            write_http_response(
                &mut stream,
                "413 Payload Too Large",
                "text/plain; charset=utf-8",
                b"Image exceeds 50 MB limit.",
            );
            return;
        }

        if expect_continue {
            let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
            let _ = stream.flush();
        }

        let to_read = if content_length > 0 {
            content_length
        } else {
            MAX_IMAGE_BYTES + 1
        };
        let mut bytes = Vec::with_capacity(to_read.min(4 * 1024 * 1024) as usize);
        if let Err(e) = reader.take(to_read).read_to_end(&mut bytes) {
            write_http_response(
                &mut stream,
                "500 Internal Server Error",
                "text/plain; charset=utf-8",
                format!("Read error: {e}").as_bytes(),
            );
            return;
        }

        if (bytes.len() as u64) > MAX_IMAGE_BYTES {
            write_http_response(
                &mut stream,
                "413 Payload Too Large",
                "text/plain; charset=utf-8",
                b"Image exceeds 50 MB limit.",
            );
            return;
        }

        if !is_valid_image_magic(&bytes) {
            write_http_response(
                &mut stream,
                "415 Unsupported Media Type",
                "text/plain; charset=utf-8",
                b"Rejected: file contents are not a valid image.",
            );
            return;
        }

        let dir = save_dir
            .lock()
            .map(|p| p.clone())
            .unwrap_or_else(|_| PathBuf::from("PhotoDrop"));
        let _ = fs::create_dir_all(&dir);
        let (final_name, dest_path) = unique_dest_path(&dir, &clean_name);

        match fs::write(&dest_path, &bytes) {
            Ok(()) => {
                let item = ReceivedPhoto {
                    filename: final_name,
                    path: dest_path.display().to_string(),
                    size_bytes: bytes.len() as u64,
                };
                if let Ok(mut list) = received.lock() {
                    list.insert(0, item.clone());
                }
                let _ = app.emit("phone-drop-received", &item);
                write_http_response(&mut stream, "200 OK", "text/plain; charset=utf-8", b"ok");
            }
            Err(e) => {
                write_http_response(
                    &mut stream,
                    "500 Internal Server Error",
                    "text/plain; charset=utf-8",
                    format!("Save error: {e}").as_bytes(),
                );
            }
        }
        return;
    }

    write_http_response(
        &mut stream,
        "404 Not Found",
        "text/plain; charset=utf-8",
        b"Not found",
    );
}

pub fn start_server(app: AppHandle, state: &PhoneDropState) -> Result<PhoneDropInfo, String> {
    if state.running.load(Ordering::Relaxed) {
        return Ok(state.snapshot());
    }

    let listener = TcpListener::bind("0.0.0.0:0")
        .map_err(|e| format!("Failed to start local LAN receiver: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to configure socket: {e}"))?;
    let port = listener
        .local_addr()
        .map(|a| a.port())
        .map_err(|e| format!("Could not determine listening port: {e}"))?;

    let ip = detect_lan_ip();
    let token = generate_token();
    let url = format!("http://{ip}:{port}/?t={token}");
    let qr = generate_qr_data_url(&url)?;

    if let Ok(mut u) = state.current_url.lock() {
        *u = url;
    }
    if let Ok(mut q) = state.current_qr.lock() {
        *q = qr;
    }
    state.running.store(true, Ordering::Relaxed);

    let running = state.running.clone();
    let save_dir = state.save_dir.clone();
    let received = state.received.clone();

    std::thread::spawn(move || {
        while running.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let tok = token.clone();
                    let sd = save_dir.clone();
                    let rec = received.clone();
                    let app_h = app.clone();
                    std::thread::spawn(move || {
                        handle_client(stream, &tok, &sd, &rec, &app_h);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(60));
                }
                Err(_) => break,
            }
        }
        // `listener` drops immediately here, closing the OS port cleanly!
        running.store(false, Ordering::Relaxed);
    });

    Ok(state.snapshot())
}

pub fn stop_server(state: &PhoneDropState) {
    state.running.store(false, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_image_extension_allowlist() {
        assert!(is_allowed_image_ext("IMG_1234.HEIC"));
        assert!(is_allowed_image_ext("photo.jpg"));
        assert!(is_allowed_image_ext("receipt.webp"));
        assert!(!is_allowed_image_ext("malware.exe"));
        assert!(!is_allowed_image_ext("script.ps1"));
        assert!(!is_allowed_image_ext("archive.zip"));
        assert!(!is_allowed_image_ext("movie.mov"));
    }

    #[test]
    fn test_image_magic_bytes() {
        assert!(is_valid_image_magic(&[
            0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0
        ]));
        assert!(is_valid_image_magic(&[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0
        ]));
        assert!(is_valid_image_magic(b"RIFF\x00\x00\x00\x00WEBP"));
        assert!(is_valid_image_magic(b"\x00\x00\x00\x18ftypheic\x00\x00"));
        assert!(!is_valid_image_magic(
            b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00"
        ));
        assert!(!is_valid_image_magic(b"#!/bin/bash\necho hi"));
    }
}
