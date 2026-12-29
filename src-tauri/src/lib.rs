mod browser_auth;
mod capture;
mod clipboard;
mod diagnostics;
mod event_feed;
mod game_log;
#[cfg(windows)]
mod hotkeys;
mod locks;
mod native_labels;
mod notifications;
mod nps;
mod nps_screen;
mod opacity;
mod overlays;
mod radar_screen;
mod radial;
mod region;
mod screenshots;
mod session;
mod shortcuts;
mod store;
mod talk;
mod telemetry;
mod tray;
#[cfg(windows)]
mod voice;
mod voice_commands;

use tauri::{Manager, WindowEvent};
use tauri_plugin_global_shortcut::ShortcutState;

use diagnostics::log;
use locks::*;
use opacity::*;
use overlays::*;
use region::*;
use shortcuts::*;
use voice_commands::*;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before anything else: a panic raised while the app is being built, or
    // later on the message loop, aborts the process without printing anywhere a
    // packaged build can show. This is what turns that into a log line.
    diagnostics::install_panic_logger();

    #[cfg(windows)]
    if store::webview_missing() {
        return;
    }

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
        .manage(nps::Recent::default())
        .manage(nps_screen::Tracking::default())
        .manage(radar_screen::Tracking::default())
        .manage(Shortcuts::default())
        .manage(ShortcutSupport::default())
        .manage(notifications::Notifications::default())
        .manage(OverlayOpacityState::default())
        .manage(OverlayLocks::default())
        .manage(Opening::default())
        .manage(event_feed::EventFeed::default())
        .manage(game_log::GameLog::default())
        .manage(telemetry::Telemetry::default())
        .manage(browser_auth::BrowserSignIn::default())
        .manage(native_labels::NativeLabelsState::default())
        .invoke_handler(tauri::generate_handler![
            session::seal_session,
            session::open_session,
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
            nps::nps_recent_positions,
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
            telemetry::telemetry_set_passphrase,
            screenshots::latest_screenshot,
            browser_auth::browser_sign_in,
            browser_auth::cancel_browser_sign_in,
            native_labels::set_native_labels,
            native_labels::app_locale,
            store::is_store_install,
            store::open_store_updates,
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
            let package = store::package_name();
            log(format!(
                "Nexus App {} started{}",
                app.package_info().version,
                package
                    .as_ref()
                    .map(|name| format!(" from the package {name}"))
                    .unwrap_or_default()
            ));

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
            //
            // Left out of the Store version, which the Store updates.
            if package.is_none() {
                if let Err(error) = app
                    .handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())
                {
                    log(format!("updates unavailable: {error}"));
                }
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
