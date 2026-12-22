//! The windows: which there are, and how each is shown, hidden and told so.
//!
//! The commands the frontend opens and closes them with live here too.

use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder};

use crate::diagnostics::log;
use crate::event_feed;
use crate::nps::NPS_WINDOW;
use crate::radar_screen::RADAR_WINDOW;

/// Window labels declared in `tauri.conf.json`.
pub(crate) const MAIN_WINDOW: &str = "main";
pub(crate) const OVERLAY_WINDOW: &str = "overlay";
pub(crate) const CAPTURE_WINDOW: &str = "capture";
pub(crate) const NOTES_WINDOW: &str = "notes";
pub(crate) const CARGO_WINDOW: &str = "cargo";
pub(crate) const SQUAD_WINDOW: &str = "squad";
pub(crate) const PLAN_WINDOW: &str = "plan";

/// The map of a place, over the game.
///
/// `map` and not `plan`: the site calls a surveyed place a *plan*, but that
/// word is taken here by the squad's flight plan — a canvas of strokes, not an
/// image. The label stays English like its neighbours; the user reads
/// «Carte».
pub(crate) const MAP_WINDOW: &str = "map";

/// Nexus Chat: the site's assistant, over the game.
pub(crate) const CHAT_WINDOW: &str = "chat";

/// The Aaron Halo navigator: where to cut a quantum jump to land in a band.
pub(crate) const HALO_WINDOW: &str = "halo";

/// My Job Board contracts: what I am engaged on, and the patrol in progress.
pub(crate) const JOBS_WINDOW: &str = "jobs";
pub(crate) const NOTIFICATIONS_WINDOW: &str = "notifications";

/// The large, centred notifications: what is asked of the whole squad.
pub(crate) const BANNERS_WINDOW: &str = "banners";

/// Asks the main window to navigate to a route.
pub(crate) const NAVIGATE_EVENT: &str = "main://navigate";

/// Tells the squad overlay whether it is on screen, carrying a boolean.
///
/// The squad itself now arrives over the event stream `event_feed` holds,
/// whatever is on screen; what the overlay still does with this is tell the
/// user whether the window is live, and what `event_feed` does with it is
/// limit its polling fallback — against a server without a stream — to the
/// time the window is up. Only this side knows which, since a hidden window
/// and an unfocused one look the same from the webview.
pub(crate) const SQUAD_VISIBILITY_EVENT: &str = "squad://visibility";

/// Told to the plan window for the reason the squad window is told: it pulls
/// the drawing of the phase on screen, and a hidden window has no business
/// asking for strokes nobody is looking at. Losing focus is not the same as
/// being hidden, and over a game this window is always out of focus.
pub(crate) const PLAN_VISIBILITY_EVENT: &str = "plan://visibility";

/// Tells one window it has just been put on screen, or taken off it.
///
/// A webview cannot work it out: hidden or merely behind the game, it looks the
/// same from inside. The overlays that read the site at intervals stop while
/// they are hidden (`src/hooks/use-window-visible.ts`).
pub(crate) const WINDOW_VISIBILITY_EVENT: &str = "window://visibility";

pub(crate) fn window(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    app.get_webview_window(label)
        .ok_or_else(|| format!("window `{label}` does not exist"))
}

/// Whether a window is on screen. One nobody has opened yet is not.
pub(crate) fn is_on_screen(app: &AppHandle, label: &str) -> Result<bool, String> {
    match app.get_webview_window(label) {
        Some(window) => window.is_visible().map_err(|e| e.to_string()),
        None => Ok(false),
    }
}

/// The windows being created right now, so that a shortcut pressed twice does
/// not create the same one twice.
#[derive(Default)]
pub(crate) struct Opening(Mutex<Vec<String>>);

/// How long a new window may take to load its page before it is shown anyway.
const PAGE_LOAD_LIMIT: Duration = Duration::from_secs(5);

/// Shows a window and focuses it, creating it first if nobody has opened it
/// yet. Focus matters here: the shortcuts fire while another application owns
/// the foreground.
///
/// The overlays marked `"create": false` in `tauri.conf.json` start this way:
/// each window is a whole webview, and most sessions never open them all. Those
/// that must hear or answer something before being opened are still created at
/// startup: the squad (the radial menu asks it), the NPS (« Marquer ma
/// position »), the chat (its microphone shortcut), the search and the capture.
pub(crate) fn show_window(app: &AppHandle, label: &str) -> Result<(), String> {
    // Its page is still loading: the thread creating it shows it once it has.
    // Shown from here too, it would flash, or come back after being closed.
    if is_opening(app, label)? {
        return Ok(());
    }

    match app.get_webview_window(label) {
        Some(window) => bring_up(&window),
        None => open_new(app, label),
    }
}

