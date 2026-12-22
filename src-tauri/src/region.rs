//! A region of the screen: freezing the monitor, letting the player draw a box,
//! and reading it — for the search palette or for a calibration.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State};

use crate::capture::{self, Capture, Selection};
use crate::diagnostics::log;
use crate::notifications::{self, Kind};
use crate::nps::NPS_WINDOW;
use crate::overlays::*;
use crate::radar_screen::RADAR_WINDOW;
use crate::{native_labels, nps_screen, radar_screen};

/// Carries recognised text to the overlay's search bar.
pub(crate) const SEARCH_EVENT: &str = "overlay://search";

/// Frozen monitor snapshot awaiting a selection: filled when the capture
/// shortcut fires, taken when the user releases the mouse.
#[derive(Default)]
pub(crate) struct CaptureState(Mutex<Option<(Capture, CapturePurpose)>>);

/// What a selection is drawn for.
#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum CapturePurpose {
    /// Read, and searched in the palette.
    #[default]
    Search,
    /// Where the NPS reads the game's debug lines (`nps_screen.rs`).
    NpsCalibration,
    /// Where the scanner reads the radar signature (`radar_screen.rs`).
    RadarCalibration,
}

impl CaptureState {
    fn take(&self) -> Result<Option<(Capture, CapturePurpose)>, String> {
        Ok(self.lock()?.take())
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Option<(Capture, CapturePurpose)>>, String> {
        self.0
            .lock()
            .map_err(|_| "capture state is poisoned".to_string())
    }
}

/// Takes the overlay off screen, then freezes the monitor and offers a selection.
///
/// The palette suggests this very shortcut, so it is usually visible when the
/// shortcut fires — without this it would end up inside its own capture and be
/// fed to the OCR engine.
pub(crate) fn start_capture(app: &AppHandle) -> Result<(), String> {
    hide_window(app, OVERLAY_WINDOW)?;
    freeze_after_repaint(app, CapturePurpose::Search, None);
    Ok(())
}

impl CapturePurpose {
    /// The window a calibration was started from, put away while the box is
    /// drawn and brought back after.
    fn calibrated_window(self) -> Option<&'static str> {
        match self {
            CapturePurpose::Search => None,
            CapturePurpose::NpsCalibration => Some(NPS_WINDOW),
            CapturePurpose::RadarCalibration => Some(RADAR_WINDOW),
        }
    }
}

/// Takes a calibrated window off screen, then freezes the monitor it was on
/// for the player to draw a box.
pub(crate) fn start_calibration(app: &AppHandle, purpose: CapturePurpose) -> Result<(), String> {
    let label = purpose
        .calibrated_window()
        .ok_or_else(|| "not a calibration".to_string())?;
    // Read before hiding: the screen to calibrate is the one the window is
    // on when the button is clicked, whatever was calibrated before.
    let calibrated = window(app, label)?;
    let position = calibrated.outer_position().map_err(|e| e.to_string())?;
    let size = calibrated.outer_size().map_err(|e| e.to_string())?;
    let centre = (
        position.x + size.width as i32 / 2,
        position.y + size.height as i32 / 2,
    );

    hide_window(app, label)?;
    freeze_after_repaint(app, purpose, Some(centre));
    Ok(())
}

/// The box around the game's debug lines, drawn from the NPS window.
#[tauri::command]
pub(crate) fn nps_calibrate(app: AppHandle) -> Result<(), String> {
    start_calibration(&app, CapturePurpose::NpsCalibration)
}

/// The box around the scan's signature, drawn from the scanner window.
#[tauri::command]
pub(crate) fn radar_calibrate(app: AppHandle) -> Result<(), String> {
    start_calibration(&app, CapturePurpose::RadarCalibration)
}

/// What the selection window is open for, so it can say what to draw.
#[tauri::command]
pub(crate) fn capture_purpose(state: State<CaptureState>) -> Result<CapturePurpose, String> {
    Ok(state
        .lock()?
        .as_ref()
        .map(|(_, purpose)| *purpose)
        .unwrap_or_default())
}

/// `at` picks the monitor to freeze; without it, the one under the cursor.
pub(crate) fn freeze_after_repaint(
    app: &AppHandle,
    purpose: CapturePurpose,
    at: Option<(i32, i32)>,
) {
    let app = app.clone();
    std::thread::spawn(move || {
        // Hiding a window only queues the repaint. Grabbing the pixels on this
        // thread — rather than sleeping on the caller's, which may be the one
        // pumping messages — lets the compositor actually clear it first.
        std::thread::sleep(Duration::from_millis(120));

        if let Err(error) = freeze_and_select(&app, purpose, at) {
            log(format!("region capture failed: {error}"));
            if let Some(label) = purpose.calibrated_window() {
                let _ = show_window(&app, label);
            }
            // The shortcut fires with no window of ours on screen, so a
            // notification is the only place this can be seen.
            notifications::push(
                &app,
                Kind::Error,
                native_labels::current(&app).capture_failed,
                Some(error),
            );
        }
    });
}

