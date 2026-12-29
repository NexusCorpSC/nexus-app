//! The game's telemetry: the gRPC service Star Citizen opens on 127.0.0.1 when
//! the player turns on Game Telemetry in its options (Comms, FOIP, VR & Head
//! Tracking). Documented by RSI:
//! <https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry/>.
//!
//! The service streams the state of the player — vitals, balance, location,
//! tracked contract, the vehicle they sit in — about twenty times a second,
//! lists the actions it lets a client trigger, and triggers them. This module
//! holds the stream from Rust, so it lives as long as the app and not as long
//! as a window: it connects when the game opens the service, keeps the latest
//! frame, hands it to the windows a few times a second (`telemetry://frame`)
//! and each game event as it comes (`telemetry://event`), and waits for the
//! next game when this one closes.
//!
//! Every call carries the passphrase the game shows in its options, which the
//! player pastes in the settings. It is stored encrypted (`src/session.rs`)
//! and never handed back to a window. Refused, it is not tried again until the
//! player gives another or the game opens its service anew: the game throttles
//! wrong passphrases.
//!
//! Only the loopback address is ever dialled: the service is not encrypted.
//! What the frontend does with a frame stays on this computer, except the state
//! Nexus Chat reads for the player and their « éliminé » row in the squad.
//!
//! The schema is RSI's, in `proto/`, compiled by `build.rs`. It names the
//! player's location but gives no coordinates: the NPS still reads
//! `/showlocation` and `r_displayInfo`. The app never touches the game's files
//! to turn the service on.

use std::path::Path;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_store::StoreExt;
use tokio::sync::watch;
use tonic::metadata::{Ascii, MetadataValue};
use tonic::service::interceptor::InterceptedService;
use tonic::service::Interceptor;
use tonic::transport::{Channel, Endpoint};
use tonic::{Code, Request, Status as RpcStatus};

use crate::diagnostics::log;

#[allow(clippy::all, clippy::pedantic)]
pub mod proto {
    tonic::include_proto!("sc.game.telemetry.v1");
}

use proto::game_telemetry_service_client::GameTelemetryServiceClient;

/// The latest state, at most [`EMIT_INTERVAL`] apart.
const FRAME_EVENT: &str = "telemetry://frame";
/// One game event (death, respawn…), as soon as it arrives.
const GAME_EVENT: &str = "telemetry://event";
/// The connection changed.
const STATUS_EVENT: &str = "telemetry://status";

/// The port the game uses unless its log says otherwise.
pub const DEFAULT_PORT: u16 = 2942;

/// The game sends about twenty frames a second; the windows need far fewer.
const EMIT_INTERVAL: Duration = Duration::from_millis(250);
/// The first wait after a failed connection, doubled up to [`MAX_BACKOFF`].
const MIN_BACKOFF: Duration = Duration::from_secs(2);
const MAX_BACKOFF: Duration = Duration::from_secs(15);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const CALL_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a refused passphrase makes the game throttle every call.
const THROTTLE: Duration = Duration::from_secs(1);
/// TCP keepalive, as RSI's own client does it: it ends a link whose other end
/// is gone. A game that hangs with the link up is caught by the sequence
/// number of its frames (see [`Snapshot::absorb`]).
const KEEP_ALIVE_IDLE: Duration = Duration::from_secs(10);
const KEEP_ALIVE_INTERVAL: Duration = Duration::from_secs(2);
const KEEP_ALIVE_PROBES: u32 = 10;
/// The game events kept for a window that opens late.
const MAX_EVENTS: usize = 20;

/// The settings store the frontend owns. Mirrors `src/lib/settings.ts`.
const STORE_FILE: &str = "settings.json";
const KEY_ENABLED: &str = "telemetryEnabled";

/// The passphrase, sealed. Only Rust reads and writes it.
const KEY_PASSPHRASE: &str = "telemetryPassphrase";
/// The longest passphrase the game takes.
const MAX_PASSPHRASE: usize = 128;

