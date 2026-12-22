mod browser_auth;
mod capture;
mod clipboard;
mod diagnostics;
mod event_feed;
mod game_log;
#[cfg(windows)]
mod hotkeys;
mod native_labels;
mod notifications;
mod nps;
mod nps_screen;
mod radar_screen;
mod radial;
mod screenshots;
mod talk;
mod telemetry;
mod tray;
#[cfg(windows)]
mod voice;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use capture::{Capture, Selection};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use diagnostics::log;
use notifications::Kind;

/// Window labels declared in `tauri.conf.json`.
const MAIN_WINDOW: &str = "main";
const OVERLAY_WINDOW: &str = "overlay";
const CAPTURE_WINDOW: &str = "capture";
const NOTES_WINDOW: &str = "notes";
const CARGO_WINDOW: &str = "cargo";
const SQUAD_WINDOW: &str = "squad";
const PLAN_WINDOW: &str = "plan";
/// The map of a place, over the game.
///
/// `map` and not `plan`: the site calls a surveyed place a *plan*, but that
/// word is taken here by the squad's flight plan — a canvas of strokes, not an
/// image. The label stays English like its neighbours; the user reads
/// «Carte».
const MAP_WINDOW: &str = "map";
/// The NPS — Nexus Positioning System: distance and heading to a place, from
/// the game's `/showlocation` (`nps.rs`).
use nps::NPS_WINDOW;
use radar_screen::RADAR_WINDOW;
/// Nexus Chat: the site's assistant, over the game.
pub(crate) const CHAT_WINDOW: &str = "chat";
/// The Aaron Halo navigator: where to cut a quantum jump to land in a band.
pub(crate) const HALO_WINDOW: &str = "halo";
/// My Job Board contracts: what I am engaged on, and the patrol in progress.
pub(crate) const JOBS_WINDOW: &str = "jobs";
pub(crate) const NOTIFICATIONS_WINDOW: &str = "notifications";
/// The large, centred notifications: what is asked of the whole squad.
pub(crate) const BANNERS_WINDOW: &str = "banners";

/// Carries recognised text to the overlay's search bar.
const SEARCH_EVENT: &str = "overlay://search";

/// Asks the main window to navigate to a route.
const NAVIGATE_EVENT: &str = "main://navigate";

/// Tells the squad overlay whether it is on screen, carrying a boolean.
///
/// The squad itself now arrives over the event stream `event_feed` holds,
/// whatever is on screen; what the overlay still does with this is tell the
/// user whether the window is live, and what `event_feed` does with it is
/// limit its polling fallback — against a server without a stream — to the
/// time the window is up. Only this side knows which, since a hidden window
/// and an unfocused one look the same from the webview.
const SQUAD_VISIBILITY_EVENT: &str = "squad://visibility";

/// Told to the plan window for the reason the squad window is told: it pulls
/// the drawing of the phase on screen, and a hidden window has no business
/// asking for strokes nobody is looking at. Losing focus is not the same as
/// being hidden, and over a game this window is always out of focus.
const PLAN_VISIBILITY_EVENT: &str = "plan://visibility";

/// Tells one window it has just been put on screen, or taken off it.
///
/// A webview cannot work it out: hidden or merely behind the game, it looks the
/// same from inside. The overlays that read the site at intervals stop while
/// they are hidden (`src/hooks/use-window-visible.ts`).
const WINDOW_VISIBILITY_EVENT: &str = "window://visibility";

/// Carries every overlay's opacity to every window at once.
///
/// Broadcast rather than sent to named windows: each overlay picks its own field
/// out of it, and the main window listens too because it is the one that writes
/// the choice to the settings store. The search palette and the capture
/// selection ignore it; both are momentary, and neither has a panel to drop.
const OVERLAY_OPACITY_EVENT: &str = "overlay://opacity";

/// Tells one overlay whether it is locked, carrying a boolean.
///
/// Sent to that window alone: a lock is the window's own, set from its header
/// and undone from the one button the lock leaves live.
const OVERLAY_LOCK_EVENT: &str = "overlay://lock";

