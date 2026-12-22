//! How much of the game each overlay lets through, and the one press for all.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::nps::NPS_WINDOW;
use crate::overlays::*;
use crate::radar_screen::RADAR_WINDOW;

/// Carries every overlay's opacity to every window at once.
///
/// Broadcast rather than sent to named windows: each overlay picks its own field
/// out of it, and the main window listens too because it is the one that writes
/// the choice to the settings store. The search palette and the capture
/// selection ignore it; both are momentary, and neither has a panel to drop.
pub(crate) const OVERLAY_OPACITY_EVENT: &str = "overlay://opacity";

/// How much of the game an overlay lets through.
///
/// Mirrors `OVERLAY_MODES` in `src/lib/overlay-opacity.ts`, string for string:
/// the three names cross the wire as they are.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum OverlayMode {
    /// No surface: the game shows through the text.
    Clear,
    /// A faint dark tint behind the window, the game still seen through it.
    Shaded,
    /// The panel, a window that stands on its own.
    Opaque,
}

impl OverlayMode {
    /// The order the header button steps through: from nothing to the panel,
    /// by way of the shade, and round again.
    fn next(self) -> Self {
        match self {
            Self::Clear => Self::Shaded,
            Self::Shaded => Self::Opaque,
            Self::Opaque => Self::Clear,
        }
    }
}

/// How each overlay draws its background.
///
/// Per window rather than one setting for the three: the cargo sheet is dense
/// text that wants a surface behind it, while the squad list was built to be
/// read through a cockpit. One shared setting could only have honoured one of
/// the two defaults.
///
/// Held here rather than in the windows because the shortcut has to reach all
/// three at once, including the ones nobody has opened yet — a hidden window
/// still has to come back up in the mode that was chosen for it.
#[derive(Clone, Copy, Serialize, Deserialize)]
pub(crate) struct OverlayOpacity {
    notes: OverlayMode,
    cargo: OverlayMode,
    squad: OverlayMode,
    plan: OverlayMode,
    map: OverlayMode,
    /// Missing from what a frontend older than the NPS sends.
    #[serde(default = "default_nps_mode")]
    nps: OverlayMode,
    /// Missing from what a frontend older than the chat sends.
    #[serde(default = "default_chat_mode")]
    chat: OverlayMode,
    /// Missing from what a frontend older than the radar scanner sends.
    #[serde(default = "default_radar_mode")]
    radar: OverlayMode,
    /// Missing from what a frontend older than the Aaron Halo navigator sends.
    #[serde(default = "default_halo_mode")]
    halo: OverlayMode,
    /// Missing from what a frontend older than the Job Board sends.
    #[serde(default = "default_jobs_mode")]
    jobs: OverlayMode,
}

pub(crate) fn default_nps_mode() -> OverlayMode {
    OverlayMode::Shaded
}

pub(crate) fn default_chat_mode() -> OverlayMode {
    OverlayMode::Shaded
}

pub(crate) fn default_radar_mode() -> OverlayMode {
    OverlayMode::Shaded
}

pub(crate) fn default_halo_mode() -> OverlayMode {
    OverlayMode::Shaded
}

pub(crate) fn default_jobs_mode() -> OverlayMode {
    OverlayMode::Shaded
}

impl Default for OverlayOpacity {
    fn default() -> Self {
        // What each window has always looked like, and what it opens on until
        // the main window hands over the stored choice.
        Self {
            notes: OverlayMode::Opaque,
            cargo: OverlayMode::Opaque,
            squad: OverlayMode::Clear,
            // Opaque, unlike the squad list: that one is names, which read
            // fine over a cockpit, where a drawing needs a surface — strokes
            // and a lit planet on the same pixels are neither of them legible.
            plan: OverlayMode::Opaque,
            // Opaque for the reason the plan is: a surveyed floor plan read
            // over a lit cockpit is two drawings on the same pixels.
            map: OverlayMode::Opaque,
            // A few lines of figures, read over the game: shaded keeps them
            // legible over a lit planet without hiding where one is going.
            nps: default_nps_mode(),
            // Text read and written over the game: shaded, like the NPS.
            chat: default_chat_mode(),
            // A name and a count, read over the game: shaded, like the NPS.
            radar: default_radar_mode(),
            // One distance to watch during the jump: shaded, like the NPS.
            halo: default_halo_mode(),
            // A short list read over the game: shaded, like the NPS.
            jobs: default_jobs_mode(),
        }
    }
}

impl OverlayOpacity {
    fn get(&self, label: &str) -> Option<OverlayMode> {
        match label {
            NOTES_WINDOW => Some(self.notes),
            CARGO_WINDOW => Some(self.cargo),
            SQUAD_WINDOW => Some(self.squad),
            PLAN_WINDOW => Some(self.plan),
            MAP_WINDOW => Some(self.map),
            NPS_WINDOW => Some(self.nps),
            CHAT_WINDOW => Some(self.chat),
            RADAR_WINDOW => Some(self.radar),
            HALO_WINDOW => Some(self.halo),
            JOBS_WINDOW => Some(self.jobs),
            _ => None,
        }
    }

