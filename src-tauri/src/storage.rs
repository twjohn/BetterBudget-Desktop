use crate::error::{AppError, AppResult};
use crate::models::{new_id, BudgetConfig, PhysicalAssetItem};
use directories::ProjectDirs;
use rust_decimal::Decimal;
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;

#[derive(Debug, Clone)]
pub struct StorageManager {
    pub data_dir: PathBuf,
}

impl StorageManager {
    pub fn new_default() -> AppResult<Self> {
        let base = if let Some(proj) = ProjectDirs::from("com", "BetterBudget", "BetterBudget") {
            proj.data_dir().to_path_buf()
        } else {
            PathBuf::from("data")
        };
        Self::new(base)
    }

    pub fn new(data_dir: PathBuf) -> AppResult<Self> {
        fs::create_dir_all(&data_dir)?;
        Ok(Self { data_dir })
    }

    pub fn active_profile_file(&self) -> PathBuf {
        self.data_dir.join("active_profile.json")
    }

    pub fn auth_file(&self) -> PathBuf {
        self.data_dir.join("auth.json")
    }

    pub fn credentials_file(&self) -> PathBuf {
        self.data_dir.join("credentials.json")
    }

    pub fn token_file(&self) -> PathBuf {
        self.data_dir.join("token.json")
    }