/// How much of the game an overlay lets through.
///
/// Mirrors `OVERLAY_MODES` in `src/lib/overlay-opacity.ts`, string for string:
/// the three names cross the wire as they are.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum OverlayMode {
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
struct OverlayOpacity {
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

fn default_nps_mode() -> OverlayMode {
    OverlayMode::Shaded
}

fn default_chat_mode() -> OverlayMode {
    OverlayMode::Shaded
}

fn default_radar_mode() -> OverlayMode {
    OverlayMode::Shaded
}

fn default_halo_mode() -> OverlayMode {
    OverlayMode::Shaded
}

fn default_jobs_mode() -> OverlayMode {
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
struct OverlayOpacityState(Mutex<OverlayOpacity>);

/// Where an overlay's unlock button is, in CSS pixels from the window's top-left
/// corner — what the webview measures with `getBoundingClientRect`, before the
/// scale factor, which this side applies.
#[derive(Clone, Copy, Deserialize)]
struct UnlockZone {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// One locked overlay: the zone its button reported, and what the watcher last
/// told the window — so it is told again only when the answer changes.
#[derive(Clone, Copy)]
struct OverlayLock {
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
struct OverlayLocks(Mutex<HashMap<String, OverlayLock>>);

/// How often the watcher looks at the cursor while any overlay is locked, and
/// while none is. Forty milliseconds is under what a hand notices between
/// reaching the button and the button answering.
const LOCK_WATCH_TICK: Duration = Duration::from_millis(40);
const LOCK_WATCH_IDLE: Duration = Duration::from_millis(250);

fn is_overlay(label: &str) -> bool {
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

/// Frozen monitor snapshot awaiting a selection: filled when the capture
/// shortcut fires, taken when the user releases the mouse.
#[derive(Default)]
struct CaptureState(Mutex<Option<(Capture, CapturePurpose)>>);

/// What a selection is drawn for.
#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum CapturePurpose {
    /// Read, and searched in the palette.
    #[default]
    Search,
    /// Where the NPS reads the game's debug lines (`nps_screen.rs`).
    NpsCalibration,
    /// Where the scanner reads the radar signature (`radar_screen.rs`).
    RadarCalibration,
}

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
const TRIGGER_DEBOUNCE: Duration = Duration::from_millis(300);

static LAST_TRIGGER: Mutex<Option<(Action, Instant)>> = Mutex::new(None);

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
struct Shortcuts(Mutex<Vec<(Action, Shortcut)>>);

/// Whether the `global-shortcut` plugin registered at startup.
///
/// Binding a combination goes through state the plugin manages itself, and
/// `global_shortcut()` asks Tauri for that state — which panics when the plugin
/// is missing. `setup` deliberately lets the app start without it, so that
/// panic would be raised from a command running on the thread pumping the
/// message loop, where it cannot unwind: the process aborts. Asking here first
/// keeps a missing plugin costing only the shortcuts.
#[derive(Default)]
struct ShortcutSupport(AtomicBool);

impl ShortcutSupport {
    fn mark_available(&self) {
        self.0.store(true, Ordering::Relaxed);
    }

    fn is_available(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

/// Every combination, in the format the `global-shortcut` plugin parses.
#[derive(Debug, Deserialize)]
struct ShortcutSettings {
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

fn default_lock_shortcut() -> String {
    "Ctrl+Shift+KeyL".to_string()
}

fn default_radial_shortcut() -> String {
    "Alt+KeyV".to_string()
}

fn default_nps_shortcut() -> String {
    "Ctrl+Shift+KeyK".to_string()
}

fn default_chat_shortcut() -> String {
    "Ctrl+Shift+KeyH".to_string()
}

fn default_radar_shortcut() -> String {
    "Ctrl+Shift+KeyR".to_string()
}

/// A for Aaron: H is the chat's.
fn default_halo_shortcut() -> String {
    "Ctrl+Shift+KeyA".to_string()
}

/// T for tâches: K is the NPS's, J the voice's.
fn default_jobs_shortcut() -> String {
    "Ctrl+Shift+KeyT".to_string()
}

fn default_talk_shortcut() -> String {
    "Ctrl+Shift+KeyJ".to_string()
}

/// Not M, which the map already holds.
fn default_mark_shortcut() -> String {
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
struct ShortcutRejection {
    action: &'static str,
    accelerator: String,
    reason: String,
}

fn parse_shortcut(raw: &str) -> Result<Shortcut, String> {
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
fn apply_shortcuts(app: &AppHandle, requested: &ShortcutSettings) -> Vec<ShortcutRejection> {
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
fn register_system_wide(app: &AppHandle, bound: &[(Action, Shortcut)]) -> Vec<(Action, String)> {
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

pub(crate) fn window(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    app.get_webview_window(label)
        .ok_or_else(|| format!("window `{label}` is not declared"))
}

/// Shows a window and focuses it. Focus matters here: the shortcuts fire while
/// another application owns the foreground.
fn show_window(app: &AppHandle, label: &str) -> Result<(), String> {
    let window = window(app, label)?;
    window.show().map_err(|e| e.to_string())?;
    announce_visibility(&window, true);
    window.set_focus().map_err(|e| e.to_string())?;
    Ok(())
}

/// Tells a window whether it is on screen. Not fatal: at worst it goes on
/// reading the site as it did before.
fn announce_visibility(window: &WebviewWindow, visible: bool) {
    if let Err(error) = window.emit_to(window.label(), WINDOW_VISIBILITY_EVENT, visible) {
        log(format!(
            "cannot tell `{}` whether it is visible: {error}",
            window.label()
        ));
    }
}

/// Brings an overlay up without activating it: the game keeps the keyboard
/// and the mouse. Left as it is when already on screen.
pub(crate) fn show_without_focus(app: &AppHandle, label: &str) -> Result<(), String> {
    let overlay = window(app, label)?;

    if overlay.is_visible().map_err(|e| e.to_string())? {
        return Ok(());
    }

    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};

        let handle = overlay.hwnd().map_err(|e| e.to_string())?;
        // `show()` activates the window, which would take the game's focus.
        unsafe {
            let _ = ShowWindow(HWND(handle.0), SW_SHOWNOACTIVATE);
        }
    }

    #[cfg(not(windows))]
    overlay.show().map_err(|e| e.to_string())?;

    announce_visibility(&overlay, true);
    Ok(())
}

fn hide_window(app: &AppHandle, label: &str) -> Result<(), String> {
    hide(&window(app, label)?)
}

/// Puts a window away, even one brought up behind Tauri's back.
///
/// `hide()` only calls `ShowWindow` when the state Tauri keeps of the window
/// changes. The talk shortcut shows the chat overlay without the focus,
/// straight through `ShowWindow` (`talk.rs`), which Tauri never hears about:
/// it still holds the window for hidden, so its `hide()` did nothing and the
/// overlay stayed on screen — its close button, Escape and its shortcut all
/// went through here. Hiding it natively as well gets it off in every case.
fn hide(window: &WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|e| e.to_string())?;

    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};

        let handle = window.hwnd().map_err(|e| e.to_string())?;
        unsafe {
            let _ = ShowWindow(HWND(handle.0), SW_HIDE);
        }
    }

    announce_visibility(window, false);
    Ok(())
}

/// Brings the main window back from wherever it was left: hidden by its close
/// button, or minimised behind the game.
pub(crate) fn show_main_window(app: &AppHandle) -> Result<(), String> {
    let main = window(app, MAIN_WINDOW)?;
    main.show().map_err(|e| e.to_string())?;
    let _ = main.unminimize();
    main.set_focus().map_err(|e| e.to_string())
}

/// Shows the notes overlay, or hides it if it is already up.
///
/// Unlike the search palette this window stays open until it is dismissed
/// explicitly — the point is to keep notes readable while playing — so the
/// shortcut has to be able to put it away again.
fn toggle_notes_overlay(app: &AppHandle) -> Result<(), String> {
    toggle_overlay(app, NOTES_WINDOW)
}

/// Shows an overlay, or hides it if it is already up.
///
/// Unlike the search palette, these windows stay open until they are dismissed
/// explicitly — the point is to keep them readable while playing — so the
/// shortcut has to be able to put them away again.
fn toggle_overlay(app: &AppHandle, label: &str) -> Result<(), String> {
    let overlay = window(app, label)?;

    if overlay.is_visible().map_err(|e| e.to_string())? {
        return hide(&overlay);
    }

    show_window(app, label)
}

/// Shows or hides the squad overlay, telling it which of the two happened.
///
/// The squad overlay polls the API while it is up, and must stop while it is
/// not: nobody needs a hidden window asking for a squad every two seconds. It
/// cannot work that out on its own — losing focus is not the same as being
/// hidden, and over a game this window is *always* out of focus, which is
/// exactly when it has to keep refreshing. So the answer comes from here, where
/// showing and hiding actually happen.
fn toggle_squad(app: &AppHandle) -> Result<(), String> {
    toggle_overlay(app, SQUAD_WINDOW)?;
    announce_squad_visibility(app)
}

/// The plan overlay, shown or hidden — and told which, for the same reason the
/// squad overlay is: it pulls the drawing while it is up and must stop when it
/// is not.
fn toggle_plan(app: &AppHandle) -> Result<(), String> {
    toggle_overlay(app, PLAN_WINDOW)?;
    announce_plan_visibility(app)
}

/// Takes every overlay to the same mode: see-through if any of them still draws
/// something — a panel or a shade — opaque otherwise.
///
/// «Toggle all» has to mean something when the three disagree, which they
/// normally do — the squad list opens see-through and the other two do not. One
/// press clears the cockpit; the next brings the panels back.
fn flip_all_overlay_opacity(app: &AppHandle) -> Result<(), String> {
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
fn cycle_overlay_opacity(app: &AppHandle, label: &str) -> Result<(), String> {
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
fn announce_overlay_opacity(app: &AppHandle, opacity: OverlayOpacity) -> Result<(), String> {
    app.emit(OVERLAY_OPACITY_EVENT, opacity)
        .map_err(|e| e.to_string())
}

/// Whether the cursor is over an overlay's unlock zone, in screen pixels.
///
/// The zone comes in CSS pixels from the window's client area; the window's
/// position and scale factor put it on the screen the cursor is measured on.
fn cursor_over_unlock_zone(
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
fn watch_overlay_locks(app: AppHandle) {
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

fn announce_overlay_lock(app: &AppHandle, label: &str, locked: bool) -> Result<(), String> {
    app.emit_to(label, OVERLAY_LOCK_EVENT, locked)
        .map_err(|e| e.to_string())
}

fn announce_squad_visibility(app: &AppHandle) -> Result<(), String> {
    let visible = window(app, SQUAD_WINDOW)?
        .is_visible()
        .map_err(|e| e.to_string())?;

    event_feed::set_squad_visible(app, visible);

    app.emit_to(SQUAD_WINDOW, SQUAD_VISIBILITY_EVENT, visible)
        .map_err(|e| e.to_string())
}

fn announce_plan_visibility(app: &AppHandle) -> Result<(), String> {
    let visible = window(app, PLAN_WINDOW)?
        .is_visible()
        .map_err(|e| e.to_string())?;

    app.emit_to(PLAN_WINDOW, PLAN_VISIBILITY_EVENT, visible)
        .map_err(|e| e.to_string())
}

/// Takes the overlay off screen, then freezes the monitor and offers a selection.
///
/// The palette suggests this very shortcut, so it is usually visible when the
/// shortcut fires — without this it would end up inside its own capture and be
/// fed to the OCR engine.
fn start_capture(app: &AppHandle) -> Result<(), String> {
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
fn start_calibration(app: &AppHandle, purpose: CapturePurpose) -> Result<(), String> {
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
fn nps_calibrate(app: AppHandle) -> Result<(), String> {
    start_calibration(&app, CapturePurpose::NpsCalibration)
}

/// The box around the scan's signature, drawn from the scanner window.
#[tauri::command]
fn radar_calibrate(app: AppHandle) -> Result<(), String> {
    start_calibration(&app, CapturePurpose::RadarCalibration)
}

/// What the selection window is open for, so it can say what to draw.
#[tauri::command]
fn capture_purpose(state: State<CaptureState>) -> Result<CapturePurpose, String> {
    Ok(state
        .lock()?
        .as_ref()
        .map(|(_, purpose)| *purpose)
        .unwrap_or_default())
}

/// `at` picks the monitor to freeze; without it, the one under the cursor.
fn freeze_after_repaint(app: &AppHandle, purpose: CapturePurpose, at: Option<(i32, i32)>) {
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

fn freeze_and_select(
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

/// Brings an overlay up — shown, never hidden — from a button of the main
/// window: the launch tiles of the home page and the menu's shortcuts. A
/// toggle there would put away a window that was already open, which is not
/// what a button labelled «open» promises.
#[tauri::command]
fn show_overlay(app: AppHandle, label: String) -> Result<(), String> {
    match label.as_str() {
        SQUAD_WINDOW => {
            show_window(&app, SQUAD_WINDOW)?;
            announce_squad_visibility(&app)
        }
        PLAN_WINDOW => {
            show_window(&app, PLAN_WINDOW)?;
            announce_plan_visibility(&app)
        }
        OVERLAY_WINDOW | NOTES_WINDOW | CARGO_WINDOW | MAP_WINDOW | NPS_WINDOW | CHAT_WINDOW
        | RADAR_WINDOW | HALO_WINDOW | JOBS_WINDOW => show_window(&app, &label),
        other => Err(format!("{other} is not an overlay")),
    }
}

/// Starts a region capture from the radial menu — what the capture shortcut
/// does, picked from the menu instead.
#[tauri::command]
fn radial_capture(app: AppHandle) -> Result<(), String> {
    start_capture(&app)
}

/// Brings the main window back from the radial menu, wherever it was put away.
#[tauri::command]
fn radial_open_main(app: AppHandle) -> Result<(), String> {
    show_main_window(&app)
}

/// Locks the overlays on screen, or unlocks them all, from the radial menu —
/// what the lock shortcut does.
#[tauri::command]
fn radial_toggle_lock(app: AppHandle) -> Result<(), String> {
    flip_all_overlay_locks(&app)
}

#[tauri::command]
fn open_search_overlay(app: AppHandle) -> Result<(), String> {
    show_window(&app, OVERLAY_WINDOW)
}

/// Applies the shortcuts chosen in Settings and reports the ones the system
/// refused. Persisting them stays on the frontend, which owns the store.
#[tauri::command]
fn set_shortcuts(app: AppHandle, shortcuts: ShortcutSettings) -> Vec<ShortcutRejection> {
    apply_shortcuts(&app, &shortcuts)
}

#[tauri::command]
fn close_search_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, OVERLAY_WINDOW)
}

#[tauri::command]
fn close_notes_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, NOTES_WINDOW)
}

#[tauri::command]
fn close_cargo_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, CARGO_WINDOW)
}

#[tauri::command]
fn close_squad_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, SQUAD_WINDOW)?;
    announce_squad_visibility(&app)
}

#[tauri::command]
fn close_plan_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, PLAN_WINDOW)?;
    announce_plan_visibility(&app)
}

/// Shows the plan overlay, or hides it. Called from the tray, and reachable
/// from the shortcut through the same path.
#[tauri::command]
fn toggle_plan_overlay(app: AppHandle) -> Result<(), String> {
    toggle_plan(&app)
}

/// Whether the plan overlay is on screen right now — asked once by the window
/// when it mounts, since it is created hidden long before anyone asks to see it.
#[tauri::command]
fn is_plan_overlay_visible(app: AppHandle) -> Result<bool, String> {
    window(&app, PLAN_WINDOW)?
        .is_visible()
        .map_err(|e| e.to_string())
}

/// Shows the squad overlay, or hides it. Called from the tray, and reachable
/// from the shortcut through the same path.
#[tauri::command]
fn toggle_squad_overlay(app: AppHandle) -> Result<(), String> {
    toggle_squad(&app)
}

/// Whether the squad overlay is on screen right now.
///
/// Asked once by the window when it mounts: it is created hidden at startup, so
/// its React tree is running long before anyone asks to see it, and the
/// visibility event alone would leave it guessing until the first toggle.
#[tauri::command]
fn is_squad_overlay_visible(app: AppHandle) -> Result<bool, String> {
    window(&app, SQUAD_WINDOW)?
        .is_visible()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn close_map_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, MAP_WINDOW)
}

#[tauri::command]
fn close_nps_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, NPS_WINDOW)
}

#[tauri::command]
fn close_radar_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, RADAR_WINDOW)
}