/// The port the game said it opened, read from `Game.log`.
static PORT: AtomicU16 = AtomicU16::new(DEFAULT_PORT);

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Connection {
    /// Turned off in the settings.
    #[default]
    Disabled,
    /// The player has not given the game's passphrase yet.
    NeedsPassphrase,
    /// Nothing answers on the port: the game is closed, or its service off.
    Waiting,
    /// The game refused the passphrase: the player must paste the new one.
    Unauthorized,
    /// The game took the passphrase.
    Connected,
}

/// The latest frame, each part with when it came.
///
/// The game leaves out the parts that do not apply — no `vehicle` out of a
/// seat, no `actor` at the menu — so a part absent from a new frame is over.
/// The frontend also ages them (`src/lib/telemetry.ts`), for a game that
/// froze.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// The sequence number of the last frame.
    #[serde(skip)]
    sequence: Option<u64>,
    pub game: Option<Stamped<proto::GameFrame>>,
    pub actor: Option<Stamped<proto::ActorFrame>>,
    pub vehicle: Option<Stamped<proto::VehicleState>>,
    pub weapons: Option<Stamped<proto::WeaponsFrame>>,
    /// The tracked contract, which the game sends only when it changes.
    pub contract: Option<proto::ContractDetails>,
    pub events: Vec<GameEvent>,
}

