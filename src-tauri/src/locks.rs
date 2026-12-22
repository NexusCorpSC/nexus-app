//! Locked overlays: click-through, except under the cursor when it is over
//! their unlock button.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

use crate::diagnostics::log;
use crate::nps::NPS_WINDOW;
use crate::overlays::*;
use crate::radar_screen::RADAR_WINDOW;

/// Tells one overlay whether it is locked, carrying a boolean.
///
/// Sent to that window alone: a lock is the window's own, set from its header
/// and undone from the one button the lock leaves live.
pub(crate) const OVERLAY_LOCK_EVENT: &str = "overlay://lock";

/// Where an overlay's unlock button is, in CSS pixels from the window's top-left
/// corner — what the webview measures with `getBoundingClientRect`, before the
/// scale factor, which this side applies.
#[derive(Clone, Copy, Deserialize)]
pub(crate) struct UnlockZone {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// One locked overlay: the zone its button reported, and what the watcher last
/// told the window — so it is told again only when the answer changes.
#[derive(Clone, Copy)]
pub(crate) struct OverlayLock {
    zone: UnlockZone,
    ignoring: bool,
}

/// The overlays that are locked, by window label.
///
/// Locked, an overlay stops taking the mouse: a click on it reaches the game
/// underneath, which is what one wants of an always-on-top window over a
/// cockpit. All but one click — the one on the button that unlocks it, which
/// is the way back. A window that ignores the cursor never sees it again, so
/// the webview cannot tell when the pointer is over that button; the watcher
/// started in `setup` does, from here, and hands the window the mouse back for
/// exactly as long as the pointer is over the zone.
#[derive(Default)]
pub(crate) struct OverlayLocks(Mutex<HashMap<String, OverlayLock>>);

/// How often the watcher looks at the cursor while any overlay is locked, and
/// while none is. Forty milliseconds is under what a hand notices between
/// reaching the button and the button answering.
pub(crate) const LOCK_WATCH_TICK: Duration = Duration::from_millis(40);

pub(crate) const LOCK_WATCH_IDLE: Duration = Duration::from_millis(250);

pub(crate) fn is_overlay(label: &str) -> bool {
    matches!(
        label,
        NOTES_WINDOW
            | CARGO_WINDOW
            | SQUAD_WINDOW
            | PLAN_WINDOW
            | MAP_WINDOW
            | NPS_WINDOW
            | CHAT_WINDOW
            | RADAR_WINDOW
            | HALO_WINDOW
            | JOBS_WINDOW
    )
}

/// Whether the cursor is over an overlay's unlock zone, in screen pixels.
///
/// The zone comes in CSS pixels from the window's client area; the window's
/// position and scale factor put it on the screen the cursor is measured on.
pub(crate) fn cursor_over_unlock_zone(
    window: &WebviewWindow,
    zone: UnlockZone,
    cursor: PhysicalPosition<f64>,
) -> Result<bool, String> {
    let origin = window.inner_position().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;

    let left = f64::from(origin.x) + zone.x * scale;
    let top = f64::from(origin.y) + zone.y * scale;
    let right = left + zone.width * scale;
    let bottom = top + zone.height * scale;

    Ok(cursor.x >= left && cursor.x < right && cursor.y >= top && cursor.y < bottom)
}

/// Keeps the locked overlays click-through — except under the cursor when it
/// is over their unlock button.
///
/// A thread of its own, for the life of the app: locking is rare, but while an
/// overlay is locked the only thing that can give it the mouse back is
/// somebody watching where the mouse is. Each window is told only when the
/// answer changes, so an idle cursor costs a position query per tick and
/// nothing else; with nothing locked the thread mostly sleeps.
pub(crate) fn watch_overlay_locks(app: AppHandle) {
    std::thread::spawn(move || loop {
        let locked: Vec<(String, OverlayLock)> = match app.state::<OverlayLocks>().0.lock() {
            Ok(locks) => locks
                .iter()
                .map(|(label, lock)| (label.clone(), *lock))
                .collect(),
            Err(_) => Vec::new(),
        };

        if locked.is_empty() {
            std::thread::sleep(LOCK_WATCH_IDLE);
            continue;
        }

        let cursor = match app.cursor_position() {
            Ok(cursor) => cursor,
            // No cursor to speak of — a remote session, a screen going away.
            // Nothing to decide from; try again next tick.
            Err(_) => {
                std::thread::sleep(LOCK_WATCH_TICK);
                continue;
            }
        };

        for (label, lock) in locked {
            let Ok(window) = window(&app, &label) else {
                continue;
            };

            // Asked outside the lock: these two wait on the main thread, and a
            // command taking the lock there must not have to wait on us.
            let over = match cursor_over_unlock_zone(&window, lock.zone, cursor) {
                Ok(over) => over,
                Err(_) => continue,
            };

            let ignore = !over;
            if ignore == lock.ignoring {
                continue;
            }

            // Decided and applied under the lock, against the entry as it is
            // now rather than as it was snapshotted: an unlock that landed in
            // between removed the entry and gave the window the mouse back,
            // and applying the snapshot's verdict on top would leave a window
            // nobody watches anymore ignoring every click for good.
            let state = app.state::<OverlayLocks>();
            let Ok(mut locks) = state.0.lock() else {
                continue;
            };

            let Some(current) = locks.get_mut(&label) else {
                continue;
            };

            if current.ignoring == ignore {
                continue;
            }

            match window.set_ignore_cursor_events(ignore) {
                Ok(()) => current.ignoring = ignore,
                Err(error) => log(format!(
                    "cannot change the cursor events of `{label}`: {error}"
                )),
            }
        }

        std::thread::sleep(LOCK_WATCH_TICK);
    });
}

pub(crate) fn announce_overlay_lock(
    app: &AppHandle,
    label: &str,
    locked: bool,
) -> Result<(), String> {
    app.emit_to(label, OVERLAY_LOCK_EVENT, locked)
        .map_err(|e| e.to_string())
}

/// Locks the overlays on screen, or unlocks them all, from the radial menu —
/// what the lock shortcut does.
#[tauri::command]
pub(crate) fn radial_toggle_lock(app: AppHandle) -> Result<(), String> {
    flip_all_overlay_locks(&app)
}

/// Locks an overlay, or moves the unlock zone of one already locked.
///
/// Called by the lock button with its own rectangle, and again whenever that
/// rectangle moves — the header reflows when the window is resized. The window
/// is not made click-through here: the watcher does that on its next tick, from
/// where the cursor is, which right now is on the button that was just clicked.
#[tauri::command]
pub(crate) fn lock_overlay(app: AppHandle, label: String, zone: UnlockZone) -> Result<(), String> {
    lock(&app, &label, zone)
}

pub(crate) fn lock(app: &AppHandle, label: &str, zone: UnlockZone) -> Result<(), String> {
    let label = label.to_string();

    if !is_overlay(&label) {
        return Err(format!("{label} is not an overlay"));
    }

    // Declared, whether or not it has a window right now: a zone for a window
    // that cannot be found is a bug worth an error rather than a silent lock.
    window(app, &label)?;

    let state = app.state::<OverlayLocks>();
    let mut locks = state.0.lock().map_err(|e| e.to_string())?;

    let fresh = !locks.contains_key(&label);

    locks
        .entry(label.clone())
        .and_modify(|lock| lock.zone = zone)
        .or_insert(OverlayLock {
            zone,
            // What the window is doing right now: taking the mouse. The
            // watcher changes it from there.
            ignoring: false,
        });

    drop(locks);

    if fresh {
        log(format!("overlay `{label}` locked"));
        announce_overlay_lock(app, &label, true)?;
    }

    Ok(())
}

/// Unlocks an overlay: it takes the mouse again, everywhere.
///
/// The one command a locked window can still send, since its button is the one
/// place the watcher keeps live. Idempotent: unlocking a window that was not
/// locked changes nothing and says so to nobody.
#[tauri::command]
pub(crate) fn unlock_overlay(app: AppHandle, label: String) -> Result<(), String> {
    unlock(&app, &label)
}

pub(crate) fn unlock(app: &AppHandle, label: &str) -> Result<(), String> {
    let label = label.to_string();
    let state = app.state::<OverlayLocks>();
    let mut locks = state.0.lock().map_err(|e| e.to_string())?;

    if locks.remove(&label).is_none() {
        return Ok(());
    }

    // Under the same lock as the removal, so the watcher cannot slip a verdict
    // of its own between the two: once the entry is gone it will not touch
    // this window again, and the last word on the window is that it takes
    // the mouse.
    window(app, &label)?
        .set_ignore_cursor_events(false)
        .map_err(|e| e.to_string())?;

    drop(locks);

    log(format!("overlay `{label}` unlocked"));
    announce_overlay_lock(app, &label, false)
}

/// The shortcut: unlocks every overlay if any is locked, locks every overlay on
/// screen otherwise.
///
/// «Toggle all» has to mean something when they disagree, as the opacity
/// shortcut does: one press frees the mouse wherever it was caught, the next
/// turns everything on screen back into a picture. Hidden overlays are left as
/// they are — nobody asked to lock what they cannot see.
///
/// Rust does not know where each unlock button is: the zone starts empty, and
/// the window, told it is locked, reports the real one straight away (its
/// button does it on every lock). Until then nothing in it takes the mouse,
/// which is what a lock is.
pub(crate) fn flip_all_overlay_locks(app: &AppHandle) -> Result<(), String> {
    let locked: Vec<String> = app
        .state::<OverlayLocks>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .keys()
        .cloned()
        .collect();

    if !locked.is_empty() {
        for label in locked {
            unlock(app, &label)?;
        }
        return Ok(());
    }

    let empty = UnlockZone {
        x: 0.0,
        y: 0.0,
        width: 0.0,
        height: 0.0,
    };

    for label in [
        NOTES_WINDOW,
        CARGO_WINDOW,
        SQUAD_WINDOW,
        PLAN_WINDOW,
        MAP_WINDOW,
        NPS_WINDOW,
        CHAT_WINDOW,
        RADAR_WINDOW,
        HALO_WINDOW,
        JOBS_WINDOW,
    ] {
        if is_on_screen(app, label)? {
            lock(app, label, empty)?;
        }
    }

    Ok(())
}

/// Whether any overlay is locked, for the radial menu's lock sector.
pub(crate) fn any_overlay_locked(app: &AppHandle) -> bool {
    app.state::<OverlayLocks>()
        .0
        .lock()
        .map(|locks| !locks.is_empty())
        .unwrap_or(false)
}

/// Whether the window asking is locked, asked as it mounts — for the same
/// reason as its opacity.
#[tauri::command]
pub(crate) fn is_overlay_locked(app: AppHandle, label: String) -> Result<bool, String> {
    Ok(app
        .state::<OverlayLocks>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .contains_key(&label))
}
