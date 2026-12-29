use crate::error::{AppError, AppResult};
use crate::secrets;
use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;
use totp_rs::{Algorithm, Secret, TOTP};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AuthRecord {
    /// Modern Argon2id PHC string
    #[serde(default)]
    pub argon2_hash: Option<String>,
    /// Legacy SHA-256 hex digest (auto-upgraded to Argon2id on first login)
    #[serde(default)]
    pub password_hash: Option<String>,
    #[serde(default)]
    pub totp_enabled: bool,
    #[serde(default)]
    pub totp_secret: Option<String>,
    #[serde(default)]
    pub pending_totp_secret: Option<String>,
    #[serde(default)]
    pub session_created_at: Option<i64>,
    #[serde(default)]
    pub session_expires_at: Option<i64>,
}

impl AuthRecord {
    pub fn has_password(&self) -> bool {
        self.argon2_hash.is_some() || self.password_hash.is_some()
    }

    pub fn has_valid_session(&self) -> bool {
        if !self.has_password() {
            return true;
        }
        let now = chrono::Utc::now().timestamp();
        self.session_expires_at.map(|exp| exp > now).unwrap_or(false)
    }
}

pub fn create_desktop_session(path: &Path, ttl_days: i64) -> AppResult<(i64, i64)> {
    let mut rec = load_auth(path);
    let now = chrono::Utc::now().timestamp();
    let exp = now + ttl_days * 86_400;
    rec.session_created_at = Some(now);
    rec.session_expires_at = Some(exp);
    save_auth(path, &rec)?;
    Ok((now, exp))
}

pub fn clear_desktop_session(path: &Path) -> AppResult<()> {
    let mut rec = load_auth(path);
    rec.session_created_at = None;
    rec.session_expires_at = None;
    save_auth(path, &rec)?;
    Ok(())
}

pub fn load_auth(path: &Path) -> AuthRecord {
    if let Ok(raw) = fs::read_to_string(path) {
        if let Ok(rec) = serde_json::from_str::<AuthRecord>(&raw) {
            return rec;
        }
    }
    AuthRecord::default()
}

pub fn save_auth(path: &Path, rec: &AuthRecord) -> AppResult<()> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(rec)?)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

pub fn hash_password_argon2(password: &str) -> AppResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    let hash = argon2
        .hash_password(password.as_bytes(), &salt)
        .map_err(|e| AppError::Auth(format!("Password hashing failed: {e}")))?
        .to_string();
    Ok(hash)
}

pub fn setup_password(path: &Path, password: &str) -> AppResult<AuthRecord> {
    if password.len() < 4 {
        return Err(AppError::Auth(
            "Password must be at least 4 characters.".into(),
        ));
    }
    let mut rec = load_auth(path);
    rec.argon2_hash = Some(hash_password_argon2(password)?);
    rec.password_hash = None;
    save_auth(path, &rec)?;
    Ok(rec)
}

const KEYRING_TOTP_KEY: &str = "totp_secret";

/// Retrieves the active TOTP secret from Windows Credential Manager,
/// transparently migrating any legacy plaintext `totp_secret` from `auth.json`.
pub fn load_totp_secret(path: &Path, rec: &mut AuthRecord) -> Option<String> {
    if let Some(sec) = secrets::get_secret(KEYRING_TOTP_KEY) {
        if rec.totp_secret.is_some() {
            rec.totp_secret = None;
            let _ = save_auth(path, rec);
        }
        return Some(sec);
    }
    if let Some(legacy) = rec.totp_secret.clone() {
        if secrets::set_secret(KEYRING_TOTP_KEY, &legacy) {
            rec.totp_secret = None;
            let _ = save_auth(path, rec);
        }
        return Some(legacy);
    }
    None
}

pub fn verify_password(path: &Path, password: &str, totp_code: Option<&str>) -> AppResult<AuthRecord> {
    let mut rec = load_auth(path);
    if !rec.has_password() {
        return Ok(rec);
    }

    let valid = if let Some(ref phc) = rec.argon2_hash {
        let parsed = PasswordHash::new(phc)
            .map_err(|e| AppError::Auth(format!("Invalid stored hash: {e}")))?;
        Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok()
    } else if let Some(ref legacy_sha) = rec.password_hash {
        let digest = format!("{:x}", Sha256::digest(password.as_bytes()));
        let ok = digest.eq_ignore_ascii_case(legacy_sha);
        if ok {
            // Transparently upgrade legacy SHA-256 to Argon2id
            rec.argon2_hash = Some(hash_password_argon2(password)?);
            rec.password_hash = None;
            let _ = save_auth(path, &rec);
        }
        ok
    } else {
        false
    };

    if !valid {
        return Err(AppError::Auth("Incorrect password.".into()));
    }

    if rec.totp_enabled {
        let code = totp_code
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::Auth("2FA code required.".into()))?;
        let secret = load_totp_secret(path, &mut rec)
            .ok_or_else(|| AppError::Auth("2FA secret missing.".into()))?;
        if !verify_totp_secret(&secret, code)? {
            return Err(AppError::Auth("Invalid 2FA code.".into()));
        }
    }

    Ok(rec)
}

