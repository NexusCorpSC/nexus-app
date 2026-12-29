//! What changes when the app comes from the Microsoft Store.
//!
//! The Store delivers an MSIX package (`scripts/msix.ps1`), installed in a
//! read-only folder and kept up to date by the Store itself. The installer of
//! the GitHub releases must not run there: it would put a second copy of the
//! app next to the first.

/// The page of the Store app that lists the updates and installs them.
const STORE_UPDATES: &str = "ms-windows-store://downloadsandupdates";

/// The full name of the package the app runs from, `None` for the `.exe` and
/// `.msi` versions.
#[cfg(windows)]
pub(crate) fn package_name() -> Option<String> {
    use windows::ApplicationModel::Package;

    // Fails outside a package: that is how Windows says there is none.
    let package = Package::Current().ok()?;
    let name = package.Id().and_then(|id| id.FullName());
    Some(name.map(|name| name.to_string_lossy()).unwrap_or_default())
}

#[cfg(not(windows))]
pub(crate) fn package_name() -> Option<String> {
    None
}

/// Whether the Store takes care of the updates.
#[tauri::command]
pub(crate) fn is_store_install() -> bool {
    package_name().is_some()
}

#[tauri::command]
pub(crate) fn open_store_updates() -> Result<(), String> {
    tauri_plugin_opener::open_url(STORE_UPDATES, None::<&str>).map_err(|error| error.to_string())
}

/// Says that WebView2 is missing, and opens its download page.
///
/// Windows 11 ships it and nearly every Windows 10 has received it. The other
/// installers add it when it is not there; a package cannot, and without it
/// the app would close without a word.
#[cfg(windows)]
pub(crate) fn webview_missing() -> bool {
    use windows::core::w;
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONWARNING, MB_OK};

    if package_name().is_none() || tauri::webview_version().is_ok() {
        return false;
    }

    crate::diagnostics::log("WebView2 is not installed");
    // SAFETY: both texts are static, and no window owns the box.
    unsafe {
        MessageBoxW(
            None,
            w!("Nexus App a besoin de Microsoft Edge WebView2. Installez-le depuis la page qui va s'ouvrir, puis relancez l'application.\n\nNexus App needs Microsoft Edge WebView2. Install it from the page about to open, then start the app again."),
            w!("Nexus App"),
            MB_OK | MB_ICONWARNING,
        );
    }
    let _ = tauri_plugin_opener::open_url(
        "https://developer.microsoft.com/microsoft-edge/webview2/consumer/",
        None::<&str>,
    );
    true
}