fn is_opening(app: &AppHandle, label: &str) -> Result<bool, String> {
    let state = app.state::<Opening>();
    let opening = state.0.lock().map_err(|e| e.to_string())?;
    Ok(opening.iter().any(|other| other == label))
}

fn bring_up(window: &WebviewWindow) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())?;
    announce_visibility(window, true);
    window.set_focus().map_err(|e| e.to_string())
}

/// Creates a window, then brings it up once its page has loaded — its
/// background is opaque until then, and would flash over the game.
///
/// On a thread of its own: created from a command or an event handler, both on
/// the main thread, a window deadlocks on Windows (WebView2 needs that thread).
fn open_new(app: &AppHandle, label: &str) -> Result<(), String> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == label)
        .cloned()
        .ok_or_else(|| format!("window `{label}` is not declared"))?;

    {
        let state = app.state::<Opening>();
        let mut opening = state.0.lock().map_err(|e| e.to_string())?;
        if opening.contains(&config.label) {
            return Ok(());
        }
        opening.push(config.label.clone());
    }

    let app = app.clone();
    std::thread::spawn(move || {
        let label = &config.label;
        if let Err(error) = create(&app, &config).and_then(|window| bring_up(&window)) {
            log(format!("cannot open `{label}`: {error}"));
        }
        if let Ok(mut opening) = app.state::<Opening>().0.lock() {
            opening.retain(|other| other != label);
        }
        // The callers announced it while it did not exist yet.
        let announced = match label.as_str() {
            SQUAD_WINDOW => announce_squad_visibility(&app),
            PLAN_WINDOW => announce_plan_visibility(&app),
            _ => Ok(()),
        };
        if let Err(error) = announced {
            log(format!("cannot tell `{label}` that it is open: {error}"));
        }
    });

    Ok(())
}

fn create(
    app: &AppHandle,
    config: &tauri::utils::config::WindowConfig,
) -> Result<WebviewWindow, String> {
    let (loaded, wait) = mpsc::channel();

    let window = WebviewWindowBuilder::from_config(app, config)
        .map_err(|e| e.to_string())?
        .on_page_load(move |_, payload| {
            if payload.event() == PageLoadEvent::Finished {
                let _ = loaded.send(());
            }
        })
        .build()
        .map_err(|e| e.to_string())?;

    if wait.recv_timeout(PAGE_LOAD_LIMIT).is_err() {
        log(format!("`{}` is slow to load, shown anyway", config.label));
    }

    Ok(window)
}

/// Tells a window whether it is on screen. Not fatal: at worst it goes on
/// reading the site as it did before.
pub(crate) fn announce_visibility(window: &WebviewWindow, visible: bool) {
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

pub(crate) fn hide_window(app: &AppHandle, label: &str) -> Result<(), String> {
    match app.get_webview_window(label) {
        Some(window) => hide(&window),
        // Never opened: there is nothing to put away.
        None => Ok(()),
    }
}

/// Puts a window away, even one brought up behind Tauri's back.
///
/// `hide()` only calls `ShowWindow` when the state Tauri keeps of the window
/// changes. The talk shortcut shows the chat overlay without the focus,
/// straight through `ShowWindow` (`talk.rs`), which Tauri never hears about:
/// it still holds the window for hidden, so its `hide()` did nothing and the
/// overlay stayed on screen — its close button, Escape and its shortcut all
/// went through here. Hiding it natively as well gets it off in every case.
pub(crate) fn hide(window: &WebviewWindow) -> Result<(), String> {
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
pub(crate) fn toggle_notes_overlay(app: &AppHandle) -> Result<(), String> {
    toggle_overlay(app, NOTES_WINDOW)
}

/// Shows an overlay, or hides it if it is already up.
///
/// Unlike the search palette, these windows stay open until they are dismissed
/// explicitly — the point is to keep them readable while playing — so the
/// shortcut has to be able to put them away again.
pub(crate) fn toggle_overlay(app: &AppHandle, label: &str) -> Result<(), String> {
    if is_on_screen(app, label)? {
        return hide_window(app, label);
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
pub(crate) fn toggle_squad(app: &AppHandle) -> Result<(), String> {
    toggle_overlay(app, SQUAD_WINDOW)?;
    announce_squad_visibility(app)
}

/// The plan overlay, shown or hidden — and told which, for the same reason the
/// squad overlay is: it pulls the drawing while it is up and must stop when it
/// is not.
pub(crate) fn toggle_plan(app: &AppHandle) -> Result<(), String> {
    toggle_overlay(app, PLAN_WINDOW)?;
    announce_plan_visibility(app)
}

pub(crate) fn announce_squad_visibility(app: &AppHandle) -> Result<(), String> {
    let visible = is_on_screen(app, SQUAD_WINDOW)?;

    event_feed::set_squad_visible(app, visible);

    app.emit_to(SQUAD_WINDOW, SQUAD_VISIBILITY_EVENT, visible)
        .map_err(|e| e.to_string())
}

pub(crate) fn announce_plan_visibility(app: &AppHandle) -> Result<(), String> {
    let visible = is_on_screen(app, PLAN_WINDOW)?;

    app.emit_to(PLAN_WINDOW, PLAN_VISIBILITY_EVENT, visible)
        .map_err(|e| e.to_string())
}

/// Brings an overlay up — shown, never hidden — from a button of the main
/// window: the launch tiles of the home page and the menu's shortcuts. A
/// toggle there would put away a window that was already open, which is not
/// what a button labelled «open» promises.
#[tauri::command]
pub(crate) fn show_overlay(app: AppHandle, label: String) -> Result<(), String> {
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

/// Brings the main window back from the radial menu, wherever it was put away.
#[tauri::command]
pub(crate) fn radial_open_main(app: AppHandle) -> Result<(), String> {
    show_main_window(&app)
}

#[tauri::command]
pub(crate) fn open_search_overlay(app: AppHandle) -> Result<(), String> {
    show_window(&app, OVERLAY_WINDOW)
}

#[tauri::command]
pub(crate) fn close_search_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, OVERLAY_WINDOW)
}

#[tauri::command]
pub(crate) fn close_notes_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, NOTES_WINDOW)
}

#[tauri::command]
pub(crate) fn close_cargo_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, CARGO_WINDOW)
}

