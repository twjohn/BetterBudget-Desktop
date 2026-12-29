//! OS-native secret storage backed by Windows Credential Manager (DPAPI).

const SERVICE_NAME: &str = "BetterBudgetDesktop";

pub fn set_secret(key: &str, value: &str) -> bool {
    match keyring::Entry::new(SERVICE_NAME, key) {
        Ok(entry) => entry.set_password(value).is_ok(),
        Err(_) => false,
    }
}

pub fn get_secret(key: &str) -> Option<String> {
    let entry = keyring::Entry::new(SERVICE_NAME, key).ok()?;
    entry.get_password().ok().filter(|s| !s.is_empty())
}

pub fn delete_secret(key: &str) {
    if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key) {
        let _ = entry.delete_credential();
    }
}
