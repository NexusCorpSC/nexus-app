//! The global shortcuts: what each does, and binding the combinations.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::diagnostics::log;
#[cfg(windows)]
use crate::hotkeys;
use crate::nps::{self, NPS_WINDOW};
use crate::radar_screen::RADAR_WINDOW;
use crate::{locks::*, opacity::*, overlays::*, region::*};
use crate::{radial, talk};

/// What a global shortcut triggers.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Action {
    Search,
    Capture,
    Notes,
    Cargo,
    Squad,
    Plan,
    Map,
    Nps,
    Chat,
    /// The radar signature scanner (`radar_screen.rs`).
    Radar,
    /// The Aaron Halo navigator.
    Halo,
    /// My Job Board contracts.
    Jobs,
    /// Held rather than fired: see `talk.rs`.
    Talk,
    Opacity,
    Lock,
    /// Held rather than fired: see `radial.rs`.
    Radial,
    /// Marks the player's position, from the NPS window (`nps.rs`).
    Mark,
}

impl Action {
    /// Name shared with the frontend, matching the keys of `Shortcuts` in
    /// `src/lib/settings.ts`.
    fn as_str(self) -> &'static str {
        match self {
            Action::Search => "search",
            Action::Capture => "capture",
            Action::Notes => "notes",
            Action::Cargo => "cargo",
            Action::Squad => "squad",
            Action::Plan => "plan",
            Action::Map => "map",
            Action::Nps => "nps",
            Action::Chat => "chat",
            Action::Radar => "radar",
            Action::Halo => "halo",
            Action::Jobs => "jobs",
            Action::Talk => "talk",
            Action::Opacity => "opacity",
            Action::Lock => "lock",
            Action::Radial => "radial",
            Action::Mark => "mark",
        }
    }
}

/// How long the same action is ignored after it fires.
///
/// A combination is reported twice over: once by `RegisterHotKey`, once by the
/// raw input listener, which sits upstream and sees the keys first. Holding the
/// keys down then repeats it many times a second.
pub(crate) const TRIGGER_DEBOUNCE: Duration = Duration::from_millis(300);

pub(crate) static LAST_TRIGGER: Mutex<Option<(Action, Instant)>> = Mutex::new(None);

/// Runs what a shortcut is bound to, whichever path reported it.
///
/// Must be called on the main thread: it shows and focuses windows.
pub(crate) fn trigger(app: &AppHandle, action: Action, source: &str) {
    // A poisoned lock — a panic inside this function — falls through on
    // purpose: acting twice on a combination beats not acting at all.
    if let Ok(mut last) = LAST_TRIGGER.lock() {
        if let Some((previous, at)) = *last {
            if previous == action && at.elapsed() < TRIGGER_DEBOUNCE {
                return;
            }
        }

        *last = Some((action, Instant::now()));
    }

    // The line that says whether a shortcut reached the app at all, which is
    // the first thing to know when a game is holding the keyboard.
    log(format!("shortcut {} fired ({source})", action.as_str()));

    let outcome = match action {
        Action::Search => show_window(app, OVERLAY_WINDOW),
        Action::Capture => start_capture(app),
        Action::Notes => toggle_notes_overlay(app),
        Action::Cargo => toggle_overlay(app, CARGO_WINDOW),
        Action::Squad => toggle_squad(app),
        Action::Plan => toggle_plan(app),
        Action::Map => toggle_overlay(app, MAP_WINDOW),
        Action::Nps => toggle_overlay(app, NPS_WINDOW),
        Action::Chat => toggle_overlay(app, CHAT_WINDOW),
        Action::Radar => toggle_overlay(app, RADAR_WINDOW),
        Action::Halo => toggle_overlay(app, HALO_WINDOW),
        Action::Jobs => toggle_overlay(app, JOBS_WINDOW),
        // Never routed here either: both shortcut paths handle its two edges.
        Action::Talk => talk::press(app),
        Action::Opacity => flip_all_overlay_opacity(app),
        Action::Lock => flip_all_overlay_locks(app),
        // Never routed here by the shortcut paths, which open and close the
        // menu themselves; opening it is the least surprising answer anyway.
        Action::Radial => radial::press(app),
        Action::Mark => nps::mark(app),
    };

    if let Err(error) = outcome {
        log(format!("global shortcut failed: {error}"));
    }
}

/// The combinations currently bound, so the handler can tell them apart after
/// the user has remapped them. An action missing from this list is simply not
/// bound: the system refused the combination and the app runs without it.
#[derive(Default)]
pub(crate) struct Shortcuts(pub(crate) Mutex<Vec<(Action, Shortcut)>>);

/// Whether the `global-shortcut` plugin registered at startup.
///
/// Binding a combination goes through state the plugin manages itself, and
/// `global_shortcut()` asks Tauri for that state — which panics when the plugin
/// is missing. `setup` deliberately lets the app start without it, so that
/// panic would be raised from a command running on the thread pumping the
/// message loop, where it cannot unwind: the process aborts. Asking here first
/// keeps a missing plugin costing only the shortcuts.
#[derive(Default)]
pub(crate) struct ShortcutSupport(AtomicBool);

