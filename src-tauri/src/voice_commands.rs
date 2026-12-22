//! The microphone and the spoken answers, as Nexus Chat asks for them.

use serde::Serialize;

use crate::diagnostics::log;
#[cfg(windows)]
use crate::voice;

/// Opens the microphone for Nexus Chat (see `voice.rs`), for the calling
/// window, and returns once it is open. Does nothing when that window already
/// has it open — the talk shortcut opens it before the page asks.
#[tauri::command]
pub(crate) async fn voice_start(window: tauri::Window) -> Result<(), String> {
    #[cfg(windows)]
    {
        let owner = window.label().to_string();
        tauri::async_runtime::spawn_blocking(move || {
            voice::start(&owner)?;
            voice::wait_open(&owner)
        })
        .await
        .map_err(|e| e.to_string())?
    }

    #[cfg(not(windows))]
    {
        let _ = window;
        Err("unsupported".to_string())
    }
}

/// Closes the calling window's microphone and hands back what it heard: a
/// 16-bit mono WAV at 16 kHz, as raw bytes rather than a JSON array of numbers.
#[tauri::command]
pub(crate) async fn voice_stop(window: tauri::Window) -> Result<tauri::ipc::Response, String> {
    #[cfg(windows)]
    {
        let owner = window.label().to_string();
        tauri::async_runtime::spawn_blocking(move || voice::stop(&owner))
            .await
            .map_err(|e| e.to_string())?
            .map(tauri::ipc::Response::new)
    }

    #[cfg(not(windows))]
    {
        let _ = window;
        Err("unsupported".to_string())
    }
}

/// Notes in the log file how a voice exchange with the site went: the
/// transcription and reading aloud happen in the page, out of Rust's sight.
/// Async, so the file is written off the main thread; control characters
/// are escaped, so a line from the page stays one line.
#[tauri::command]
pub(crate) async fn voice_log(message: String) {
    let line: String = message.chars().take(300).collect();
    log(format_args!("voice: {}", line.escape_debug()));
}

/// Closes the calling window's microphone, keeping nothing.
#[tauri::command]
pub(crate) fn voice_cancel(window: tauri::Window) {
    #[cfg(windows)]
    voice::cancel(window.label());
    #[cfg(not(windows))]
    let _ = window;
}

/// Plays a chunk of an answer read aloud (a WAV, sent as raw bytes) and
/// returns when it is over — or cut off by `voice_stop_playback`. The page's
/// reading comes in the `Speech-Generation` header.
#[tauri::command]
pub(crate) async fn voice_play(
    window: tauri::Window,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the audio as raw bytes".to_string());
    };
    let generation = request
        .headers()
        .get("Speech-Generation")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0);

    #[cfg(windows)]
    {
        let bytes = bytes.clone();
        let owner = window.label().to_string();
        tauri::async_runtime::spawn_blocking(move || voice::play(&owner, generation, &bytes))
            .await
            .map_err(|e| e.to_string())?
    }

    #[cfg(not(windows))]
    {
        let _ = (window, bytes, generation);
        Err("unsupported".to_string())
    }
}

/// Cuts off the calling window's reading `generation` and any older one.
#[tauri::command]
pub(crate) fn voice_stop_playback(window: tauri::Window, generation: u64) {
    #[cfg(windows)]
    voice::stop_playback(window.label(), generation);
    #[cfg(not(windows))]
    let _ = (window, generation);
}

/// A microphone Settings can offer (`voice.rs`).
#[derive(Serialize)]
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) struct InputDevice {
    /// What to store and hand back to `voice_set_input_device`.
    pub id: String,
    pub name: String,
}

/// The microphones Settings can offer for talking to Nexus Chat. Listed off
/// the main thread: a slow audio driver must not freeze the windows.
#[tauri::command]
pub(crate) async fn voice_input_devices() -> Result<Vec<InputDevice>, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(voice::input_devices)
        .await
        .map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    Ok(Vec::new())
}

/// The microphone chosen in Settings (its id), or the system's default one
/// (`None`). Persisting it stays on the frontend, which owns the store.
#[tauri::command]
pub(crate) fn voice_set_input_device(id: Option<String>) {
    #[cfg(windows)]
    voice::set_input_device(id);
    #[cfg(not(windows))]
    let _ = id;
}
