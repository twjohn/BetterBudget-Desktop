use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use argon2::Argon2;
use rand::RngCore;

const MAGIC: &[u8; 8] = b"BBENC1\0\0";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;

fn derive_key(passphrase: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    if passphrase.len() < 6 {
        return Err("Passphrase must be at least 6 characters long.".to_string());
    }
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Key derivation failed: {e}"))?;
    Ok(key)
}

pub fn encrypt_bytes(plaintext: &[u8], passphrase: &str) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; SALT_LEN];
    let mut nonce_bytes = [0u8; NONCE_LEN];
    rand::thread_rng().fill_bytes(&mut salt);
    rand::thread_rng().fill_bytes(&mut nonce_bytes);

    let key = derive_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| format!("Cipher init error: {e}"))?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|_| "Encryption failed.".to_string())?;

    let mut out = Vec::with_capacity(MAGIC.len() + SALT_LEN + NONCE_LEN + ciphertext.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn decrypt_bytes(blob: &[u8], passphrase: &str) -> Result<Vec<u8>, String> {
    let header_len = MAGIC.len() + SALT_LEN + NONCE_LEN;
    if blob.len() <= header_len || &blob[..MAGIC.len()] != MAGIC {
        return Err("Not a valid BetterBudget encrypted backup (.bbenc) file.".to_string());
    }
    let salt = &blob[MAGIC.len()..MAGIC.len() + SALT_LEN];
    let nonce_bytes = &blob[MAGIC.len() + SALT_LEN..header_len];
    let ciphertext = &blob[header_len..];

    let key = derive_key(passphrase, salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| format!("Cipher init error: {e}"))?;
    let nonce = Nonce::from_slice(nonce_bytes);
    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| "Incorrect passphrase or corrupted backup file.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_encrypt_decrypt_roundtrip_and_wrong_passphrase() {
        let payload = b"synthetic-budget-zip-payload-12345";
        let encrypted = encrypt_bytes(payload, "correct-horse-battery").expect("encrypt");
        assert_ne!(encrypted.as_slice(), payload);
        assert!(encrypted.starts_with(MAGIC));

        let decrypted = decrypt_bytes(&encrypted, "correct-horse-battery").expect("decrypt");
        assert_eq!(decrypted.as_slice(), payload);

        let wrong = decrypt_bytes(&encrypted, "wrong-passphrase");
        assert!(wrong.is_err());

        let mut tampered = encrypted.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0xFF;
        assert!(decrypt_bytes(&tampered, "correct-horse-battery").is_err());
    }
}