#[tauri::command]
fn close_halo_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, HALO_WINDOW)
}

#[tauri::command]
fn close_jobs_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, JOBS_WINDOW)
}

#[tauri::command]
fn close_chat_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, CHAT_WINDOW)
}

/// Opens the microphone for Nexus Chat (see `voice.rs`), for the calling
/// window, and returns once it is open. Does nothing when that window already
/// has it open — the talk shortcut opens it before the page asks.
#[tauri::command]
async fn voice_start(window: tauri::Window) -> Result<(), String> {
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
async fn voice_stop(window: tauri::Window) -> Result<tauri::ipc::Response, String> {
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
async fn voice_log(message: String) {
    let line: String = message.chars().take(300).collect();
    log(format_args!("voice: {}", line.escape_debug()));
}

/// Closes the calling window's microphone, keeping nothing.
#[tauri::command]
fn voice_cancel(window: tauri::Window) {
    #[cfg(windows)]
    voice::cancel(window.label());
    #[cfg(not(windows))]
    let _ = window;
}

/// Plays a chunk of an answer read aloud (a WAV, sent as raw bytes) and
/// returns when it is over — or cut off by `voice_stop_playback`. The page's
/// reading comes in the `Speech-Generation` header.
#[tauri::command]
async fn voice_play(window: tauri::Window, request: tauri::ipc::Request<'_>) -> Result<(), String> {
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
fn voice_stop_playback(window: tauri::Window, generation: u64) {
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
async fn voice_input_devices() -> Result<Vec<InputDevice>, String> {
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
fn voice_set_input_device(id: Option<String>) {
    #[cfg(windows)]
    voice::set_input_device(id);
    #[cfg(not(windows))]
    let _ = id;
}

/// Brings the map overlay up — shown, never hidden.
///
/// Called by the pin button on a place's page, which promises to show the map:
/// a toggle there would put the window away for whoever already had it open.
/// Putting it away is the shortcut's job, and the tray's.
///
/// No visibility event to go with it, unlike the squad and plan windows: this
/// one asks for a place once and keeps the answer. There is nothing running
/// here that a hidden window would have to be told to stop.
#[tauri::command]
fn open_map_overlay(app: AppHandle) -> Result<(), String> {
    show_window(&app, MAP_WINDOW)
}

/// Steps one overlay to its next mode, named by its window label. Called by
/// the button each of them carries.
#[tauri::command]
fn toggle_overlay_opacity(app: AppHandle, label: String) -> Result<(), String> {
    cycle_overlay_opacity(&app, &label)
}

/// Hands over the stored choice at startup, from the main window.
///
/// The same division as the shortcuts and the notification corner: this side
/// holds what is in force, the frontend owns the store and says what was saved.
#[tauri::command]
fn set_overlay_opacity(app: AppHandle, opacity: OverlayOpacity) -> Result<(), String> {
    *app.state::<OverlayOpacityState>()
        .0
        .lock()
        .map_err(|e| e.to_string())? = opacity;

    announce_overlay_opacity(&app, opacity)
}

/// The mode the window asking is drawing in.
///
/// Asked by each overlay as it mounts: they are created hidden at startup, so
/// their React trees run long before anyone opens them, and the event alone
/// would leave them showing the default until the first change.
#[tauri::command]
fn overlay_mode(app: AppHandle, label: String) -> Result<OverlayMode, String> {
    app.state::<OverlayOpacityState>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .get(&label)
        .ok_or_else(|| format!("{label} is not an overlay"))
}

/// Locks an overlay, or moves the unlock zone of one already locked.
///
/// Called by the lock button with its own rectangle, and again whenever that
/// rectangle moves — the header reflows when the window is resized. The window
/// is not made click-through here: the watcher does that on its next tick, from
/// where the cursor is, which right now is on the button that was just clicked.
#[tauri::command]
fn lock_overlay(app: AppHandle, label: String, zone: UnlockZone) -> Result<(), String> {
    lock(&app, &label, zone)
}

fn lock(app: &AppHandle, label: &str, zone: UnlockZone) -> Result<(), String> {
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
fn unlock_overlay(app: AppHandle, label: String) -> Result<(), String> {
    unlock(&app, &label)
}

fn unlock(app: &AppHandle, label: &str) -> Result<(), String> {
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
fn flip_all_overlay_locks(app: &AppHandle) -> Result<(), String> {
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
        let visible = window(app, label)?
            .is_visible()
            .map_err(|e| e.to_string())?;

        if visible {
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
fn is_overlay_locked(app: AppHandle, label: String) -> Result<bool, String> {
    Ok(app
        .state::<OverlayLocks>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .contains_key(&label))
}

/// Shows the cargo sheet overlay, or hides it. Called from the cargo screen
/// and from the capture import, neither of which knows its current state.
#[tauri::command]
fn toggle_cargo_overlay(app: AppHandle) -> Result<(), String> {
    toggle_overlay(&app, CARGO_WINDOW)
}

/// Opens a route in the main window, for the windows that have nowhere to show
/// the thing themselves: a notification the user clicked, a result picked in
/// the search palette.
///
/// Both are used while the main window is put away — that is the point of them
/// — so acting on one has to bring the window back first.
#[tauri::command]
fn open_main_route(app: AppHandle, route: String) -> Result<(), String> {
    show_main_window(&app)?;

    app.emit_to(MAIN_WINDOW, NAVIGATE_EVENT, route)
        .map_err(|e| e.to_string())
}

/// Drops the pending snapshot when the user abandons the selection.
#[tauri::command]
fn cancel_capture(app: AppHandle, state: State<CaptureState>) -> Result<(), String> {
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
async fn recognize_selection(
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
async fn recognize_image(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the image as raw bytes".to_string());
    };
    capture::recognize_image(bytes.clone()).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before anything else: a panic raised while the app is being built, or
    // later on the message loop, aborts the process without printing anywhere a
    // packaged build can show. This is what turns that into a log line.
    diagnostics::install_panic_logger();

    let app = tauri::Builder::default()
        // `store` persists the API base URL and the better-auth session token.
        .plugin(tauri_plugin_store::Builder::new().build())
        // `http` performs API calls from Rust, so requests to the Nexus Tools
        // API are not subject to the webview's CORS policy and we can attach
        // the session cookie ourselves.
        .plugin(tauri_plugin_http::init())
        // `opener` sends external links to the user's real browser.
        .plugin(tauri_plugin_opener::init())
        .manage(CaptureState::default())
        .manage(nps_screen::Tracking::default())
        .manage(radar_screen::Tracking::default())
        .manage(Shortcuts::default())
        .manage(ShortcutSupport::default())
        .manage(notifications::Notifications::default())
        .manage(OverlayOpacityState::default())
        .manage(OverlayLocks::default())
        .manage(event_feed::EventFeed::default())
        .manage(game_log::GameLog::default())
        .manage(telemetry::Telemetry::default())
        .manage(browser_auth::BrowserSignIn::default())
        .manage(native_labels::NativeLabelsState::default())
        .invoke_handler(tauri::generate_handler![
            open_search_overlay,
            set_shortcuts,
            close_search_overlay,
            close_notes_overlay,
            close_cargo_overlay,
            toggle_cargo_overlay,
            close_squad_overlay,
            toggle_squad_overlay,
            is_squad_overlay_visible,
            close_plan_overlay,
            toggle_plan_overlay,
            is_plan_overlay_visible,
            close_map_overlay,
            open_map_overlay,
            close_nps_overlay,
            close_radar_overlay,
            close_halo_overlay,
            close_jobs_overlay,
            close_chat_overlay,
            voice_start,
            voice_stop,
            voice_cancel,
            voice_log,
            voice_play,
            voice_stop_playback,
            voice_input_devices,
            voice_set_input_device,
            nps::nps_copy_command,
            nps_screen::nps_screen_configure,
            nps_calibrate,
            radar_screen::radar_screen_configure,
            radar_calibrate,
            capture_purpose,
            toggle_overlay_opacity,
            set_overlay_opacity,
            overlay_mode,
            lock_overlay,
            unlock_overlay,
            is_overlay_locked,
            open_main_route,
            cancel_capture,
            recognize_selection,
            recognize_image,
            radial_capture,
            radial_open_main,
            show_overlay,
            radial_toggle_lock,
            notifications::notify,
            notifications::notifications_ready,
            notifications::resize_notifications,
            notifications::hide_notifications,
            notifications::set_notification_corner,
            event_feed::feed_sync,
            event_feed::feed_set_squad,
            event_feed::feed_snapshot,
            event_feed::feed_status,
            game_log::game_log_sync,
            game_log::game_log_status,
            telemetry::telemetry_sync,
            telemetry::telemetry_status,
            telemetry::telemetry_actions,
            telemetry::telemetry_trigger,
            telemetry::telemetry_activation,
            telemetry::telemetry_enable_in_game,
            telemetry::telemetry_enable_env,
            screenshots::latest_screenshot,
            browser_auth::browser_sign_in,
            browser_auth::cancel_browser_sign_in,
            native_labels::set_native_labels,
            native_labels::app_locale,
        ])
        .on_window_event(|window, event| {
            // Dismiss the search palette when it loses focus, the way a command
            // palette does — otherwise an always-on-top window stays in the
            // user's face after they click elsewhere. The notes overlay is
            // deliberately excluded: it is there to stay readable while the
            // user is doing something else.
            if window.label() == OVERLAY_WINDOW {
                if let WindowEvent::Focused(false) = event {
                    let _ = window.hide();
                }
            }

            // Closing the main window puts it away rather than destroying it:
            // the app goes on running behind its tray icon, and the icon has to
            // have something left to open. Quitting is the tray's own item.
            if window.label() == MAIN_WINDOW {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            // Everything logged from here on lands next to the app's data
            // rather than in the process-wide fallback.
            diagnostics::init(app.handle());
            log(format!("Nexus App {} started", app.package_info().version));

            // Says the app is running, and gives a way in that does not depend
            // on a combination the system may have refused. Not fatal either:
            // a tray the system will not take is no reason to deny the app.
            if let Err(error) = tray::install(app.handle()) {
                log(format!("tray icon unavailable: {error}"));
            }

            // Registered here rather than on the builder, and fallibly: the
            // updater parses its own configuration when it starts, and a
            // configuration it refuses would otherwise take the whole launch
            // down with it. Losing the update check is no reason to deny the
            // user the app — the same rule the global shortcuts follow below.
            if let Err(error) = app
                .handle()
                .plugin(tauri_plugin_updater::Builder::new().build())
            {
                log(format!("updates unavailable: {error}"));
            }

            // Reads the keyboard whatever has focus, which is what makes the
            // shortcuts work with a game in the foreground. Started before the
            // combinations are applied: it is what they are handed to.
            #[cfg(windows)]
            hotkeys::start(app.handle().clone());

            // Bound from Rust rather than the frontend so the shortcuts keep
            // working while the app is minimised, which is the point.
            //
            // Nothing here may abort the launch. Both the plugin and the
            // individual combinations depend on what the rest of the system
            // has already claimed, and losing a shortcut is no reason to deny
            // the user the app — Settings can rebind them.
            let plugin = tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    let action = app.state::<Shortcuts>().0.lock().ok().and_then(|bound| {
                        bound
                            .iter()
                            .find(|(_, candidate)| candidate == shortcut)
                            .map(|(action, _)| *action)
                    });

                    // The radial menu is held: up on the key going down, gone
                    // on the key going up.
                    if action == Some(Action::Radial) {
                        match event.state {
                            ShortcutState::Pressed => {
                                if let Err(error) = radial::press(app) {
                                    log(format!("radial menu failed: {error}"));
                                }
                            }
                            ShortcutState::Released => radial::release(app),
                        }
                        return;
                    }

                    // Talking to the chat is held too: the microphone is open
                    // while the keys are down.
                    if action == Some(Action::Talk) {
                        match event.state {
                            ShortcutState::Pressed => {
                                if let Err(error) = talk::press(app) {
                                    log(format!("talk failed: {error}"));
                                }
                            }
                            ShortcutState::Released => talk::release(app),
                        }
                        return;
                    }

                    // Both edges are reported; act on the key going down.
                    if event.state != ShortcutState::Pressed {
                        return;
                    }

                    if let Some(action) = action {
                        trigger(app, action, "hotkey");
                    }
                })
                .build();

            match app.handle().plugin(plugin) {
                // The frontend replaces these with the stored combinations once
                // the main window has read the settings store.
                Ok(()) => app.state::<ShortcutSupport>().mark_available(),
                // `ShortcutSupport` stays false, so `apply_shortcuts` leaves the
                // system-wide registration alone instead of asking the plugin
                // — which is not there — and taking the process down with it.
                Err(error) => log(format!("global shortcuts unavailable: {error}")),
            }

            apply_shortcuts(app.handle(), &ShortcutSettings::default());

            // Sleeps until an overlay is locked, then keeps its unlock button
            // reachable through a window that otherwise ignores the mouse.
            watch_overlay_locks(app.handle().clone());

            // Follows the session: one stream to the API for the whole app,
            // opened once a window reports a session and closed on sign-out.
            event_feed::install(app.handle());

            // Watches the clipboard for the game's `/showlocation` answer,
            // while the NPS window is on screen.
            nps::install(app.handle());
            // Reads the game's debug lines off the screen, when the player
            // has asked for it.
            nps_screen::install(app.handle());
            radar_screen::install(app.handle());

            Ok(())
        })
        .build(tauri::generate_context!());

    match app {
        Ok(app) => app.run(|_, _| {}),
        // The app was never built, so this goes to the fallback log directory:
        // on Windows the process would otherwise vanish without a trace,
        // release builds having no console to print to.
        Err(error) => {
            log(format!("Nexus App could not start: {error}"));
            std::process::exit(1);
        }
    }
}