impl ShortcutSupport {
    pub(crate) fn mark_available(&self) {
        self.0.store(true, Ordering::Relaxed);
    }

    fn is_available(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

/// Every combination, in the format the `global-shortcut` plugin parses.
#[derive(Debug, Deserialize)]
pub(crate) struct ShortcutSettings {
    search: String,
    capture: String,
    notes: String,
    cargo: String,
    squad: String,
    plan: String,
    map: String,
    /// Missing from what a frontend older than the NPS sends.
    #[serde(default = "default_nps_shortcut")]
    nps: String,
    /// Missing from what a frontend older than the chat sends.
    #[serde(default = "default_chat_shortcut")]
    chat: String,
    /// Missing from what a frontend older than the radar scanner sends.
    #[serde(default = "default_radar_shortcut")]
    radar: String,
    /// Missing from what a frontend older than the Aaron Halo navigator sends.
    #[serde(default = "default_halo_shortcut")]
    halo: String,
    /// Missing from what a frontend older than the Job Board sends.
    #[serde(default = "default_jobs_shortcut")]
    jobs: String,
    /// Missing from what a frontend older than the voice sends.
    #[serde(default = "default_talk_shortcut")]
    talk: String,
    opacity: String,
    /// Missing from what a frontend older than the shortcut sends.
    #[serde(default = "default_lock_shortcut")]
    lock: String,
    /// Missing from what a frontend older than the menu sends.
    #[serde(default = "default_radial_shortcut")]
    radial: String,
    /// Missing from what a frontend older than the markers sends.
    #[serde(default = "default_mark_shortcut")]
    mark: String,
}

pub(crate) fn default_lock_shortcut() -> String {
    "Ctrl+Shift+KeyL".to_string()
}

pub(crate) fn default_radial_shortcut() -> String {
    "Alt+KeyV".to_string()
}

pub(crate) fn default_nps_shortcut() -> String {
    "Ctrl+Shift+KeyK".to_string()
}

pub(crate) fn default_chat_shortcut() -> String {
    "Ctrl+Shift+KeyH".to_string()
}

pub(crate) fn default_radar_shortcut() -> String {
    "Ctrl+Shift+KeyR".to_string()
}

/// A for Aaron: H is the chat's.
pub(crate) fn default_halo_shortcut() -> String {
    "Ctrl+Shift+KeyA".to_string()
}

/// T for tâches: K is the NPS's, J the voice's.
pub(crate) fn default_jobs_shortcut() -> String {
    "Ctrl+Shift+KeyT".to_string()
}

pub(crate) fn default_talk_shortcut() -> String {
    "Ctrl+Shift+KeyJ".to_string()
}

/// Not M, which the map already holds.
pub(crate) fn default_mark_shortcut() -> String {
    "Ctrl+Shift+KeyX".to_string()
}

impl Default for ShortcutSettings {
    fn default() -> Self {
        Self {
            search: "Ctrl+Shift+KeyB".to_string(),
            capture: "Ctrl+Shift+KeyS".to_string(),
            notes: "Ctrl+Shift+KeyN".to_string(),
            cargo: "Ctrl+Shift+KeyG".to_string(),
            squad: "Ctrl+Shift+KeyE".to_string(),
            plan: "Ctrl+Shift+KeyP".to_string(),
            map: "Ctrl+Shift+KeyM".to_string(),
            nps: default_nps_shortcut(),
            chat: default_chat_shortcut(),
            radar: default_radar_shortcut(),
            halo: default_halo_shortcut(),
            jobs: default_jobs_shortcut(),
            talk: default_talk_shortcut(),
            opacity: "Ctrl+Shift+KeyO".to_string(),
            lock: default_lock_shortcut(),
            radial: default_radial_shortcut(),
            mark: default_mark_shortcut(),
        }
    }
}

/// A combination the app could not take, reported to Settings so the user can
/// pick another one. Never fatal: the other shortcuts still bind.
#[derive(Debug, Serialize)]
pub(crate) struct ShortcutRejection {
    action: &'static str,
    accelerator: String,
    reason: String,
}

pub(crate) fn parse_shortcut(raw: &str) -> Result<Shortcut, String> {
    raw.parse::<Shortcut>()
        .map_err(|error| format!("combinaison invalide : {error}"))
}

/// Binds the global shortcuts, each one independently.
///
/// Two paths watch for them, and a combination needs only one of the two:
///
/// * `RegisterHotKey`, through the plugin, is the one that can keep the
///   combination from reaching the application underneath — but it is not
///   delivered while a game holds the keyboard, which is most of the time this
///   app is useful;
/// * the raw input listener sees every keystroke whatever has focus, and needs
///   no registration at all, so a combination another application already owns
///   still reaches us.
///
/// Only a combination that cannot be parsed, or that is asked for twice, is
/// therefore reported to Settings as rejected.
pub(crate) fn apply_shortcuts(
    app: &AppHandle,
    requested: &ShortcutSettings,
) -> Vec<ShortcutRejection> {
    let wanted = [
        (Action::Search, &requested.search),
        (Action::Capture, &requested.capture),
        (Action::Notes, &requested.notes),
        (Action::Cargo, &requested.cargo),
        (Action::Squad, &requested.squad),
        (Action::Plan, &requested.plan),
        (Action::Map, &requested.map),
        (Action::Nps, &requested.nps),
        (Action::Chat, &requested.chat),
        (Action::Radar, &requested.radar),
        (Action::Talk, &requested.talk),
        (Action::Opacity, &requested.opacity),
        (Action::Lock, &requested.lock),
        (Action::Radial, &requested.radial),
        (Action::Mark, &requested.mark),
        // Last, like any shortcut added later: the first to claim a
        // combination keeps it, and a new default must not take one the
        // player already gave to another action.
        (Action::Halo, &requested.halo),
        (Action::Jobs, &requested.jobs),
    ];

    let mut bound: Vec<(Action, Shortcut)> = Vec::new();
    let mut rejected: Vec<ShortcutRejection> = Vec::new();

    for (action, accelerator) in wanted {
        let outcome = match parse_shortcut(accelerator) {
            Ok(shortcut) if bound.iter().any(|(_, already)| *already == shortcut) => {
                Err("déjà utilisée par un autre raccourci de Nexus".to_string())
            }
            Ok(shortcut) => Ok(shortcut),
            Err(reason) => Err(reason),
        };

        match outcome {
            Ok(shortcut) => bound.push((action, shortcut)),
            Err(reason) => rejected.push(ShortcutRejection {
                action: action.as_str(),
                accelerator: accelerator.clone(),
                reason,
            }),
        }
    }

    // The menu shows its combination while it is up.
    radial::set_accelerator(
        bound
            .iter()
            .any(|(action, _)| *action == Action::Radial)
            .then(|| requested.radial.clone()),
    );

    // Watched whatever the system has to say about them: this is the path that
    // still works with Star Citizen in the foreground.
    #[cfg(windows)]
    hotkeys::set_bindings(&bound);

    let unregistered = register_system_wide(app, &bound);

    // Where there is no raw input to fall back on, a refusal really does cost
    // the shortcut, and Settings has to say so.
    #[cfg(not(windows))]
    for (action, accelerator) in wanted {
        if let Some((_, reason)) = unregistered
            .iter()
            .find(|(candidate, _)| *candidate == action)
        {
            rejected.push(ShortcutRejection {
                action: action.as_str(),
                accelerator: accelerator.clone(),
                reason: reason.clone(),
            });
        }
    }

    // Raw input watches for them regardless, so there is nothing to report.
    #[cfg(windows)]
    drop(unregistered);

    for rejection in &rejected {
        log(format!(
            "shortcut `{}` for {} was not bound: {}",
            rejection.accelerator, rejection.action, rejection.reason
        ));
    }

    match app.state::<Shortcuts>().0.lock() {
        Ok(mut state) => *state = bound,
        // Only ever poisoned by a panic inside this very function; the
        // combinations stay registered, they just stop being routed.
        Err(_) => log("shortcut state is poisoned"),
    }

    rejected
}

/// Claims the combinations with `RegisterHotKey`, through the plugin, and
/// answers with the ones it could not claim and why.
///
/// Best effort throughout: where raw input is watching, a refusal costs the
/// exclusivity — the application underneath keeps receiving the combination —
/// and nothing else. Where it is not, the caller turns what comes back here
/// into something Settings can show.
pub(crate) fn register_system_wide(
    app: &AppHandle,
    bound: &[(Action, Shortcut)],
) -> Vec<(Action, String)> {
    if !app.state::<ShortcutSupport>().is_available() {
        log("shortcuts are not registered system-wide: the plugin is unavailable");

        return bound
            .iter()
            .map(|(action, _)| {
                (
                    *action,
                    "les raccourcis globaux sont indisponibles sur ce système".to_string(),
                )
            })
            .collect();
    }

    let manager = app.global_shortcut();

    if let Err(error) = manager.unregister_all() {
        log(format!("could not release the shortcuts: {error}"));
    }

    let mut unregistered = Vec::new();

    for (action, shortcut) in bound {
        if let Err(error) = manager.register(*shortcut) {
            log(format!(
                "shortcut for {} is not registered system-wide: {error}",
                action.as_str()
            ));

            unregistered.push((*action, format!("refusée par le système ({error})")));
        }
    }

    unregistered
}

/// Applies the shortcuts chosen in Settings and reports the ones the system
/// refused. Persisting them stays on the frontend, which owns the store.
#[tauri::command]
pub(crate) fn set_shortcuts(app: AppHandle, shortcuts: ShortcutSettings) -> Vec<ShortcutRejection> {
    apply_shortcuts(&app, &shortcuts)
}