    /// Steps one overlay to its next mode.
    fn cycle(&mut self, label: &str) -> Result<(), String> {
        let mode = match label {
            NOTES_WINDOW => &mut self.notes,
            CARGO_WINDOW => &mut self.cargo,
            SQUAD_WINDOW => &mut self.squad,
            PLAN_WINDOW => &mut self.plan,
            MAP_WINDOW => &mut self.map,
            NPS_WINDOW => &mut self.nps,
            CHAT_WINDOW => &mut self.chat,
            RADAR_WINDOW => &mut self.radar,
            HALO_WINDOW => &mut self.halo,
            JOBS_WINDOW => &mut self.jobs,
            other => return Err(format!("{other} is not an overlay")),
        };

        *mode = mode.next();
        Ok(())
    }

    /// Whether any of them still draws something behind its text.
    fn any_drawn(&self) -> bool {
        [
            self.notes, self.cargo, self.squad, self.plan, self.map, self.nps, self.chat,
            self.radar, self.halo, self.jobs,
        ]
        .iter()
        .any(|mode| *mode != OverlayMode::Clear)
    }

    fn set_all(&mut self, mode: OverlayMode) {
        self.notes = mode;
        self.cargo = mode;
        self.squad = mode;
        self.plan = mode;
        self.map = mode;
        self.nps = mode;
        self.chat = mode;
        self.radar = mode;
        self.halo = mode;
        self.jobs = mode;
    }
}

/// The live opacity of every overlay.
#[derive(Default)]
pub(crate) struct OverlayOpacityState(Mutex<OverlayOpacity>);

/// Takes every overlay to the same mode: see-through if any of them still draws
/// something — a panel or a shade — opaque otherwise.
///
/// «Toggle all» has to mean something when the three disagree, which they
/// normally do — the squad list opens see-through and the other two do not. One
/// press clears the cockpit; the next brings the panels back.
pub(crate) fn flip_all_overlay_opacity(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<OverlayOpacityState>();
    let mut opacity = state.0.lock().map_err(|e| e.to_string())?;

    let mode = if opacity.any_drawn() {
        OverlayMode::Clear
    } else {
        OverlayMode::Opaque
    };
    opacity.set_all(mode);

    let announced = *opacity;
    // Released before the event goes out: a listener that calls back into this
    // state would otherwise deadlock on a lock we are still holding.
    drop(opacity);

    announce_overlay_opacity(app, announced)
}

/// Steps one overlay to its next mode, leaving the other two as they are.
pub(crate) fn cycle_overlay_opacity(app: &AppHandle, label: &str) -> Result<(), String> {
    let state = app.state::<OverlayOpacityState>();
    let mut opacity = state.0.lock().map_err(|e| e.to_string())?;

    opacity.cycle(label)?;

    let announced = *opacity;
    drop(opacity);

    announce_overlay_opacity(app, announced)
}

/// Tells every window what the overlays now look like.
///
/// Broadcast: every overlay repaints, and the main window writes the choice
/// to the store — it owns the settings file, as it does for the shortcuts.
pub(crate) fn announce_overlay_opacity(
    app: &AppHandle,
    opacity: OverlayOpacity,
) -> Result<(), String> {
    app.emit(OVERLAY_OPACITY_EVENT, opacity)
        .map_err(|e| e.to_string())
}

/// Steps one overlay to its next mode, named by its window label. Called by
/// the button each of them carries.
#[tauri::command]
pub(crate) fn toggle_overlay_opacity(app: AppHandle, label: String) -> Result<(), String> {
    cycle_overlay_opacity(&app, &label)
}

/// Hands over the stored choice at startup, from the main window.
///
/// The same division as the shortcuts and the notification corner: this side
/// holds what is in force, the frontend owns the store and says what was saved.
#[tauri::command]
pub(crate) fn set_overlay_opacity(app: AppHandle, opacity: OverlayOpacity) -> Result<(), String> {
    *app.state::<OverlayOpacityState>()
        .0
        .lock()
        .map_err(|e| e.to_string())? = opacity;

    announce_overlay_opacity(&app, opacity)
}

/// The mode the window asking is drawing in.
///
/// Asked by each overlay as it mounts: the choice was made before it existed,
/// or while it was hidden, and the event alone would leave it showing the
/// default until the first change.
#[tauri::command]
pub(crate) fn overlay_mode(app: AppHandle, label: String) -> Result<OverlayMode, String> {
    app.state::<OverlayOpacityState>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .get(&label)
        .ok_or_else(|| format!("{label} is not an overlay"))
}