impl Snapshot {
    /// Takes `frame` in; returns its game events.
    ///
    /// A frame with the number of the last one is the same frame sent again:
    /// the game is stuck. It is ignored, so that the parts go stale.
    fn absorb(
        &mut self,
        frame: proto::TelemetryStreamResponse,
        received_at: u64,
    ) -> Vec<GameEvent> {
        let sequence = frame.header.map(|header| header.sequence);
        if sequence.is_some() && sequence == self.sequence {
            return Vec::new();
        }
        self.sequence = sequence;

        let tracked = frame
            .actor
            .as_ref()
            .and_then(|actor| actor.state.as_ref())
            .and_then(|state| state.tracked_contract.as_ref())
            .filter(|contract| contract.revision != 0);
        match tracked {
            None => self.contract = None,
            // Sent once per revision: without it, the last one holds.
            Some(contract) => {
                if let Some(details) = &contract.details {
                    self.contract = Some(details.clone());
                }
            }
        }

        self.game = Stamped::new(received_at, frame.game);
        self.actor = Stamped::new(received_at, frame.actor);
        self.vehicle = Stamped::new(received_at, frame.vehicle.and_then(|part| part.state));
        self.weapons = Stamped::new(received_at, frame.weapons);

        let events: Vec<GameEvent> = frame
            .events
            .map(|events| events.events)
            .unwrap_or_default()
            .into_iter()
            .filter(|event| event.r#type != 0)
            .map(|event| GameEvent {
                kind: event.r#type,
                received_at,
            })
            .collect();
        self.events.extend(events.iter().cloned());
        let overflow = self.events.len().saturating_sub(MAX_EVENTS);
        self.events.drain(..overflow);
        events
    }

    /// The session is over: only the past events are still true.
    fn end_session(&mut self) {
        *self = Self {
            events: std::mem::take(&mut self.events),
            ..Self::default()
        };
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stamped<T> {
    /// Milliseconds since the Unix epoch.
    pub received_at: u64,
    pub data: T,
}

impl<T> Stamped<T> {
    fn new(received_at: u64, data: Option<T>) -> Option<Self> {
        data.map(|data| Self { received_at, data })
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameEvent {
    /// `proto::game_event::GameEventType`, as its number.
    pub kind: i32,
    pub received_at: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub connection: Connection,
    pub port: u16,
    /// Whether a passphrase is stored. The passphrase itself stays in Rust.
    pub has_passphrase: bool,
    pub snapshot: Snapshot,
}

#[derive(Default)]
struct Inner {
    connection: Connection,
    snapshot: Snapshot,
    /// The open channel, for the calls that are not the stream.
    link: Option<Link>,
    /// The actions the game lists, read when the connection opens.
    actions: Option<Vec<Action>>,
    running: Option<watch::Sender<bool>>,
    /// Bumped each time the stream is told to start over (port, settings).
    generation: u64,
}

#[derive(Default)]
pub struct Telemetry(Mutex<Inner>);

fn lock(app: &AppHandle) -> MutexGuard<'_, Inner> {
    let telemetry: &Telemetry = app.state::<Telemetry>().inner();
    telemetry
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

fn set_connection(app: &AppHandle, connection: Connection) {
    let changed = {
        let mut inner = lock(app);
        let changed = inner.connection != connection;
        inner.connection = connection;
        if connection != Connection::Connected {
            inner.link = None;
            inner.actions = None;
            inner.snapshot.end_session();
        }
        changed
    };
    if changed {
        log(format!("telemetry: {connection:?}"));
        let _ = app.emit(STATUS_EVENT, connection);
    }
}

/// `Game.log` says the game just opened its service on `port`: dial it now
/// rather than at the next try, unless it is already the one connected. A
/// passphrase refused before may be the right one for this game (`PTU` has its
/// own), so it gets one more try.
pub(crate) fn set_port(app: &AppHandle, port: u16) {
    let changed = PORT.swap(port, Ordering::Relaxed) != port;
    if changed {
        log(format!("telemetry: the game listens on port {port}"));
    }
    if changed || lock(app).connection != Connection::Connected {
        // The log has just been read: no need to read it again.
        restart(app, false, Duration::ZERO);
    }
}

/* ------------------------------------------------------------------ */
/* The passphrase                                                      */
/* ------------------------------------------------------------------ */

/// What the player pasted, as the game takes it: printable ASCII, without the
/// spaces around it, 128 characters at most. `Ok(None)` if there is nothing.
fn parse_passphrase(pasted: &str) -> Result<Option<String>, String> {
    let passphrase = pasted.trim();
    if passphrase.is_empty() {
        return Ok(None);
    }
    let printable = passphrase.bytes().all(|byte| (0x20..0x7f).contains(&byte));
    if !printable || passphrase.len() > MAX_PASSPHRASE {
        return Err("passphraseInvalid".to_string());
    }
    Ok(Some(passphrase.to_string()))
}

fn stored_passphrase(app: &AppHandle) -> Option<String> {
    let stored = app.get_store(STORE_FILE)?.get(KEY_PASSPHRASE)?;
    let passphrase = crate::session::open(stored.as_str()?)?;
    parse_passphrase(&passphrase).ok().flatten()
}

/// Sends the passphrase with every call. No `Debug`: it must not reach a log.
#[derive(Clone)]
struct Bearer(MetadataValue<Ascii>);

impl Bearer {
    fn new(passphrase: &str) -> Option<Self> {
        let mut value: MetadataValue<Ascii> = format!("Bearer {passphrase}").parse().ok()?;
        value.set_sensitive(true);
        Some(Self(value))
    }
}

impl Interceptor for Bearer {
    fn call(&mut self, mut request: Request<()>) -> Result<Request<()>, RpcStatus> {
        request
            .metadata_mut()
            .insert("authorization", self.0.clone());
        Ok(request)
    }
}

/// An open channel to the game, with the passphrase on every call.
type Link = InterceptedService<Channel, Bearer>;

/// Stores the passphrase the player pasted (empty: forgets it) and connects
/// with it.
#[tauri::command]
pub fn telemetry_set_passphrase(app: AppHandle, passphrase: String) -> Result<(), String> {
    let passphrase = parse_passphrase(&passphrase)?;
    let store = app.store(STORE_FILE).map_err(|error| error.to_string())?;
    match passphrase {
        Some(passphrase) => store.set(KEY_PASSPHRASE, crate::session::seal(&passphrase)?),
        None => {
            store.delete(KEY_PASSPHRASE);
        }
    }
    store.save().map_err(|error| error.to_string())?;
    // The game may still be throttling after the one it refused.
    let refused = lock(&app).connection == Connection::Unauthorized;
    restart(&app, true, if refused { THROTTLE } else { Duration::ZERO });
    Ok(())
}

/* ------------------------------------------------------------------ */
/* The stream                                                          */
/* ------------------------------------------------------------------ */

fn enabled(app: &AppHandle) -> bool {
    app.get_store(STORE_FILE)
        .and_then(|store| store.get(KEY_ENABLED))
        .and_then(|value| value.as_bool())
        .unwrap_or(true)
}

/// Makes the running stream match the settings. Idempotent.
pub(crate) fn sync(app: &AppHandle) {
    let enabled = enabled(app);
    let running = lock(app).running.is_some();
    match (enabled, running) {
        (true, false) => restart(app, true, Duration::ZERO),
        (false, true) => stop(app),
        _ => {}
    }
}

fn stop(app: &AppHandle) {
    {
        let mut inner = lock(app);
        if let Some(cancel) = inner.running.take() {
            let _ = cancel.send(true);
        }
        // A task still connecting must not mark itself connected afterwards.
        inner.generation += 1;
    }
    set_connection(app, Connection::Disabled);
}

/// Starts the stream over, or starts it, if the settings want one. With
/// `read_log`, the port is first looked up in `Game.log`, off the main thread.
fn restart(app: &AppHandle, read_log: bool, delay: Duration) {
    if !enabled(app) {
        return;
    }
    let (generation, cancelled) = {
        let mut inner = lock(app);
        if let Some(cancel) = inner.running.take() {
            let _ = cancel.send(true);
        }
        inner.generation += 1;
        // What the previous connection knew is not this one's.
        inner.link = None;
        inner.actions = None;
        let (cancel, cancelled) = watch::channel(false);
        inner.running = Some(cancel);
        (inner.generation, cancelled)
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if read_log {
            let dir = crate::game_log::game_dir(&app);
            if let Ok(Some(port)) =
                tauri::async_runtime::spawn_blocking(move || port_from_log(&dir)).await
            {
                PORT.store(port, Ordering::Relaxed);
            }
        }
        tokio::time::sleep(delay).await;
        run(app, generation, cancelled).await;
    });
}

async fn run(app: AppHandle, generation: u64, mut cancelled: watch::Receiver<bool>) {
    let Some(bearer) = stored_passphrase(&app).and_then(|passphrase| Bearer::new(&passphrase))
    else {
        settle(&app, generation, Connection::NeedsPassphrase);
        return;
    };
    let mut backoff = MIN_BACKOFF;
    loop {
        if *cancelled.borrow() || lock(&app).generation != generation {
            return;
        }
        let port = PORT.load(Ordering::Relaxed);
        match stream_once(&app, port, &bearer, generation, &mut cancelled).await {
            Ended::Cancelled => return,
            // The game was there: when it comes back, it is soon.
            Ended::Closed => backoff = MIN_BACKOFF,
            Ended::Unreachable => {}
            // Trying it again would only feed the game's throttle.
            Ended::Refused => {
                settle(&app, generation, Connection::Unauthorized);
                return;
            }
        }
        if !settle(&app, generation, Connection::Waiting) {
            return;
        }
        tokio::select! {
            _ = tokio::time::sleep(backoff) => {}
            _ = cancelled.changed() => return,
        }
        backoff = (backoff * 2).min(MAX_BACKOFF);
    }
}

/// Sets the connection if the stream of `generation` is still the current one.
fn settle(app: &AppHandle, generation: u64, connection: Connection) -> bool {
    if lock(app).generation != generation {
        return false;
    }
    set_connection(app, connection);
    true
}

#[derive(Debug, PartialEq, Eq)]
enum Ended {
    Cancelled,
    /// The stream was open, then ended.
    Closed,
    /// Nothing answered, or the game is not ready to.
    Unreachable,
    /// The game does not take the passphrase.
    Refused,
}

fn endpoint(port: u16) -> Endpoint {
    Endpoint::from_shared(format!("http://127.0.0.1:{port}"))
        .expect("a loopback address is a valid URI")
        .connect_timeout(CONNECT_TIMEOUT)
        .tcp_keepalive(Some(KEEP_ALIVE_IDLE))
        .tcp_keepalive_interval(Some(KEEP_ALIVE_INTERVAL))
        .tcp_keepalive_retries(Some(KEEP_ALIVE_PROBES))
}

/// Connects and asks for the list of actions, which tells whether the game
/// takes the passphrase. The stream cannot: at the menu it may say nothing.
async fn open_link(port: u16, bearer: &Bearer) -> Result<(Link, Vec<Action>), Ended> {
    let channel = endpoint(port)
        .connect()
        .await
        .map_err(|_| Ended::Unreachable)?;
    let link = Link::new(channel, bearer.clone());
    match list_actions(&link).await {
        Ok(actions) => Ok((link, actions)),
        Err(status) if status.code() == Code::Unauthenticated => Err(Ended::Refused),
        Err(status) => {
            log(format!("telemetry: refused: {status}"));
            Err(Ended::Unreachable)
        }
    }
}

async fn stream_once(
    app: &AppHandle,
    port: u16,
    bearer: &Bearer,
    generation: u64,
    cancelled: &mut watch::Receiver<bool>,
) -> Ended {
    // Bounded, and given up as soon as the stream is cancelled: a game that
    // takes the connection without answering would hold this task forever.
    let opened = tokio::select! {
        opened = tokio::time::timeout(CALL_TIMEOUT, open_link(port, bearer)) => opened,
        _ = cancelled.changed() => return Ended::Cancelled,
    };
    let (link, actions) = match opened {
        Ok(Ok(opened)) => opened,
        Ok(Err(ended)) => return ended,
        Err(_) => return Ended::Unreachable,
    };

    // Told to stop while connecting: this connection is not the current one.
    {
        let mut inner = lock(app);
        if inner.generation != generation || *cancelled.borrow() {
            return Ended::Cancelled;
        }
        inner.link = Some(link.clone());
        inner.actions = Some(actions);
    }
    set_connection(app, Connection::Connected);

    let mut client = GameTelemetryServiceClient::new(link);
    let opened = tokio::select! {
        opened = client.telemetry_stream(proto::TelemetryStreamRequest {}) => opened,
        _ = cancelled.changed() => return Ended::Cancelled,
    };
    let mut stream = match opened {
        Ok(response) => response.into_inner(),
        Err(status) => return ended_by(&status),
    };

    let mut last_emit: Option<Instant> = None;
    let mut pending = false;
    loop {
        let next = tokio::select! {
            next = stream.message() => next,
            _ = cancelled.changed() => return Ended::Cancelled,
            // A frame held back by the throttle goes out even if the game
            // stops sending.
            _ = tokio::time::sleep(EMIT_INTERVAL), if pending => {
                emit_frame(app);
                last_emit = Some(Instant::now());
                pending = false;
                continue;
            }
        };
        match next {
            Ok(Some(frame)) => {
                let events = lock(app).snapshot.absorb(frame, now_ms());
                for event in events {
                    let _ = app.emit(GAME_EVENT, &event);
                }
                if last_emit.is_none_or(|at| at.elapsed() >= EMIT_INTERVAL) {
                    emit_frame(app);
                    last_emit = Some(Instant::now());
                    pending = false;
                } else {
                    pending = true;
                }
            }
            Ok(None) => return Ended::Closed,
            Err(status) => return ended_by(&status),
        }
    }
}

/// Why the game ended the stream: it does so when the player makes a new
/// passphrase.
fn ended_by(status: &RpcStatus) -> Ended {
    log(format!("telemetry: stream ended: {status}"));
    if status.code() == Code::Unauthenticated {
        Ended::Refused
    } else {
        Ended::Closed
    }
}

fn emit_frame(app: &AppHandle) {
    let snapshot = lock(app).snapshot.clone();
    let _ = app.emit(FRAME_EVENT, &snapshot);
}

/// The port named by the last `GameTelemetryService` line of `Game.log`, for
/// a game that was already running when the app started (the log watcher
/// only reads what is written after it starts).
fn port_from_log(game_dir: &Path) -> Option<u16> {
    use std::io::Read;
    // The line comes early in a session; the start of the file is enough.
    const MAX_READ: u64 = 8 * 1024 * 1024;
    let file = std::fs::File::open(game_dir.join("Game.log")).ok()?;
    let mut text = Vec::new();
    file.take(MAX_READ).read_to_end(&mut text).ok()?;
    String::from_utf8_lossy(&text)
        .lines()
        .rev()
        .filter(|line| line.contains("GameTelemetryService"))
        .find_map(|line| match crate::game_log::parse_line(line) {
            Some(crate::game_log::LogEvent::TelemetryService { port }) => Some(port),
            _ => None,
        })
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub name: String,
    pub category: String,
    pub holdable: bool,
    /// Whether it needs a confirmation (see [`is_dangerous`]).
    pub dangerous: bool,
}

/// Actions that cannot be taken back, or that leave the ship or its crew
/// exposed: ejecting, self-destruct, cutting power, thrusters or shields,
/// weapons, spooling the quantum drive, the NAV master mode (it drops shields
/// and weapons), the landing gear (fatal on the pad), opening or
/// unlocking every door, G-safe and proximity assist off. Triggered only with
/// the player's confirmation, here and in Nexus Chat. The list is the game's
/// (PTU 5.0, build 13248297); a name it does not hold that looks like one of
/// the worst (eject, self-destruct, emergency…) is asked about too, since the
/// names change between patches.
/// Mirrors `isDangerousAction` in `src/lib/telemetry.ts`.
const DANGEROUS_ACTIONS: [&str; 25] = [
    "v_eject",
    "v_emergency_exit",
    "v_self_destruct",
    "v_power_set_off",
    "v_power_toggle",
    "v_power_set_thrusters_off",
    "v_power_toggle_thrusters",
    "v_power_set_shields_off",
    "v_power_toggle_shields",
    "v_toggle_qdrive_engagement",
    "v_retract_landing_system",
    "v_toggle_landing_system",
    "v_open_all_doors",
    "v_unlock_all_doors",
    "v_unlock_all_ports",
    "v_toggle_all_doors",
    "v_toggle_all_doorlocks",
    "v_toggle_all_portlocks",
    "v_ifcs_gsafe_off",
    "v_ifcs_toggle_gforce_safety",
    "v_ifcs_proximity_assist_off",
    "v_master_mode_set_nav",
    "v_master_mode_cycle",
    "v_power_set_weapons_off",
    "v_power_toggle_weapons",
];

pub fn is_dangerous(action: &str) -> bool {
    const WORDS: [&str; 6] = [
        "eject",
        "self_destruct",
        "selfdestruct",
        "emergency",
        "suicide",
        "jettison",
    ];
    let action = action.trim().to_ascii_lowercase();
    DANGEROUS_ACTIONS.contains(&action.as_str()) || WORDS.iter().any(|word| action.contains(word))
}

fn client(app: &AppHandle) -> Result<GameTelemetryServiceClient<Link>, String> {
    lock(app)
        .link
        .clone()
        .map(GameTelemetryServiceClient::new)
        .ok_or_else(|| "notConnected".to_string())
}

/// The actions the game lets a client trigger, by category.
async fn list_actions(link: &Link) -> Result<Vec<Action>, RpcStatus> {
    let mut request = Request::new(proto::ListTriggerableActionsRequest {});
    request.set_timeout(CALL_TIMEOUT);
    let mut actions: Vec<Action> = GameTelemetryServiceClient::new(link.clone())
        .list_triggerable_actions(request)
        .await?
        .into_inner()
        .actions
        .into_iter()
        .map(|action| Action {
            dangerous: is_dangerous(&action.action_name),
            name: action.action_name,
            category: action.category,
            holdable: action.holdable,
        })
        .collect();
    actions.sort_by(|a, b| {
        a.category
            .cmp(&b.category)
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(actions)
}

#[tauri::command]
pub fn telemetry_actions(app: AppHandle) -> Result<Vec<Action>, String> {
    lock(&app)
        .actions
        .clone()
        .ok_or_else(|| "notConnected".to_string())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerResult {
    /// `proto::TriggerGameActionStatus`, as its number.
    pub status: i32,
    pub message: String,
}

/// The longest hold the app asks for.
const MAX_HOLD_MS: u32 = 10_000;

/// Triggers `action` in the game. A dangerous one needs `confirmed`: the
/// frontend sets it only after the player said yes (`src/lib/telemetry.ts`).
#[tauri::command]
pub async fn telemetry_trigger(
    app: AppHandle,
    action: String,
    hold_ms: Option<u32>,
    confirmed: bool,
) -> Result<TriggerResult, String> {
    if is_dangerous(&action) && !confirmed {
        return Err("confirmationRequired".to_string());
    }
    let mut client = client(&app)?;
    let mut request = tonic::Request::new(proto::TriggerGameActionRequest {
        action_name: action.clone(),
        hold_ms: hold_ms
            .filter(|hold| *hold > 0)
            .map(|hold| hold.min(MAX_HOLD_MS)),
    });
    // The game may answer only once the hold is over.
    request.set_timeout(
        CALL_TIMEOUT + Duration::from_millis(u64::from(hold_ms.unwrap_or(0).min(MAX_HOLD_MS))),
    );
    let response = client
        .trigger_game_action(request)
        .await
        .map_err(|status| {
            log(format!("telemetry: {action} not triggered: {status}"));
            "actionRefused".to_string()
        })?
        .into_inner();
    log(format!(
        "telemetry: triggered {action}: status {}",
        response.status
    ));
    Ok(TriggerResult {
        status: response.status,
        message: response.message,
    })
}

#[tauri::command]
pub fn telemetry_status(app: AppHandle) -> Status {
    let has_passphrase = stored_passphrase(&app).is_some();
    let inner = lock(&app);
    Status {
        connection: inner.connection,
        port: PORT.load(Ordering::Relaxed),
        has_passphrase,
        snapshot: inner.snapshot.clone(),
    }
}

/// The settings changed, or the main window just loaded them.
#[tauri::command]
pub fn telemetry_sync(app: AppHandle) {
    sync(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(sequence: u64) -> proto::TelemetryStreamResponse {
        proto::TelemetryStreamResponse {
            header: Some(proto::FrameHeader {
                sequence,
                game_time_unix_ms: 0,
            }),
            ..Default::default()
        }
    }

    fn tracking(
        sequence: u64,
        revision: u32,
        title: Option<&str>,
    ) -> proto::TelemetryStreamResponse {
        proto::TelemetryStreamResponse {
            actor: Some(proto::ActorFrame {
                state: Some(proto::ActorState {
                    tracked_contract: Some(proto::ActorContract {
                        revision,
                        details: title.map(|title| proto::ContractDetails {
                            title: title.into(),
                            ..Default::default()
                        }),
                    }),
                    ..Default::default()
                }),
                ..Default::default()
            }),
            ..frame(sequence)
        }
    }

    #[test]
    fn a_part_the_game_stops_sending_is_over() {
        let mut snapshot = Snapshot::default();
        let mut seated = frame(1);
        seated.vehicle = Some(proto::VehicleFrame {
            state: Some(proto::VehicleState::default()),
        });
        snapshot.absorb(seated, 10);
        assert!(snapshot.vehicle.is_some());
        snapshot.absorb(frame(2), 20);
        assert!(snapshot.vehicle.is_none());
    }

    #[test]
    fn a_frame_sent_again_changes_nothing() {
        let mut snapshot = Snapshot::default();
        let mut dead = frame(7);
        dead.game = Some(proto::GameFrame::default());
        dead.events = Some(proto::EventsFrame {
            events: vec![proto::GameEvent { r#type: 2 }],
        });
        assert_eq!(snapshot.absorb(dead.clone(), 10).len(), 1);
        assert!(snapshot.absorb(dead, 20).is_empty());
        assert_eq!(snapshot.events.len(), 1);
        assert_eq!(snapshot.game.unwrap().received_at, 10);
    }

    #[test]
    fn the_contract_is_kept_between_its_revisions() {
        let mut snapshot = Snapshot::default();
        let title = |snapshot: &Snapshot| snapshot.contract.as_ref().map(|c| c.title.clone());
        snapshot.absorb(tracking(1, 3, Some("Cargo Haul")), 0);
        snapshot.absorb(tracking(2, 3, None), 0);
        assert_eq!(title(&snapshot).as_deref(), Some("Cargo Haul"));
        snapshot.absorb(tracking(3, 4, Some("Bounty")), 0);
        assert_eq!(title(&snapshot).as_deref(), Some("Bounty"));
        snapshot.absorb(frame(4), 0);
        assert_eq!(title(&snapshot), None);
    }

    #[test]
    fn the_end_of_a_session_keeps_only_the_events() {
        let mut snapshot = Snapshot::default();
        let mut spawned = tracking(1, 1, Some("Cargo Haul"));
        spawned.events = Some(proto::EventsFrame {
            events: vec![proto::GameEvent { r#type: 1 }],
        });
        snapshot.absorb(spawned, 0);
        snapshot.end_session();
        assert!(snapshot.actor.is_none() && snapshot.contract.is_none());
        assert!(snapshot.sequence.is_none());
        assert_eq!(snapshot.events.len(), 1);
    }

    #[test]
    fn reads_a_pasted_passphrase() {
        assert_eq!(
            parse_passphrase("  pilot-vanguard-missile\n").unwrap(),
            Some("pilot-vanguard-missile".to_string())
        );
        assert_eq!(parse_passphrase(" \t ").unwrap(), None);
        assert!(parse_passphrase("pilot-v\u{e4}nguard").is_err());
        assert!(parse_passphrase(&"a".repeat(MAX_PASSPHRASE)).is_ok());
        assert!(parse_passphrase(&"a".repeat(MAX_PASSPHRASE + 1)).is_err());
    }

    #[test]
    fn every_call_carries_the_passphrase() {
        let request = Bearer::new("a b").unwrap().call(Request::new(())).unwrap();
        let sent = request.metadata().get("authorization").unwrap();
        assert_eq!(sent.to_str().unwrap(), "Bearer a b");
        assert!(sent.is_sensitive());
    }

    #[test]
    fn a_new_passphrase_in_the_game_ends_the_stream_for_good() {
        assert_eq!(
            ended_by(&RpcStatus::unauthenticated("new passphrase")),
            Ended::Refused
        );
        assert_eq!(ended_by(&RpcStatus::unavailable("bye")), Ended::Closed);
    }

    #[test]
    fn spots_dangerous_actions() {
        assert!(is_dangerous("v_eject"));
        assert!(is_dangerous("v_self_destruct"));
        assert!(is_dangerous("v_emergency_exit_seat"));
        assert!(!is_dangerous("v_starmap"));
        assert!(!is_dangerous("toggle_flashlight"));
        assert!(!is_dangerous("v_deploy_landing_system"));
        assert!(is_dangerous("v_power_set_off"));
        assert!(is_dangerous("v_toggle_qdrive_engagement"));
        assert!(is_dangerous("v_unlock_all_doors"));
        assert!(!is_dangerous("v_lock_all_doors"));
        assert!(is_dangerous("v_master_mode_set_nav"));
        assert!(!is_dangerous("v_master_mode_set_scm"));
    }

    #[test]
    fn decodes_a_frame() {
        use prost::Message;
        let frame = proto::TelemetryStreamResponse {
            actor: Some(proto::ActorFrame {
                state: Some(proto::ActorState {
                    uec_balance: 125_000,
                    locomotion: proto::ActorLocomotionState::Seated as i32,
                    ..Default::default()
                }),
                ..Default::default()
            }),
            ..Default::default()
        };
        let bytes = frame.encode_to_vec();
        // Field 6 (actor), length-delimited.
        assert_eq!(bytes[0], (6 << 3) | 2);
        let decoded = proto::TelemetryStreamResponse::decode(bytes.as_slice()).unwrap();
        assert_eq!(decoded.actor.unwrap().state.unwrap().uec_balance, 125_000);
    }
}