#[tauri::command]
pub(crate) fn close_squad_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, SQUAD_WINDOW)?;
    announce_squad_visibility(&app)
}

#[tauri::command]
pub(crate) fn close_plan_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, PLAN_WINDOW)?;
    announce_plan_visibility(&app)
}

/// Shows the plan overlay, or hides it. Called from the tray, and reachable
/// from the shortcut through the same path.
#[tauri::command]
pub(crate) fn toggle_plan_overlay(app: AppHandle) -> Result<(), String> {
    toggle_plan(&app)
}

/// Whether the plan overlay is on screen right now — asked once by the window
/// when it mounts, since it is created hidden long before anyone asks to see it.
#[tauri::command]
pub(crate) fn is_plan_overlay_visible(app: AppHandle) -> Result<bool, String> {
    is_on_screen(&app, PLAN_WINDOW)
}

/// Shows the squad overlay, or hides it. Called from the tray, and reachable
/// from the shortcut through the same path.
#[tauri::command]
pub(crate) fn toggle_squad_overlay(app: AppHandle) -> Result<(), String> {
    toggle_squad(&app)
}

/// Whether the squad overlay is on screen right now.
///
/// Asked once by the window when it mounts: it is created hidden at startup, so
/// its React tree is running long before anyone asks to see it, and the
/// visibility event alone would leave it guessing until the first toggle.
#[tauri::command]
pub(crate) fn is_squad_overlay_visible(app: AppHandle) -> Result<bool, String> {
    is_on_screen(&app, SQUAD_WINDOW)
}

#[tauri::command]
pub(crate) fn close_map_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, MAP_WINDOW)
}

#[tauri::command]
pub(crate) fn close_nps_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, NPS_WINDOW)
}

#[tauri::command]
pub(crate) fn close_radar_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, RADAR_WINDOW)
}

#[tauri::command]
pub(crate) fn close_halo_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, HALO_WINDOW)
}

#[tauri::command]
pub(crate) fn close_jobs_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, JOBS_WINDOW)
}

#[tauri::command]
pub(crate) fn close_chat_overlay(app: AppHandle) -> Result<(), String> {
    hide_window(&app, CHAT_WINDOW)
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
pub(crate) fn open_map_overlay(app: AppHandle) -> Result<(), String> {
    show_window(&app, MAP_WINDOW)
}

/// Shows the cargo sheet overlay, or hides it. Called from the cargo screen
/// and from the capture import, neither of which knows its current state.
#[tauri::command]
pub(crate) fn toggle_cargo_overlay(app: AppHandle) -> Result<(), String> {
    toggle_overlay(&app, CARGO_WINDOW)
}

/// Opens a route in the main window, for the windows that have nowhere to show
/// the thing themselves: a notification the user clicked, a result picked in
/// the search palette.
///
/// Both are used while the main window is put away — that is the point of them
/// — so acting on one has to bring the window back first.
#[tauri::command]
pub(crate) fn open_main_route(app: AppHandle, route: String) -> Result<(), String> {
    show_main_window(&app)?;

    app.emit_to(MAIN_WINDOW, NAVIGATE_EVENT, route)
        .map_err(|e| e.to_string())
}
