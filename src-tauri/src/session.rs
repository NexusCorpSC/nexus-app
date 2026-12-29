//! The session cookie, encrypted before it goes in the settings store.
//!
//! The store is a plain JSON file of the player's profile: read by another
//! program, copied in a backup or sent along with a bug report, it handed the
//! session over. Windows encrypts it here with a key of the user's own account
//! (DPAPI): the file alone is worth nothing on another machine or account. It
//! does not stop a program already running as the player, which can ask Windows
//! the same thing.

/// What tells an encrypted value from a cookie stored before this existed.
#[cfg(windows)]
const SEALED_PREFIX: &str = "dpapi:";

/// Encrypts the cookie for the store.
#[tauri::command]
pub(crate) fn seal_session(cookie: String) -> Result<String, String> {
    seal(&cookie)
}

/// Reads what the store holds. `None`: it cannot be decrypted here — the file
/// comes from another account — which is the same as being signed out.
#[tauri::command]
pub(crate) fn open_session(stored: String) -> Option<String> {
    open(&stored)
}

#[cfg(windows)]
pub(crate) fn seal(cookie: &str) -> Result<String, String> {
    let sealed = dpapi::protect(cookie.as_bytes()).map_err(|e| e.to_string())?;
    let hex: String = sealed.iter().map(|byte| format!("{byte:02x}")).collect();
    Ok(format!("{SEALED_PREFIX}{hex}"))
}

#[cfg(not(windows))]
pub(crate) fn seal(cookie: &str) -> Result<String, String> {
    Ok(cookie.to_string())
}

/// The cookie behind a stored value, encrypted or from an older version.
#[cfg(windows)]
pub(crate) fn open(stored: &str) -> Option<String> {
    let Some(hex) = stored.strip_prefix(SEALED_PREFIX) else {
        return Some(stored.to_string());
    };

    let opened = from_hex(hex)
        .ok_or_else(|| "not hexadecimal".to_string())
        .and_then(|sealed| dpapi::unprotect(&sealed).map_err(|e| e.to_string()))
        .and_then(|bytes| String::from_utf8(bytes).map_err(|e| e.to_string()));

    match opened {
        Ok(cookie) => Some(cookie),
        Err(error) => {
            crate::diagnostics::log(format!("the stored session cannot be read: {error}"));
            None
        }
    }
}

#[cfg(not(windows))]
pub(crate) fn open(stored: &str) -> Option<String> {
    Some(stored.to_string())
}

#[cfg(windows)]
fn from_hex(hex: &str) -> Option<Vec<u8>> {
    if !hex.is_ascii() || !hex.len().is_multiple_of(2) {
        return None;
    }
    (0..hex.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&hex[at..at + 2], 16).ok())
        .collect()
}

#[cfg(windows)]
mod dpapi {
    use windows::core::{Result, PCWSTR};
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            // Only read by the two calls below.
            pbData: bytes.as_ptr().cast_mut(),
        }
    }

    /// Copies what Windows allocated, and gives it back.
    fn take(output: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        if output.pbData.is_null() {
            return Vec::new();
        }
        // SAFETY: on success, `pbData` points at `cbData` bytes that Windows
        // allocated with `LocalAlloc` and leaves to the caller to free.
        unsafe {
            let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
            LocalFree(Some(HLOCAL(output.pbData.cast())));
            bytes
        }
    }

    pub(super) fn protect(bytes: &[u8]) -> Result<Vec<u8>> {
        let input = blob(bytes);
        let mut output = CRYPT_INTEGER_BLOB::default();
        // SAFETY: both blobs outlive the call.
        unsafe {
            CryptProtectData(
                &input,
                PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )?;
        }
        Ok(take(output))
    }

    pub(super) fn unprotect(bytes: &[u8]) -> Result<Vec<u8>> {
        let input = blob(bytes);
        let mut output = CRYPT_INTEGER_BLOB::default();
        // SAFETY: both blobs outlive the call.
        unsafe {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )?;
        }
        Ok(take(output))
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_sealed_cookie_opens_again() {
        let cookie = "__Secure-better-auth.session_token=abc.def%3D";
        let sealed = seal(cookie).expect("sealed");
        assert!(sealed.starts_with(SEALED_PREFIX));
        assert!(!sealed.contains("session_token"));
        assert_eq!(open(&sealed).as_deref(), Some(cookie));
    }

    #[test]
    fn a_cookie_from_an_older_version_is_read_as_it_is() {
        assert_eq!(open("name=value").as_deref(), Some("name=value"));
    }

    #[test]
    fn a_damaged_value_means_signed_out() {
        assert_eq!(open("dpapi:zz"), None);
        assert_eq!(open("dpapi:abc"), None);
        assert_eq!(open("dpapi:00ff"), None);
    }
}