    pub fn get_active_profile(&self) -> String {
        if let Ok(content) = fs::read_to_string(self.active_profile_file()) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(p) = v.get("profile").and_then(|x| x.as_str()) {
                    if !p.trim().is_empty() {
                        return p.trim().to_string();
                    }
                }
            }
        }
        "personal".to_string()
    }

    pub fn set_active_profile(&self, profile: &str) -> AppResult<()> {
        let val = serde_json::json!({ "profile": profile });
        let tmp = self.active_profile_file().with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(&val)?)?;
        fs::rename(&tmp, self.active_profile_file())?;
        Ok(())
    }

    pub fn config_path(&self, profile: &str) -> PathBuf {
        // Case-insensitive match for existing profile files (e.g. Personal vs personal)
        if let Ok(entries) = fs::read_dir(&self.data_dir) {
            let target = format!("budget_config_{}.json", profile.to_lowercase());
            for entry in entries.flatten() {
                if let Some(name) = entry.file_name().to_str() {
                    if name.to_lowercase() == target {
                        return entry.path();
                    }
                }
            }
        }
        self.data_dir.join(format!("budget_config_{profile}.json"))
    }

    pub fn images_dir(&self, profile: &str) -> PathBuf {
        let dir = self
            .data_dir
            .join(format!("asset_images_{}", profile.to_lowercase()));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    pub fn list_profiles(&self) -> Vec<String> {
        let mut profiles = Vec::new();
        if let Ok(entries) = fs::read_dir(&self.data_dir) {
            for entry in entries.flatten() {
                if let Some(name) = entry.file_name().to_str() {
                    if name.starts_with("budget_config_")
                        && name.ends_with(".json")
                        && !name.contains(".pre-restore-bak")
                    {
                        let p = &name["budget_config_".len()..name.len() - ".json".len()];
                        if !p.is_empty() && p != "json" {
                            profiles.push(p.to_string());
                        }
                    }
                }
            }
        }
        profiles.sort_by_key(|a| a.to_lowercase());
        profiles.dedup();
        if profiles.is_empty() {
            profiles.push("personal".to_string());
        }
        profiles
    }

    pub fn load_config(&self, profile: &str) -> AppResult<BudgetConfig> {
        let path = self.config_path(profile);
        if !path.exists() {
            return Ok(BudgetConfig::default());
        }
        let raw = fs::read_to_string(&path)?;
        let cfg: BudgetConfig = serde_json::from_str(&raw)?;
        Ok(cfg)
    }

    pub fn snapshots_dir(&self, profile: &str) -> PathBuf {
        let dir = self
            .data_dir
            .join("snapshots")
            .join(profile.to_lowercase());
        let _ = fs::create_dir_all(&dir);
        dir
    }

    /// Atomic write with `.bak` safety backup + rolling 5-snapshot local history.
    pub fn save_config(&self, profile: &str, config: &BudgetConfig) -> AppResult<()> {
        let path = self.config_path(profile);
        if path.exists() {
            let bak = self.data_dir.join(format!("budget_config_{profile}.bak"));
            let _ = fs::copy(&path, bak);
            self.maybe_record_snapshot(profile, &path);
        }
        let json = serde_json::to_string_pretty(config)?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, json)?;
        fs::rename(&tmp, &path)?;
        Ok(())
    }

    fn snapshot_retention_limit(&self) -> usize {
        let p = self.data_dir.join("app_settings.json");
        fs::read_to_string(&p)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v.get("snapshotRetention").and_then(|n| n.as_u64()))
            .map(|n| (n as usize).clamp(3, 50))
            .unwrap_or(5)
    }

    pub fn force_record_snapshot(&self, profile: &str) -> Result<(), String> {
        let current_path = self.config_path(profile);
        if !current_path.exists() {
            return Ok(());
        }
        let dir = self.snapshots_dir(profile);
        let stamp = chrono::Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
        let snap_path = dir.join(format!("snapshot_{stamp}.json"));
        fs::copy(&current_path, &snap_path).map_err(|e| format!("Failed to copy snapshot: {e}"))?;
        let keep = self.snapshot_retention_limit();
        let mut existing: Vec<(std::time::SystemTime, PathBuf)> = fs::read_dir(&dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) == Some("json") {
                    let m = e.metadata().ok()?.modified().ok()?;
                    Some((m, p))
                } else {
                    None
                }
            })
            .collect();
        existing.sort_by_key(|a| std::cmp::Reverse(a.0));
        for (_, old_path) in existing.into_iter().skip(keep) {
            let _ = fs::remove_file(old_path);
        }
        Ok(())
    }

    /// Records a timestamped snapshot at most once every 10 minutes and retains the configured count.
    fn maybe_record_snapshot(&self, profile: &str, current_path: &Path) {
        let dir = self.snapshots_dir(profile);
        let mut existing: Vec<(std::time::SystemTime, PathBuf)> = fs::read_dir(&dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) == Some("json") {
                    let m = e.metadata().ok()?.modified().ok()?;
                    Some((m, p))
                } else {
                    None
                }
            })
            .collect();
        existing.sort_by_key(|a| std::cmp::Reverse(a.0));

        let should_snap = match existing.first() {
            None => true,
            Some((latest_time, _)) => latest_time
                .elapsed()
                .map(|d| d.as_secs() >= 600)
                .unwrap_or(true),
        };

        if should_snap {
            let stamp = chrono::Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
            let snap_path = dir.join(format!("snapshot_{stamp}.json"));
            if fs::copy(current_path, &snap_path).is_ok() {
                existing.insert(0, (std::time::SystemTime::now(), snap_path));
            }
        }
        let keep = self.snapshot_retention_limit();
        for (_, old_path) in existing.into_iter().skip(keep) {
            let _ = fs::remove_file(old_path);
        }
    }

    pub fn list_snapshots(&self, profile: &str) -> Vec<serde_json::Value> {
        let dir = self.snapshots_dir(profile);
        let mut entries: Vec<(std::time::SystemTime, String, u64)> = fs::read_dir(&dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) != Some("json") {
                    return None;
                }
                let name = p.file_name()?.to_str()?.to_string();
                let meta = e.metadata().ok()?;
                let m = meta.modified().ok()?;
                Some((m, name, meta.len()))
            })
            .collect();
        entries.sort_by_key(|a| std::cmp::Reverse(a.0));
        entries
            .into_iter()
            .map(|(m, name, size)| {
                let dt: chrono::DateTime<chrono::Local> = m.into();
                serde_json::json!({
                    "filename": name,
                    "timestamp": dt.format("%Y-%m-%d %I:%M %p").to_string(),
                    "size": size
                })
            })
            .collect()
    }

    pub fn restore_snapshot(&self, profile: &str, filename: &str) -> AppResult<()> {
        if filename.contains('/') || filename.contains('\\') || filename.contains("..") {
            return Err(AppError::Validation("Invalid snapshot filename.".into()));
        }
        let snap_path = self.snapshots_dir(profile).join(filename);
        if !snap_path.exists() {
            return Err(AppError::Validation("Snapshot not found.".into()));
        }
        let raw = fs::read_to_string(&snap_path)?;
        let cfg: BudgetConfig = serde_json::from_str(&raw)?;
        self.save_config(profile, &cfg)?;
        Ok(())
    }

    /// Generates a self-contained, print-ready HTML Insurance Inventory Report with embedded thumbnails.
    pub fn build_insurance_report_html<F>(
        &self,
        profile: &str,
        config: &BudgetConfig,
        mut on_progress: F,
    ) -> String
    where
        F: FnMut(usize, usize, &str),
    {
        use base64::Engine;
        let esc = |s: &str| {
            s.replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('"', "&quot;")
        };
        let fmt_money = |d: Decimal| -> String {
            let v: f64 = d.to_string().parse().unwrap_or(0.0);
            let neg = v < 0.0;
            let abs = v.abs();
            let whole = abs.trunc() as u64;
            let cents = ((abs - abs.trunc()) * 100.0).round() as u64;
            let whole_s = whole
                .to_string()
                .as_bytes()
                .rchunks(3)
                .rev()
                .map(|c| std::str::from_utf8(c).unwrap_or(""))
                .collect::<Vec<_>>()
                .join(",");
            if neg {
                format!("-${whole_s}.{cents:02}")
            } else {
                format!("${whole_s}.{cents:02}")
            }
        };

        let mut grand_total = Decimal::ZERO;
        let mut total_items = 0usize;
        let mut total_photos = 0usize;
        let mut processed_photos = 0usize;
        let planned_photos: usize = config
            .physical_assets
            .iter()
            .map(|c| {
                c.items.iter().map(|i| i.image_urls.len()).sum::<usize>()
                    + c.subcategories
                        .iter()
                        .map(|s| s.items.iter().map(|i| i.image_urls.len()).sum::<usize>())
                        .sum::<usize>()
            })
            .sum();
        let total_steps = planned_photos.max(1);
        on_progress(0, total_steps, "Preparing Insurance Inventory Report...");

        // Pre-generate any missing .thumbs/ in parallel across CPU cores (4x-6x faster on large libraries)
        let mut missing_paths: Vec<(PathBuf, PathBuf)> = Vec::new();
        let mut seen_thumbs: HashSet<PathBuf> = HashSet::new();
        for cat in &config.physical_assets {
            for item in cat
                .items
                .iter()
                .chain(cat.subcategories.iter().flat_map(|s| s.items.iter()))
            {
                for url in &item.image_urls {
                    let raw = url.trim_start_matches("/api/images/");
                    let path = self.resolve_image_path(profile, raw);
                    if !path.exists() {
                        continue;
                    }
                    if let Some(tp) = path.parent().and_then(|p| {
                        path.file_name()
                            .map(|f| p.join(".thumbs").join(format!("{}.jpg", f.to_string_lossy())))
                    }) {
                        if !tp.exists() && seen_thumbs.insert(tp.clone()) {
                            missing_paths.push((path, tp));
                        }
                    }
                }
            }
        }
        if !missing_paths.is_empty() {
            on_progress(
                0,
                total_steps,
                &format!("Encoding {} thumbnails across CPU cores...", missing_paths.len()),
            );
            let workers = std::thread::available_parallelism()
                .map(|n| n.get().clamp(2, 8))
                .unwrap_or(4);
            let chunk_size = missing_paths.len().div_ceil(workers);
            std::thread::scope(|s| {
                for chunk in missing_paths.chunks(chunk_size) {
                    s.spawn(move || {
                        for (src, dst) in chunk {
                            if let Ok(img) = image::open(src) {
                                let resized = img.resize(380, 380, image::imageops::FilterType::Triangle);
                                let mut out = std::io::Cursor::new(Vec::new());
                                let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 78);
                                if enc.encode_image(&resized.to_rgb8()).is_ok() {
                                    if let Some(parent) = dst.parent() {
                                        let _ = fs::create_dir_all(parent);
                                    }
                                    let _ = fs::write(dst, out.into_inner());
                                }
                            }
                        }
                    });
                }
            });
        }

        let mut sections_html = String::new();

        let mut render_item = |item: &PhysicalAssetItem| -> String {
            let mut thumbs = Vec::new();
            for url in &item.image_urls {
                let raw = url.trim_start_matches("/api/images/");
                let path = self.resolve_image_path(profile, raw);
                if !path.exists() {
                    continue;
                }
                let thumb_path = path.parent().and_then(|p| {
                    path.file_name()
                        .map(|f| p.join(".thumbs").join(format!("{}.jpg", f.to_string_lossy())))
                });
                let thumb_bytes = if let Some(tp) = thumb_path.as_ref().filter(|p| p.exists()) {
                    fs::read(tp).ok().filter(|b| !b.is_empty())
                } else {
                    None
                }
                .or_else(|| {
                    // Generate and cache a compact 380px JPEG thumbnail so 500+ photos stay ~10 MB total instead of 1.6 GB
                    let img = image::open(&path).ok()?;
                    let resized = img.resize(380, 380, image::imageops::FilterType::Triangle);
                    let mut out = std::io::Cursor::new(Vec::new());
                    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 78);
                    enc.encode_image(&resized.to_rgb8()).ok()?;
                    let bytes = out.into_inner();
                    if let Some(tp) = &thumb_path {
                        if let Some(parent) = tp.parent() {
                            let _ = fs::create_dir_all(parent);
                        }
                        let _ = fs::write(tp, &bytes);
                    }
                    Some(bytes)
                });

                if let Some(bytes) = thumb_bytes {
                    total_photos += 1;
                    processed_photos += 1;
                    if processed_photos.is_multiple_of(5) || processed_photos == total_steps {
                        on_progress(
                            processed_photos,
                            total_steps,
                            &format!("Embedding photo {processed_photos} / {total_steps}..."),
                        );
                    }
                    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                    thumbs.push(format!(
                        "<img src=\"data:image/jpeg;base64,{b64}\" onclick=\"openLb(this.src)\" style=\"width:96px;height:72px;object-fit:cover;border-radius:4px;border:1px solid #d4d4d8;cursor:pointer;\" />"
                    ));
                }
            }
            let photos_html = if thumbs.is_empty() {
                String::new()
            } else {
                format!(
                    "<div style=\"display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;\">{}</div>",
                    thumbs.join("")
                )
            };

            let mut details = Vec::new();
            if !item.serial_number.trim().is_empty() {
                details.push(format!("S/N: {}", esc(&item.serial_number)));
            }
            if item.quantity > 1 {
                details.push(format!("Qty: {}", item.quantity));
            }
            if !item.components.is_empty() {
                let parts: Vec<String> = item
                    .components
                    .iter()
                    .map(|c| format!("{} ({})", esc(&c.name), fmt_money(c.price)))
                    .collect();
                details.push(format!("Parts: {}", parts.join(", ")));
            }
            if !item.accessories.is_empty() {
                let accs: Vec<String> = item
                    .accessories
                    .iter()
                    .map(|a| format!("{} ({})", esc(&a.name), fmt_money(a.price)))
                    .collect();
                details.push(format!(
                    "Base {} + Accessories: {}",
                    fmt_money(item.base_price),
                    accs.join(", ")
                ));
            }
            if !thumbs.is_empty() {
                details.push(format!(
                    "{} photo{}",
                    thumbs.len(),
                    if thumbs.len() == 1 { "" } else { "s" }
                ));
            }
            let details_html = if details.is_empty() {
                String::new()
            } else {
                format!(
                    "<div style=\"font-size:11px;color:#52525b;margin-top:3px;\">{}</div>",
                    details.join(" &middot; ")
                )
            };
            format!(
                "<div class=\"item-row\"><div class=\"item-head\"><div class=\"item-name\">{}</div><div class=\"item-val\">{}</div></div>{details_html}{photos_html}</div>",
                esc(&item.name),
                fmt_money(item.value)
            )
        };

        for cat in &config.physical_assets {
            let mut cat_total = Decimal::ZERO;
            let mut rows = String::new();
            for item in &cat.items {
                cat_total += item.value;
                total_items += 1;
                rows.push_str(&render_item(item));
            }
            for sub in &cat.subcategories {
                if !sub.items.is_empty() {
                    rows.push_str(&format!(
                        "<div class=\"sub-hdr\">{}</div>",
                        esc(&sub.name)
                    ));
                    for item in &sub.items {
                        cat_total += item.value;
                        total_items += 1;
                        rows.push_str(&render_item(item));
                    }
                }
            }
            if !rows.is_empty() {
                grand_total += cat_total;
                sections_html.push_str(&format!(
                    "<div class=\"cat-sec\"><div class=\"cat-hdr\"><h2>{}</h2><span>{}</span></div>{rows}</div>",
                    esc(&cat.name),
                    fmt_money(cat_total)
                ));
            }
        }

        let date_str = chrono::Local::now().format("%B %d, %Y at %I:%M %p").to_string();
        format!(
            "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>BetterBudget Insurance Inventory Report</title><style>body{{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#18181b;max-width:960px;margin:28px auto;padding:0 20px;}}.cat-sec{{margin-bottom:24px;}}.cat-hdr{{display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #18181b;padding-bottom:4px;margin-bottom:8px;break-after:avoid;page-break-after:avoid;}}.cat-hdr h2{{margin:0;font-size:16px;}}.cat-hdr span{{font-family:monospace;font-weight:700;font-size:15px;}}.sub-hdr{{background:#f4f4f5;padding:5px 8px;margin-top:6px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#3f3f46;break-after:avoid;page-break-after:avoid;}}.item-row{{display:block;padding:8px 8px;border-bottom:1px solid #e4e4e7;break-inside:avoid;page-break-inside:avoid;}}.item-head{{display:flex;justify-content:space-between;align-items:baseline;gap:12px;}}.item-name{{font-weight:600;font-size:13px;color:#18181b;}}.item-val{{font-family:monospace;font-weight:600;font-size:13px;white-space:nowrap;}}#lb{{display:none;position:fixed;inset:0;background:rgba(0,0,0,0.88);align-items:center;justify-content:center;z-index:999;cursor:zoom-out;}}#lb img{{max-width:92vw;max-height:92vh;border-radius:6px;}}@media print{{.no-print,#lb{{display:none !important;}}body{{margin:0;max-width:none;}}}}</style></head><body><div id=\"lb\" onclick=\"this.style.display='none'\"><img id=\"lb-img\" src=\"\" /></div><script>function openLb(s){{var l=document.getElementById('lb');document.getElementById('lb-img').src=s;l.style.display='flex';}}</script><div style=\"display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #18181b;padding-bottom:12px;margin-bottom:24px;\"><div><div style=\"font-size:11px;text-transform:uppercase;letter-spacing:0.12em;color:#71717a;\">BetterBudget · Insurance Valuation Report</div><h1 style=\"margin:4px 0 0;font-size:26px;\">Personal Property Inventory</h1><div style=\"font-size:12px;color:#52525b;margin-top:4px;\">Profile: {} &middot; Generated {date_str} &middot; {total_items} items &middot; {total_photos} photos</div></div><div style=\"text-align:right;\"><div style=\"font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#71717a;\">Total Insured Value</div><div style=\"font-size:26px;font-family:monospace;font-weight:700;\">{}</div><button class=\"no-print\" onclick=\"window.print()\" style=\"margin-top:8px;padding:6px 14px;background:#18181b;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:12px;font-weight:600;\">Print / Save as PDF</button></div></div>{sections_html}</body></html>",
            esc(profile),
            fmt_money(grand_total)
        )
    }

    pub fn create_profile(&self, profile: &str) -> AppResult<String> {
        let clean = profile
            .trim()
            .to_lowercase()
            .replace(' ', "_")
            .chars()
            .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
            .collect::<String>();
        if clean.is_empty() {
            return Err(AppError::Validation("Invalid profile name.".into()));
        }
        let path = self.config_path(&clean);
        if path.exists() {
            return Err(AppError::Validation(format!(
                "Profile '{clean}' already exists."
            )));
        }
        self.save_config(&clean, &BudgetConfig::default())?;
        self.set_active_profile(&clean)?;
        Ok(clean)
    }

    pub fn delete_profile(&self, profile: &str) -> AppResult<String> {
        let path = self.config_path(profile);
        if path.exists() {
            fs::remove_file(&path)?;
        }
        let remaining = self.list_profiles();
        let next = remaining
            .first()
            .cloned()
            .unwrap_or_else(|| "personal".to_string());
        self.set_active_profile(&next)?;
        Ok(next)
    }

    /// Copies a user-selected image into the profile's image folder and returns its legacy-compatible key (`/api/images/<filename>`).
    #[allow(dead_code)]
    pub fn import_image(&self, profile: &str, prefix: &str, source_path: &Path) -> AppResult<String> {
        let ext = source_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png")
            .to_lowercase();
        let filename = format!("{prefix}_{}.{ext}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
        let dest = self.images_dir(profile).join(&filename);
        fs::copy(source_path, &dest)?;
        Ok(format!("/api/images/{filename}"))
    }

    /// Resolves `/api/images/<name>` or bare `<name>` to the actual file path on disk.
    pub fn resolve_image_path(&self, profile: &str, image_url: &str) -> PathBuf {
        let raw_name = image_url.rsplit('/').next().unwrap_or(image_url);
        let decoded = urlencoding::decode(raw_name)
            .map(|c| c.into_owned())
            .unwrap_or_else(|_| raw_name.to_string());
        self.images_dir(profile).join(decoded)
    }

    pub fn delete_image_file(&self, profile: &str, image_url: &str) {
        let p = self.resolve_image_path(profile, image_url);
        if p.exists() {
            let _ = fs::remove_file(&p);
        }
        if let (Some(parent), Some(name)) = (p.parent(), p.file_name().and_then(|n| n.to_str())) {
            let thumb = parent.join(".thumbs").join(format!("{name}.jpg"));
            if thumb.exists() {
                let _ = fs::remove_file(thumb);
            }
        }
    }

    pub fn active_image_filenames(config: &BudgetConfig) -> HashSet<String> {
        let mut set = HashSet::new();
        let mut push_url = |u: &str| {
            let raw = u.rsplit('/').next().unwrap_or(u);
            let decoded = urlencoding::decode(raw)
                .map(|c| c.into_owned())
                .unwrap_or_else(|_| raw.to_string());
            if !decoded.is_empty() {
                set.insert(decoded);
            }
        };
        for cat in &config.physical_assets {
            for item in &cat.items {
                for u in &item.image_urls {
                    push_url(u);
                }
            }
            for sub in &cat.subcategories {
                for item in &sub.items {
                    for u in &item.image_urls {
                        push_url(u);
                    }
                }
            }
        }
        for pur in &config.purchases {
            for u in &pur.image_urls {
                push_url(u);
            }
        }
        set
    }

    pub fn prune_orphaned_images(&self, profile: &str, config: &BudgetConfig) -> AppResult<usize> {
        let active = Self::active_image_filenames(config);
        let dir = self.images_dir(profile);
        let mut deleted = 0usize;
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                        if !active.contains(name) && fs::remove_file(&path).is_ok() {
                            deleted += 1;
                        }
                    }
                }
            }
        }
        Ok(deleted)
    }

    /// Imports profiles, active_profile.json, asset_images_* folders, and optional Google Drive credentials from a legacy `data/` directory.
    pub fn import_legacy_data_dir(&self, legacy_data_dir: &Path) -> AppResult<usize> {
        if !legacy_data_dir.exists() {
            return Err(AppError::Validation(format!(
                "Legacy data folder not found: {}",
                legacy_data_dir.display()
            )));
        }
        let mut imported_profiles = 0usize;
        for entry in fs::read_dir(legacy_data_dir)?.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if path.is_file() {
                if name.starts_with("budget_config_") && name.ends_with(".json") && !name.contains(".pre-restore-bak") {
                    fs::copy(&path, self.data_dir.join(name))?;
                    imported_profiles += 1;
                } else if name == "active_profile.json" || name == "credentials.json" || name == "token.json" {
                    fs::copy(&path, self.data_dir.join(name))?;
                }
            } else if path.is_dir() && name.starts_with("asset_images_") {
                let dest_dir = self.data_dir.join(name.to_lowercase());
                fs::create_dir_all(&dest_dir)?;
                for img in fs::read_dir(&path)?.flatten() {
                    if img.path().is_file() {
                        if let Some(img_name) = img.file_name().to_str() {
                            let _ = fs::copy(img.path(), dest_dir.join(img_name));
                        }
                    }
                }
            }
        }
        Ok(imported_profiles)
    }

    /// Generates the full multi-section CSV export matching the legacy Python format.
    pub fn generate_csv_string(config: &BudgetConfig) -> AppResult<String> {
        let mut max_images = 0usize;
        for cat in &config.physical_assets {
            for item in &cat.items {
                let n = if !item.drive_image_urls.is_empty() {
                    item.drive_image_urls.len()
                } else {
                    item.image_urls.len()
                };
                max_images = max_images.max(n);
            }
            for sub in &cat.subcategories {
                for item in &sub.items {
                    let n = if !item.drive_image_urls.is_empty() {
                        item.drive_image_urls.len()
                    } else {
                        item.image_urls.len()
                    };
                    max_images = max_images.max(n);
                }
            }
        }
        for pur in &config.purchases {
            let n = if !pur.drive_image_urls.is_empty() {
                pur.drive_image_urls.len()
            } else {
                pur.image_urls.len()
            };
            max_images = max_images.max(n);
        }

        let mut wtr = csv::WriterBuilder::new()
            .flexible(true)
            .quote_style(csv::QuoteStyle::Always)
            .from_writer(Vec::new());

        // 1. Income
        wtr.write_record(["SECTION", "METRIC / ITEM", "VALUE / DETAILS"])?;
        wtr.write_record(["INCOME", "Yearly Salary", &config.income.yearly_salary.to_string()])?;
        wtr.write_record([
            "INCOME",
            "Fixed Monthly Stipend",
            &config.income.fixed_monthly_stipend.to_string(),
        ])?;
        wtr.write_record(["INCOME", "Tax Rate (%)", &config.income.tax_rate.to_string()])?;
        wtr.write_record(["INCOME", "Active Tax Year", &config.active_year])?;
        wtr.write_record(["", "", ""])?;

        // 2. Deductions
        wtr.write_record(["SECTION", "DEDUCTION TYPE", "CATEGORY", "VALUE"])?;
        wtr.write_record([
            "DEDUCTIONS",
            "401(k)",
            &config.deductions.retirement_401k.tax_category,
            &format!(
                "{}: {}",
                config.deductions.retirement_401k.contrib_type,
                config.deductions.retirement_401k.value
            ),
        ])?;
        wtr.write_record([
            "DEDUCTIONS",
            "IRA",
            &config.deductions.ira.tax_category,
            &format!(
                "{}: {}",
                config.deductions.ira.contrib_type, config.deductions.ira.value
            ),
        ])?;
        wtr.write_record([
            "DEDUCTIONS",
            "Savings",
            "Liquid",
            &format!(
                "{}: {}",
                config.deductions.savings.contrib_type, config.deductions.savings.value
            ),
        ])?;
        wtr.write_record(["", "", "", ""])?;

        if !config.deductions.ira.lumpsums.is_empty() {
            wtr.write_record(["SECTION", "TAX YEAR", "DEPOSIT DATE", "AMOUNT", "NOTE"])?;
            for l in &config.deductions.ira.lumpsums {
                wtr.write_record([
                    "IRA DEPOSIT",
                    &l.tax_year,
                    &l.date,
                    &l.amount.to_string(),
                    &l.note,
                ])?;
            }
            wtr.write_record(["", "", "", "", ""])?;
        }

        // 3. Expenses
        wtr.write_record(["SECTION", "EXPENSE CATEGORY", "ITEM NAME", "AMOUNT"])?;
        for (label, list) in [
            ("NEEDS", &config.expenses.needs),
            ("WANTS", &config.expenses.wants),
            ("DEBTS", &config.expenses.debts),
            ("YEARLY", &config.expenses.yearly),
        ] {
            for item in list {
                wtr.write_record(["EXPENSES", label, &item.name, &item.amount.to_string()])?;
            }
        }
        wtr.write_record(["", "", "", ""])?;

        // 4. Accounts
        wtr.write_record(["SECTION", "ACCOUNT NAME", "DATE", "BALANCE"])?;
        for acc in &config.accounts {
            if acc.history.is_empty() {
                wtr.write_record(["LIQUID ACCOUNT", &acc.name, "N/A", "0"])?;
            } else {
                for snap in &acc.history {
                    wtr.write_record([
                        "LIQUID ACCOUNT",
                        &acc.name,
                        &snap.date,
                        &snap.balance.to_string(),
                    ])?;
                }
            }
        }
        wtr.write_record(["", "", "", ""])?;

        // 5. Credit Cards
        wtr.write_record(["SECTION", "CARD / LINE NAME", "CURRENT BALANCE"])?;
        for cc in &config.credit_cards {
            wtr.write_record(["CREDIT LINE", &cc.name, &cc.balance.to_string()])?;
        }
        wtr.write_record(["", "", ""])?;

        // 6. Purchases
        let mut pur_hdr = vec![
            "SECTION".to_string(),
            "ITEM NAME".to_string(),
            "CATEGORY".to_string(),
            "ORDER NUMBER".to_string(),
            "ORDER DATE".to_string(),
            "PURCHASE PRICE".to_string(),
        ];
        for i in 0..max_images {
            pur_hdr.push(format!("IMAGE {}", i + 1));
        }
        wtr.write_record(&pur_hdr)?;
        for pur in &config.purchases {
            let urls = if !pur.drive_image_urls.is_empty() {
                &pur.drive_image_urls
            } else {
                &pur.image_urls
            };
            let mut row = vec![
                "PURCHASE LOG".to_string(),
                pur.name.clone(),
                pur.category.clone(),
                pur.order_number.clone(),
                pur.order_date.clone(),
                pur.purchase_price.to_string(),
            ];
            for (i, u) in urls.iter().enumerate() {
                row.push(format!("=HYPERLINK(\"{u}\", \"View Image {}\")", i + 1));
            }
            while row.len() < pur_hdr.len() {
                row.push(String::new());
            }
            wtr.write_record(&row)?;
        }
        wtr.write_record(["", "", "", "", "", ""])?;

        // 7. Physical Assets
        let mut ast_hdr = vec![
            "SECTION",
            "CATEGORY",
            "SUB-CATEGORY",
            "ITEM NAME",
            "TOTAL VALUE",
            "BASE PRICE",
            "SERIAL NUMBER",
            "SET",
            "CARD #",
            "RARITY",
            "VARIANT",
            "CONDITION/GRADE",
            "QTY",
            "MKT PRICE",
        ]
        .into_iter()
        .map(String::from)
        .collect::<Vec<_>>();
        for i in 0..max_images {
            ast_hdr.push(format!("IMAGE {}", i + 1));
        }
        wtr.write_record(&ast_hdr)?;

        let write_asset = |wtr: &mut csv::Writer<Vec<u8>>,
                           cat: &str,
                           sub: &str,
                           item: &PhysicalAssetItem|
         -> AppResult<()> {
            let urls = if !item.drive_image_urls.is_empty() {
                &item.drive_image_urls
            } else {
                &item.image_urls
            };
            let cond_grade = item
                .grade
                .as_deref()
                .filter(|s| !s.is_empty())
                .or(item.condition.as_deref())
                .unwrap_or("");
            let mut row = vec![
                "PHYSICAL ASSET".to_string(),
                cat.to_string(),
                sub.to_string(),
                item.name.clone(),
                item.value.to_string(),
                item.base_price.to_string(),
                item.serial_number.clone(),
                item.card_set.clone().unwrap_or_default(),
                item.card_number.clone().unwrap_or_default(),
                item.rarity.clone().unwrap_or_default(),
                item.variance.clone().unwrap_or_default(),
                cond_grade.to_string(),
                item.quantity.to_string(),
                item.market_price.to_string(),
            ];
            for (i, u) in urls.iter().enumerate() {
                row.push(format!("=HYPERLINK(\"{u}\", \"View Image {}\")", i + 1));
            }
            while row.len() < ast_hdr.len() {
                row.push(String::new());
            }
            wtr.write_record(&row)?;
            for c in &item.components {
                let mut crow = vec![
                    "  -> PC PART".to_string(),
                    cat.to_string(),
                    sub.to_string(),
                    c.name.clone(),
                    c.price.to_string(),
                ];
                while crow.len() < ast_hdr.len() {
                    crow.push(String::new());
                }
                wtr.write_record(&crow)?;
            }
            for a in &item.accessories {
                let mut arow = vec![
                    "  -> ACCESSORY".to_string(),
                    cat.to_string(),
                    sub.to_string(),
                    a.name.clone(),
                    a.price.to_string(),
                ];
                while arow.len() < ast_hdr.len() {
                    arow.push(String::new());
                }
                wtr.write_record(&arow)?;
            }
            Ok(())
        };

        for cat in &config.physical_assets {
            for item in &cat.items {
                write_asset(&mut wtr, &cat.name, "Root", item)?;
            }
            for sub in &cat.subcategories {
                for item in &sub.items {
                    write_asset(&mut wtr, &cat.name, &sub.name, item)?;
                }
            }
        }
        wtr.write_record(["", "", "", ""])?;

        // 8. Net Worth History
        wtr.write_record(["SECTION", "DATE", "NET WORTH", "LIQUID", "ASSETS", "DEBT"])?;
        for snap in &config.net_worth_history {
            wtr.write_record([
                "NET WORTH SNAPSHOT",
                &snap.date,
                &snap.net_worth.to_string(),
                &snap.liquid.to_string(),
                &snap.assets.to_string(),
                &snap.debt.to_string(),
            ])?;
        }

        let bytes = wtr.into_inner().map_err(|e| AppError::Io(e.into_error()))?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    pub fn generate_xlsx_bytes(config: &BudgetConfig) -> AppResult<Vec<u8>> {
        let csv_str = Self::generate_csv_string(config)?;
        let mut rdr = csv::ReaderBuilder::new()
            .has_headers(false)
            .flexible(true)
            .from_reader(csv_str.as_bytes());
        let mut workbook = rust_xlsxwriter::Workbook::new();
        let sheet = workbook.add_worksheet();
        sheet.set_name("Budget Export")?;

        for (r_idx, result) in rdr.records().enumerate() {
            let record = result?;
            for (c_idx, field) in record.iter().enumerate() {
                if let Ok(num) = field.parse::<f64>() {
                    sheet.write_number(r_idx as u32, c_idx as u16, num)?;
                } else {
                    sheet.write_string(r_idx as u32, c_idx as u16, field)?;
                }
            }
        }
        Ok(workbook.save_to_buffer()?)
    }

    pub fn export_complete_zip<F>(
        &self,
        profile: &str,
        config: &BudgetConfig,
        dest_zip: &Path,
        mut on_progress: F,
    ) -> AppResult<()>
    where
        F: FnMut(usize, usize, &str),
    {
        let file = fs::File::create(dest_zip)?;
        let mut zip = zip::ZipWriter::new(file);
        let deflate_opts =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let store_opts =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);

        // Pre-scan images so progress bar knows exact total
        let img_dir = self.images_dir(profile);
        let img_paths: Vec<(PathBuf, String)> = fs::read_dir(&img_dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let p = e.path();
                if p.is_file() {
                    let name = p.file_name()?.to_str()?.to_string();
                    Some((p, name))
                } else {
                    None
                }
            })
            .collect();
        let total_steps = 3 + img_paths.len();

        // 1. JSON
        on_progress(1, total_steps, "Writing JSON backup...");
        zip.start_file("budget_config_backup.json", deflate_opts)?;
        zip.write_all(serde_json::to_string_pretty(config)?.as_bytes())?;

        // 2. CSV
        on_progress(2, total_steps, "Generating CSV spreadsheet...");
        let csv_str = Self::generate_csv_string(config)?;
        zip.start_file("budget_spreadsheet_export.csv", deflate_opts)?;
        zip.write_all(csv_str.as_bytes())?;

        // 3. XLSX
        on_progress(3, total_steps, "Generating Excel workbook...");
        let xlsx_bytes = Self::generate_xlsx_bytes(config)?;
        zip.start_file("budget_export.xlsx", deflate_opts)?;
        zip.write_all(&xlsx_bytes)?;

        // 4. Images (Stored = instant, zero wasted CPU re-compressing JPEGs/PNGs)
        for (idx, (p, name)) in img_paths.iter().enumerate() {
            let step = 4 + idx;
            if idx.is_multiple_of(3) || step == total_steps {
                on_progress(
                    step,
                    total_steps,
                    &format!("Packing image {} / {}: {name}", idx + 1, img_paths.len()),
                );
            }
            let data = fs::read(p)?;
            zip.start_file(format!("images/{name}"), store_opts)?;
            zip.write_all(&data)?;
        }

        zip.finish()?;
        Ok(())
    }

    pub fn restore_from_zip(&self, profile: &str, zip_path: &Path) -> AppResult<BudgetConfig> {
        let file = fs::File::open(zip_path)?;
        let mut archive = zip::ZipArchive::new(file)?;

        let restored_cfg: BudgetConfig = {
            let mut jf = archive.by_name("budget_config_backup.json").map_err(|_| {
                AppError::Validation("ZIP does not contain 'budget_config_backup.json'.".into())
            })?;
            let mut buf = String::new();
            jf.read_to_string(&mut buf)?;
            serde_json::from_str(&buf)?
        };

        // Pre-restore backup
        let cfg_path = self.config_path(profile);
        if cfg_path.exists() {
            let pre_bak = self
                .data_dir
                .join(format!("budget_config_{profile}.json.pre-restore-bak"));
            let _ = fs::copy(&cfg_path, pre_bak);
        }
        self.save_config(profile, &restored_cfg)?;

        // Restore images
        let img_dir = self.images_dir(profile);
        fs::create_dir_all(&img_dir)?;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            let name = entry.name().to_string();
            if name.starts_with("images/") && name.len() > "images/".len() {
                if let Some(base) = Path::new(&name).file_name() {
                    let mut buf = Vec::new();
                    entry.read_to_end(&mut buf)?;
                    fs::write(img_dir.join(base), buf)?;
                }
            }
        }

        Ok(restored_cfg)
    }

    /// Parses a trading card CSV (TCGplayer/Collectr style) into `PhysicalAssetItem`s.
    pub fn parse_trading_cards_csv(csv_path: &Path) -> AppResult<Vec<PhysicalAssetItem>> {
        let bytes = fs::read(csv_path)?;
        let text = String::from_utf8_lossy(&bytes)
            .trim_start_matches('\u{feff}')
            .to_string();
        let mut rdr = csv::ReaderBuilder::new()
            .flexible(true)
            .from_reader(text.as_bytes());
        let headers: Vec<String> = rdr
            .headers()?
            .iter()
            .map(|h| h.trim().to_lowercase())
            .collect();

        let get_val = |rec: &csv::StringRecord, keys: &[&str]| -> String {
            for k in keys {
                if let Some(pos) = headers.iter().position(|h| h == k) {
                    if let Some(v) = rec.get(pos) {
                        let t = v.trim();
                        if !t.is_empty() {
                            return t.to_string();
                        }
                    }
                }
            }
            for k in keys {
                if let Some(pos) = headers.iter().position(|h| h.contains(k)) {
                    if let Some(v) = rec.get(pos) {
                        let t = v.trim();
                        if !t.is_empty() {
                            return t.to_string();
                        }
                    }
                }
            }
            String::new()
        };

        let mut items = Vec::new();
        for rec in rdr.records().flatten() {
            let name = get_val(&rec, &["product name", "card name", "name", "product", "item"]);
            let set_name = get_val(&rec, &["set name", "set", "expansion", "series"]);
            let card_num = get_val(&rec, &["card number", "number", "card #"]);
            let rarity = get_val(&rec, &["rarity"]);
            let variance = get_val(&rec, &["variant", "variance", "finish", "printing", "foil"]);
            let condition = get_val(&rec, &["card condition", "condition", "card cond", "cond"]);
            let raw_grade = get_val(&rec, &["grade", "psa grade", "grading"]);
            let grade = match raw_grade.trim().to_lowercase().as_str() {
                "" | "ungraded" | "raw" | "none" | "n/a" | "na" | "-" => String::new(),
                _ => raw_grade,
            };
            let qty: u32 = get_val(&rec, &["quantity", "qty", "count"])
                .parse()
                .unwrap_or(1)
                .max(1);
            let mkt_str = get_val(&rec, &["market price", "price", "market value", "usd"])
                .replace(['$', ','], "");
            let market_price = mkt_str.parse::<Decimal>().unwrap_or(Decimal::ZERO);

            let tot_str = get_val(&rec, &["total value", "total price", "total"])
                .replace(['$', ','], "");
            let mut total_val = tot_str
                .parse::<Decimal>()
                .unwrap_or(market_price * Decimal::from(qty));
            if total_val == Decimal::ZERO && market_price > Decimal::ZERO {
                total_val = market_price * Decimal::from(qty);
            }

            if !name.is_empty() || total_val > Decimal::ZERO {
                let is_graded = !grade.is_empty();
                let unit_price = if market_price > Decimal::ZERO {
                    market_price.round_dp(2)
                } else {
                    total_val.round_dp(2)
                };
                let today_str = chrono::Local::now().format("%Y-%m-%d").to_string();
                let initial_history = if unit_price > Decimal::ZERO {
                    vec![crate::models::CardPriceHistoryEntry {
                        date: today_str,
                        price: unit_price,
                    }]
                } else {
                    Vec::new()
                };
                items.push(PhysicalAssetItem {
                    id: new_id("ast"),
                    name: if name.is_empty() {
                        "Unknown Card".to_string()
                    } else {
                        name.chars().take(150).collect()
                    },
                    value: total_val.round_dp(2),
                    image_urls: Vec::new(),
                    drive_image_urls: Vec::new(),
                    card_set: if set_name.is_empty() { None } else { Some(set_name) },
                    card_number: if card_num.is_empty() { None } else { Some(card_num) },
                    rarity: if rarity.is_empty() { None } else { Some(rarity) },
                    variance: if variance.is_empty() { None } else { Some(variance) },
                    condition: if condition.is_empty() { None } else { Some(condition) },
                    grade: if grade.is_empty() { None } else { Some(grade) },
                    quantity: qty,
                    market_price: market_price.round_dp(2),
                    components: Vec::new(),
                    serial_number: String::new(),
                    accessories: Vec::new(),
                    base_price: Decimal::ZERO,
                    enable_parts_list: false,
                    enable_accessories_list: false,
                    enable_card_details: true,
                    is_graded_card: is_graded,
                    enable_serial_number: false,
                    tags: Vec::new(),
                    price_history: initial_history,
                });
            }
        }

        if items.is_empty() {
            return Err(AppError::Validation(
                "No valid trading card rows found in CSV.".into(),
            ));
        }
        Ok(items)
    }
}