pub(crate) fn freeze_and_select(
    app: &AppHandle,
    purpose: CapturePurpose,
    at: Option<(i32, i32)>,
) -> Result<(), String> {
    let under_cursor = || -> Result<Capture, String> {
        let cursor = app.cursor_position().map_err(|e| e.to_string())?;
        capture::grab(cursor.x as i32, cursor.y as i32)
    };
    // A point off every monitor (a window dragged half off screen) falls back
    // on the cursor's.
    let frame = match at {
        Some((x, y)) => capture::grab(x, y).or_else(|_| under_cursor())?,
        None => under_cursor()?,
    };
    let monitor = frame.monitor;

    let replaced = app
        .state::<CaptureState>()
        .lock()?
        .replace((frame, purpose));
    // A capture started over a calibration ends it: the window put away for
    // it comes back, unless the new capture is for that same window.
    if let Some((_, previous)) = replaced {
        if previous != purpose {
            if let Some(label) = previous.calibrated_window() {
                show_window(app, label)?;
            }
        }
    }

    let selection_window = window(app, CAPTURE_WINDOW)?;
    // Cover exactly the monitor that was captured, so the normalised
    // coordinates sent back by the frontend map onto the snapshot one to one.
    selection_window
        .set_position(PhysicalPosition::new(monitor.x, monitor.y))
        .map_err(|e| e.to_string())?;
    selection_window
        .set_size(PhysicalSize::new(monitor.width, monitor.height))
        .map_err(|e| e.to_string())?;
    selection_window.show().map_err(|e| e.to_string())?;
    selection_window.set_focus().map_err(|e| e.to_string())?;

    Ok(())
}

/// Starts a region capture from the radial menu — what the capture shortcut
/// does, picked from the menu instead.
#[tauri::command]
pub(crate) fn radial_capture(app: AppHandle) -> Result<(), String> {
    start_capture(&app)
}

/// Drops the pending snapshot when the user abandons the selection.
#[tauri::command]
pub(crate) fn cancel_capture(app: AppHandle, state: State<CaptureState>) -> Result<(), String> {
    let taken = state.take()?;
    hide_window(&app, CAPTURE_WINDOW)?;
    // The window put away for a calibration comes back.
    if let Some(label) = taken.and_then(|(_, purpose)| purpose.calibrated_window()) {
        show_window(&app, label)?;
    }
    Ok(())
}

/// Reads the selected region and hands the text to the overlay's search bar.
#[tauri::command]
pub(crate) async fn recognize_selection(
    app: AppHandle,
    state: State<'_, CaptureState>,
    selection: Selection,
) -> Result<String, String> {
    let (frame, purpose) = state
        .take()?
        .ok_or_else(|| "no capture in progress".to_string())?;

    // Hide the selection window before recognising: OCR takes a moment, and a
    // fullscreen overlay left up in the meantime reads as a frozen app.
    hide_window(&app, CAPTURE_WINDOW)?;

    if purpose == CapturePurpose::NpsCalibration {
        let calibrated = nps_screen::calibrate(&app, frame, selection).await;
        show_window(&app, NPS_WINDOW)?;
        return calibrated.map(|()| String::new());
    }

    if purpose == CapturePurpose::RadarCalibration {
        let calibrated = radar_screen::calibrate(&app, frame, selection).await;
        show_window(&app, RADAR_WINDOW)?;
        return calibrated.map(|()| String::new());
    }

    let recognized = frame.recognize(selection).await;

    // The overlay opens either way — a failed read should still leave the user
    // somewhere they can type.
    show_window(&app, OVERLAY_WINDOW)?;

    let text = match recognized {
        Ok(text) => text,
        // The selection window is gone by now and the caller lives in it, so
        // it has nowhere left to show this.
        Err(error) => {
            notifications::push(
                &app,
                Kind::Error,
                native_labels::current(&app).ocr_failed,
                Some(error.clone()),
            );

            return Err(error);
        }
    };

    app.emit_to(OVERLAY_WINDOW, SEARCH_EVENT, text.clone())
        .map_err(|e| e.to_string())?;

    Ok(text)
}

/// Reads a screenshot pasted or dropped in the bulk add: the image file's
/// bytes are the request's body. Only the text comes back; the bulk add makes
/// rows of it.
#[tauri::command]
pub(crate) async fn recognize_image(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the image as raw bytes".to_string());
    };
    capture::recognize_image(bytes.clone()).await
}