pub fn change_password(
    path: &Path,
    current_password: &str,
    new_password: &str,
    totp_code: Option<&str>,
) -> AppResult<AuthRecord> {
    if new_password.len() < 4 {
        return Err(AppError::Auth(
            "New password must be at least 4 characters.".into(),
        ));
    }
    let mut rec = verify_password(path, current_password, totp_code)?;
    rec.argon2_hash = Some(hash_password_argon2(new_password)?);
    rec.password_hash = None;
    save_auth(path, &rec)?;
    Ok(rec)
}

#[allow(dead_code)]
pub fn remove_password(
    path: &Path,
    current_password: &str,
    totp_code: Option<&str>,
) -> AppResult<AuthRecord> {
    let mut rec = verify_password(path, current_password, totp_code)?;
    rec.argon2_hash = None;
    rec.password_hash = None;
    rec.totp_enabled = false;
    rec.totp_secret = None;
    rec.pending_totp_secret = None;
    save_auth(path, &rec)?;
    Ok(rec)
}

fn build_totp(base32_secret: &str) -> AppResult<TOTP> {
    let raw = Secret::Encoded(base32_secret.to_string())
        .to_bytes()
        .map_err(|e| AppError::Auth(format!("Invalid TOTP secret: {e}")))?;
    TOTP::new(Algorithm::SHA1, 6, 1, 30, raw)
        .map_err(|e| AppError::Auth(format!("TOTP init failed: {e}")))
}

pub fn begin_totp_setup(path: &Path) -> AppResult<(String, String)> {
    let mut rec = load_auth(path);
    let secret = Secret::generate_secret();
    let base32 = secret.to_encoded().to_string();
    let _ = build_totp(&base32)?;
    let uri = format!(
        "otpauth://totp/BetterBudget:BudgetApp?secret={base32}&issuer=BetterBudget&digits=6&period=30"
    );
    rec.pending_totp_secret = Some(base32.clone());
    save_auth(path, &rec)?;
    Ok((base32, uri))
}

pub fn verify_totp_secret(base32_secret: &str, code: &str) -> AppResult<bool> {
    let totp = build_totp(base32_secret)?;
    let ok = totp
        .check_current(code.trim())
        .map_err(|e| AppError::Auth(format!("System time error: {e}")))?;
    Ok(ok)
}

pub fn enable_totp(path: &Path, code: &str) -> AppResult<AuthRecord> {
    let mut rec = load_auth(path);
    let pending = rec
        .pending_totp_secret
        .clone()
        .ok_or_else(|| AppError::Auth("No 2FA setup in progress.".into()))?;
    if !verify_totp_secret(&pending, code)? {
        return Err(AppError::Auth("Invalid 2FA verification code.".into()));
    }
    if secrets::set_secret(KEYRING_TOTP_KEY, &pending) {
        rec.totp_secret = None;
    } else {
        rec.totp_secret = Some(pending);
    }
    rec.totp_enabled = true;
    rec.pending_totp_secret = None;
    save_auth(path, &rec)?;
    Ok(rec)
}

pub fn disable_totp(path: &Path, code: &str) -> AppResult<AuthRecord> {
    let mut rec = load_auth(path);
    let secret = load_totp_secret(path, &mut rec)
        .ok_or_else(|| AppError::Auth("2FA is not enabled.".into()))?;
    if !verify_totp_secret(&secret, code)? {
        return Err(AppError::Auth("Invalid 2FA code.".into()));
    }
    rec.totp_enabled = false;
    rec.totp_secret = None;
    secrets::delete_secret(KEYRING_TOTP_KEY);
    save_auth(path, &rec)?;
    Ok(rec)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_argon2_roundtrip() {
        let dir = std::env::temp_dir().join(format!("bb_auth_test_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("auth.json");
        setup_password(&p, "supersecret").unwrap();
        assert!(verify_password(&p, "supersecret", None).is_ok());
        assert!(verify_password(&p, "wrong", None).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