#[cfg(test)]
mod card_csv_tests {
    use super::*;

    #[test]
    fn test_collectr_csv_preserves_card_condition_and_ignores_ungraded() {
        let csv_data = concat!(
            "Product Name,Set,Card Number,Rarity,Variance,Grade,Card Condition,Quantity,Market Price\n",
            "Sample Dragon,Base Set,4/102,Holo Rare,Holofoil,Ungraded,Near Mint,2,$25.50\n",
            "Sample Knight,Base Set,12/102,Rare,Normal,PSA 10,Near Mint,1,$120.00\n"
        );
        let tmp = std::env::temp_dir().join(format!("bb_test_cards_{}.csv", uuid::Uuid::new_v4()));
        fs::write(&tmp, csv_data).expect("write temp csv");
        let items = StorageManager::parse_trading_cards_csv(&tmp).expect("parse csv");
        let _ = fs::remove_file(&tmp);

        assert_eq!(items.len(), 2);
        assert_eq!(items[0].condition.as_deref(), Some("Near Mint"));
        assert_eq!(items[0].grade, None);
        assert!(!items[0].is_graded_card);
        assert_eq!(items[0].quantity, 2);
        assert_eq!(items[0].price_history.len(), 1);
        assert_eq!(items[0].price_history[0].price, Decimal::new(2550, 2));

        assert_eq!(items[1].condition.as_deref(), Some("Near Mint"));
        assert_eq!(items[1].grade.as_deref(), Some("PSA 10"));
        assert!(items[1].is_graded_card);
    }
}
