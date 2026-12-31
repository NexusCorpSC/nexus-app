import { invoke } from "@tauri-apps/api/core";
import { load, type Store } from "@tauri-apps/plugin-store";
import {
  DEFAULT_NOTIFICATION_CORNER,
  NOTIFICATION_CORNERS,
  type NotificationCorner,
} from "@/lib/notifications";
import {
  DEFAULT_OVERLAY_OPACITY,
  isOverlayMode,
  type OverlayLabel,
  type OverlayMode,
  type OverlayOpacity,
} from "@/lib/overlay-opacity";
import {
  DEFAULT_RAID_LAYOUT,
  isRaidColumns,
  type RaidLayout,
} from "@/lib/raid-layout";
import { detectSystemLocale, isLocale, type Locale } from "@/i18n/locale";
import { translator } from "@/i18n/translate";
import { EMPTY_NOTE, type Note, type PlacePosition } from "@/types/nexus";
import { isMarkerKind, type MarkerKind } from "@/types/markers";
import { isRadarContext, type RadarContext } from "@/lib/radar";
import {
  DEFAULT_APPEARANCE,
  DEFAULT_THEME,
  isChoosableTheme,
  isThemeId,
  type ActiveTheme,
  type Appearance,
} from "@/lib/themes";

/**
 * Persistent desktop settings, stored by the Tauri `store` plugin in the
 * app data directory (survives restarts).
 */

const STORE_FILE = "settings.json";

const KEY_API_BASE_URL = "apiBaseUrl";
const KEY_SESSION_COOKIE = "sessionCookie";
const KEY_SHORTCUT_SEARCH = "shortcutSearch";
const KEY_SHORTCUT_CAPTURE = "shortcutCapture";
const KEY_SHORTCUT_NOTES = "shortcutNotes";
const KEY_SHORTCUT_CARGO = "shortcutCargo";
const KEY_SHORTCUT_SQUAD = "shortcutSquad";
const KEY_SHORTCUT_PLAN = "shortcutPlan";
const KEY_SHORTCUT_MAP = "shortcutMap";
const KEY_SHORTCUT_NPS = "shortcutNps";
const KEY_SHORTCUT_CHAT = "shortcutChat";
const KEY_SHORTCUT_RADAR = "shortcutRadar";
const KEY_SHORTCUT_HALO = "shortcutHalo";
const KEY_SHORTCUT_JOBS = "shortcutJobs";
const KEY_SHORTCUT_TALK = "shortcutTalk";
const KEY_SHORTCUT_OPACITY = "shortcutOpacity";
const KEY_SHORTCUT_LOCK = "shortcutLock";
const KEY_SHORTCUT_RADIAL = "shortcutRadial";
const KEY_SHORTCUT_MARK = "shortcutMark";
const KEY_LOCAL_NOTE = "localNote";
const KEY_NOTIFICATION_CORNER = "notificationCorner";
const KEY_CARGO_SHEET = "cargoSheet";
const KEY_PINNED_MAP = "pinnedMap";
const KEY_NPS_DESTINATION = "npsDestination";
const KEY_NPS_SYSTEM = "npsSystem";
const KEY_NPS_SYSTEM_CHOICE = "npsSystemChoice";
const KEY_NPS_SCREEN = "npsScreen";
const KEY_MARKER_DEFAULTS = "markerDefaults";
const KEY_CARGO_SHIPS = "cargoShips";
const KEY_RADAR_SCREEN = "radarScreen";
const KEY_RADAR_SIGNATURES = "radarSignatures";
const KEY_RADAR_CONTEXT = "radarContext";
const KEY_HALO_DATA = "haloData";
const KEY_HALO_ROUTE = "haloRoute";
const KEY_OVERLAY_OPACITY = "overlayOpacity";
const KEY_RAID_LAYOUT = "raidLayout";
const KEY_GAME_LOG_DIR = "gameLogDir";
const KEY_GAME_LOG_ENABLED = "gameLogEnabled";
const KEY_TELEMETRY_ENABLED = "telemetryEnabled";
const KEY_SQUAD_AUTO_DOWN = "squadAutoDown";
const KEY_APPEARANCE = "appearance";
const KEY_ACTIVE_THEME = "activeTheme";
const KEY_CONTRIB_NOTIFICATIONS = "contribNotifications";
const KEY_CONTRIB_SINCE = "contribSince";
const KEY_ORDER_NOTIFICATIONS = "orderNotifications";
const KEY_ORDERS_SINCE = "ordersSince";
const KEY_REQUEST_NOTIFICATIONS = "requestNotifications";
const KEY_REQUESTS_SINCE = "requestsSince";
const KEY_JOB_NOTIFICATIONS = "jobNotifications";
const KEY_JOB_BOARD_SINCE = "jobBoardSince";
const KEY_JOB_PATROL = "jobPatrol";
const KEY_REFINING_NOTIFICATIONS = "refiningNotifications";
const KEY_REFINING_NOTIFIED = "refiningNotified";
const KEY_INVITE_NOTIFICATIONS = "inviteNotifications";
const KEY_INVITES_NOTIFIED = "invitesNotified";
const KEY_LOCALE = "locale";
const KEY_MICROPHONE = "microphone";

/** Production Nexus Tools instance. */
export const DEFAULT_API_BASE_URL = "https://tools.services.nexus";

/**
 * Hosts allowed by the `http` capability in `src-tauri/capabilities/default.json`.
 * Copied a third time in `src-tauri/src/event_feed.rs`, whose requests answer
 * to no capability: the three lists must say the same thing.
 */
export const ALLOWED_API_BASE_URLS = [
  "https://tools.services.nexus",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

let storePromise: Promise<Store> | null = null;

function getStore(): Promise<Store> {
  if (!storePromise) {
    storePromise = load(STORE_FILE, { autoSave: true });
  }
  return storePromise;
}

/**
 * The one store of the application, shared by every module that persists
 * something. Handing the handle out rather than opening a second one: two
 * handles on the same file each keep their own copy in memory, and the last
 * write would win over an unread change.
 */
export function getSettingsStore(): Promise<Store> {
  return getStore();
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function isAllowedBaseUrl(url: string): boolean {
  return ALLOWED_API_BASE_URLS.includes(normalizeBaseUrl(url));
}

/**
 * The stored value is re-validated against the allowlist on every read: a
 * hand-edited or corrupted store must not be able to point `openUrl` at an
 * arbitrary host (the `http` capability would already reject API calls).
 */
export async function getApiBaseUrl(): Promise<string> {
  const store = await getStore();
  const value = await store.get<string>(KEY_API_BASE_URL);

  if (!value || !isAllowedBaseUrl(value)) {
    return DEFAULT_API_BASE_URL;
  }

  return normalizeBaseUrl(value);
}

export async function setApiBaseUrl(url: string): Promise<void> {
  const store = await getStore();
  await store.set(KEY_API_BASE_URL, normalizeBaseUrl(url));
}

/**
 * Global shortcuts, written in the format the `global-shortcut` plugin parses:
 * modifiers then one key, e.g. `Ctrl+Shift+KeyB`. Key names match the DOM's
 * `KeyboardEvent.code`, so a recorded combination maps across as-is.
 */
export const DEFAULT_SHORTCUTS = {
  search: "Ctrl+Shift+KeyB",
  capture: "Ctrl+Shift+KeyS",
  notes: "Ctrl+Shift+KeyN",
  cargo: "Ctrl+Shift+KeyG",
  squad: "Ctrl+Shift+KeyE",
  plan: "Ctrl+Shift+KeyP",
  map: "Ctrl+Shift+KeyM",
  nps: "Ctrl+Shift+KeyK",
  chat: "Ctrl+Shift+KeyH",
  radar: "Ctrl+Shift+KeyR",
  // A for Aaron: H is the chat's.
  halo: "Ctrl+Shift+KeyA",
  // T for tâches: K is the NPS's, J the voice's.
  jobs: "Ctrl+Shift+KeyT",
  // Held, not pressed: the microphone is open while it is down.
  talk: "Ctrl+Shift+KeyJ",
  opacity: "Ctrl+Shift+KeyO",
  lock: "Ctrl+Shift+KeyL",
  // Held, not pressed: the radial menu stays up while it is down.
  radial: "Alt+KeyV",
  // Not M, which the map already holds: X marks the spot.
  mark: "Ctrl+Shift+KeyX",
} as const;

export type ShortcutAction = keyof typeof DEFAULT_SHORTCUTS;

export type Shortcuts = Record<ShortcutAction, string>;

export async function getShortcuts(): Promise<Shortcuts> {
  const store = await getStore();

  return {
    search:
      (await store.get<string>(KEY_SHORTCUT_SEARCH)) ??
      DEFAULT_SHORTCUTS.search,
    capture:
      (await store.get<string>(KEY_SHORTCUT_CAPTURE)) ??
      DEFAULT_SHORTCUTS.capture,
    notes:
      (await store.get<string>(KEY_SHORTCUT_NOTES)) ?? DEFAULT_SHORTCUTS.notes,
    cargo:
      (await store.get<string>(KEY_SHORTCUT_CARGO)) ?? DEFAULT_SHORTCUTS.cargo,
    squad:
      (await store.get<string>(KEY_SHORTCUT_SQUAD)) ?? DEFAULT_SHORTCUTS.squad,
    plan:
      (await store.get<string>(KEY_SHORTCUT_PLAN)) ?? DEFAULT_SHORTCUTS.plan,
    map: (await store.get<string>(KEY_SHORTCUT_MAP)) ?? DEFAULT_SHORTCUTS.map,
    nps: (await store.get<string>(KEY_SHORTCUT_NPS)) ?? DEFAULT_SHORTCUTS.nps,
    chat:
      (await store.get<string>(KEY_SHORTCUT_CHAT)) ?? DEFAULT_SHORTCUTS.chat,
    radar:
      (await store.get<string>(KEY_SHORTCUT_RADAR)) ?? DEFAULT_SHORTCUTS.radar,
    halo:
      (await store.get<string>(KEY_SHORTCUT_HALO)) ?? DEFAULT_SHORTCUTS.halo,
    jobs:
      (await store.get<string>(KEY_SHORTCUT_JOBS)) ?? DEFAULT_SHORTCUTS.jobs,
    talk:
      (await store.get<string>(KEY_SHORTCUT_TALK)) ?? DEFAULT_SHORTCUTS.talk,
    opacity:
      (await store.get<string>(KEY_SHORTCUT_OPACITY)) ??
      DEFAULT_SHORTCUTS.opacity,
    lock:
      (await store.get<string>(KEY_SHORTCUT_LOCK)) ?? DEFAULT_SHORTCUTS.lock,
    radial:
      (await store.get<string>(KEY_SHORTCUT_RADIAL)) ??
      DEFAULT_SHORTCUTS.radial,
    mark:
      (await store.get<string>(KEY_SHORTCUT_MARK)) ?? DEFAULT_SHORTCUTS.mark,
  };
}

export async function setShortcuts(shortcuts: Shortcuts): Promise<void> {
  const store = await getStore();
  await store.set(KEY_SHORTCUT_SEARCH, shortcuts.search);
  await store.set(KEY_SHORTCUT_CAPTURE, shortcuts.capture);
  await store.set(KEY_SHORTCUT_NOTES, shortcuts.notes);
  await store.set(KEY_SHORTCUT_CARGO, shortcuts.cargo);
  await store.set(KEY_SHORTCUT_SQUAD, shortcuts.squad);
  await store.set(KEY_SHORTCUT_PLAN, shortcuts.plan);
  await store.set(KEY_SHORTCUT_MAP, shortcuts.map);
  await store.set(KEY_SHORTCUT_NPS, shortcuts.nps);
  await store.set(KEY_SHORTCUT_CHAT, shortcuts.chat);
  await store.set(KEY_SHORTCUT_RADAR, shortcuts.radar);
  await store.set(KEY_SHORTCUT_HALO, shortcuts.halo);
  await store.set(KEY_SHORTCUT_JOBS, shortcuts.jobs);
  await store.set(KEY_SHORTCUT_TALK, shortcuts.talk);
  await store.set(KEY_SHORTCUT_OPACITY, shortcuts.opacity);
  await store.set(KEY_SHORTCUT_LOCK, shortcuts.lock);
  await store.set(KEY_SHORTCUT_RADIAL, shortcuts.radial);
  await store.set(KEY_SHORTCUT_MARK, shortcuts.mark);
}

/**
 * One stored mode, whatever version wrote it.
 *
 * The store used to hold a boolean per overlay — panel or not — before the
 * shaded mode came between the two. `true` was the panel and `false` the game
 * seen through, and they still are. Anything else is the window's own default.
 */
function storedMode(value: unknown, label: OverlayLabel): OverlayMode {
  if (isOverlayMode(value)) return value;
  if (value === true) return "opaque";
  if (value === false) return "clear";
  return DEFAULT_OVERLAY_OPACITY[label];
}

/**
 * How much each overlay lets through — the only durable copy of it. Rust holds
 * what is in force and is handed this at startup (`src/lib/overlay-opacity.ts`).
 *
 * Read field by field rather than as a whole so that a store written by an older
 * version, which knew nothing of this, still yields each window its own default
 * instead of one missing key costing them all.
 */
export async function getOverlayOpacity(): Promise<OverlayOpacity> {
  const store = await getStore();
  const stored =
    await store.get<Partial<Record<OverlayLabel, unknown>>>(
      KEY_OVERLAY_OPACITY,
    );

  return {
    notes: storedMode(stored?.notes, "notes"),
    cargo: storedMode(stored?.cargo, "cargo"),
    squad: storedMode(stored?.squad, "squad"),
    plan: storedMode(stored?.plan, "plan"),
    map: storedMode(stored?.map, "map"),
    nps: storedMode(stored?.nps, "nps"),
    chat: storedMode(stored?.chat, "chat"),
    radar: storedMode(stored?.radar, "radar"),
    halo: storedMode(stored?.halo, "halo"),
    jobs: storedMode(stored?.jobs, "jobs"),
  };
}

export async function setOverlayOpacity(
  opacity: OverlayOpacity,
): Promise<void> {
  const store = await getStore();
  await store.set(KEY_OVERLAY_OPACITY, opacity);
}

/**
 * How this player lays the raid out — columns, and the order of the squads.
 *
 * Personal by design (see `src/lib/raid-layout.ts`), so it is stored here and
 * never sent anywhere: two raiders watching the same fifteen people have no
 * reason to want the same arrangement.
 *
 * Re-validated field by field on read, like the API URL and the notification
 * corner: a hand-edited store must not hand the overlay a column count it
 * cannot lay out, and a stored order is treated as a preference over the real
 * roster rather than as the roster.
 */
export async function getRaidLayout(): Promise<RaidLayout> {
  const store = await getStore();
  const stored = await store.get<Partial<RaidLayout>>(KEY_RAID_LAYOUT);

  return {
    columns: isRaidColumns(stored?.columns)
      ? stored.columns
      : DEFAULT_RAID_LAYOUT.columns,
    raidId: typeof stored?.raidId === "string" ? stored.raidId : null,
    order: Array.isArray(stored?.order)
      ? stored.order.filter((id): id is string => typeof id === "string")
      : [],
  };
}

export async function setRaidLayout(layout: RaidLayout): Promise<void> {
  const store = await getStore();
  await store.set(KEY_RAID_LAYOUT, layout);
}

/**
 * The scratch pad kept for signed-out users. Signing in does not merge it into
 * the online note: the two live side by side, and whichever applies is decided
 * by the session (see `src/lib/notes.ts`).
 */
export async function getLocalNote(): Promise<Note> {
  const store = await getStore();
  return (await store.get<Note>(KEY_LOCAL_NOTE)) ?? EMPTY_NOTE;
}

export async function setLocalNote(content: string): Promise<Note> {
  const store = await getStore();
  const note: Note = { content, updatedAt: new Date().toISOString() };
  await store.set(KEY_LOCAL_NOTE, note);
  return note;
}

/**
 * The corner the notification overlay hangs from.
 *
 * Re-validated on read, like the API URL above: a hand-edited or corrupted
 * store must not leave Rust with a corner it cannot parse — it would refuse
 * every notification rather than just this setting.
 */
export async function getNotificationCorner(): Promise<NotificationCorner> {
  const store = await getStore();
  const value = await store.get<NotificationCorner>(KEY_NOTIFICATION_CORNER);

  return value && NOTIFICATION_CORNERS.includes(value)
    ? value
    : DEFAULT_NOTIFICATION_CORNER;
}

export async function setNotificationCorner(
  corner: NotificationCorner,
): Promise<void> {
  const store = await getStore();
  await store.set(KEY_NOTIFICATION_CORNER, corner);
}

/**
 * The microphone Nexus Chat listens to, by the id Rust gave it (`voice.rs`);
 * `null` is the system's default one.
 */
export async function getMicrophone(): Promise<string | null> {
  const store = await getStore();
  const value = await store.get<string>(KEY_MICROPHONE);
  return typeof value === "string" && value ? value : null;
}

export async function setMicrophone(id: string | null): Promise<void> {
  const store = await getStore();
  await store.set(KEY_MICROPHONE, id);
}

/**
 * Where Star Citizen writes its `Game.log`, and whether it is followed at all.
 * Read from Rust too (`src-tauri/src/game_log.rs`), which applies the same
 * defaults: the keys and the default folder are copied there.
 */
export type GameLogSettings = {
  /** The game's folder — the one holding `Game.log`, not the file itself. */
  dir: string;
  enabled: boolean;
};

/** Where the RSI launcher installs the live build unless told otherwise. */
export const DEFAULT_GAME_LOG_DIR =
  "C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE";

export async function getGameLogSettings(): Promise<GameLogSettings> {
  const store = await getStore();
  const dir = await store.get<unknown>(KEY_GAME_LOG_DIR);
  const enabled = await store.get<unknown>(KEY_GAME_LOG_ENABLED);

  return {
    dir:
      typeof dir === "string" && dir.trim() ? dir.trim() : DEFAULT_GAME_LOG_DIR,
    enabled: typeof enabled === "boolean" ? enabled : true,
  };
}

export async function setGameLogSettings(
  settings: GameLogSettings,
): Promise<void> {
  const store = await getStore();
  await store.set(KEY_GAME_LOG_DIR, settings.dir.trim());
  await store.set(KEY_GAME_LOG_ENABLED, settings.enabled);
}

/**
 * Whether the app listens to the game's telemetry service. Read from Rust too
 * (`src-tauri/src/telemetry.rs`), with the same default: on.
 */
export async function getTelemetryEnabled(): Promise<boolean> {
  const store = await getStore();
  const value = await store.get<unknown>(KEY_TELEMETRY_ENABLED);
  return typeof value === "boolean" ? value : true;
}

export async function setTelemetryEnabled(enabled: boolean): Promise<void> {
  const store = await getStore();
  await store.set(KEY_TELEMETRY_ENABLED, enabled);
}

/**
 * How the interface is themed (`src/lib/themes.ts`). Read field by field, so
 * that a store written by an older version yields the defaults it lacks.
 */
export async function getAppearance(): Promise<Appearance> {
  const store = await getStore();
  const stored = await store.get<Partial<Record<keyof Appearance, unknown>>>(
    KEY_APPEARANCE,
  );
  const flag = (key: "season" | "keepLastShip" | "anySeat" | "announce" | "effects") =>
    typeof stored?.[key] === "boolean"
      ? (stored[key] as boolean)
      : DEFAULT_APPEARANCE[key];
  return {
    mode:
      stored?.mode === "ship" || stored?.mode === "fixed"
        ? stored.mode
        : DEFAULT_APPEARANCE.mode,
    theme: isChoosableTheme(stored?.theme)
      ? stored.theme
      : DEFAULT_APPEARANCE.theme,
    season: flag("season"),
    keepLastShip: flag("keepLastShip"),
    anySeat: flag("anySeat"),
    announce: flag("announce"),
    effects: flag("effects"),
  };
}

export async function setAppearance(appearance: Appearance): Promise<void> {
  const store = await getStore();
  await store.set(KEY_APPEARANCE, appearance);
}

/**
 * The theme the main window last put in force, for an overlay that starts
 * after the broadcast it would otherwise have missed.
 */
export async function getActiveTheme(): Promise<ActiveTheme> {
  const store = await getStore();
  const stored = await store.get<Partial<Record<keyof ActiveTheme, unknown>>>(
    KEY_ACTIVE_THEME,
  );
  return {
    theme: isThemeId(stored?.theme) ? stored.theme : DEFAULT_THEME,
    effects: typeof stored?.effects === "boolean" ? stored.effects : true,
  };
}

export async function setActiveTheme(active: ActiveTheme): Promise<void> {
  const store = await getStore();
  await store.set(KEY_ACTIVE_THEME, active);
}

/**
 * Whether the game's telemetry marks the player «éliminé» in their squad when
 * they go down or die, and «actif» when they respawn. On unless turned off.
 */
export async function getSquadAutoDown(): Promise<boolean> {
  const store = await getStore();
  const value = await store.get<unknown>(KEY_SQUAD_AUTO_DOWN);
  return typeof value === "boolean" ? value : true;
}

export async function setSquadAutoDown(enabled: boolean): Promise<void> {
  const store = await getStore();
  await store.set(KEY_SQUAD_AUTO_DOWN, enabled);
}

/**
 * Whether a published contribution, one sent back for changes, an achievement
 * or a new level raises a notification. On unless turned off.
 */
export async function getContribNotifications(): Promise<boolean> {
  const store = await getStore();
  const value = await store.get<unknown>(KEY_CONTRIB_NOTIFICATIONS);
  return typeof value === "boolean" ? value : true;
}

export async function setContribNotifications(enabled: boolean): Promise<void> {
  const store = await getStore();
  await store.set(KEY_CONTRIB_NOTIFICATIONS, enabled);
}

/**
 * The site's clock at the last read of the contribution events, sent back as
 * `since`: kept across restarts so nothing is announced twice, or missed while
 * the app was closed.
 *
 * One mark per account and per instance: another player signing in on this
 * machine, or the same player on another instance, starts from their own
 * first read rather than from someone else's clock.
 */
async function accountInstanceKey(userId: string): Promise<string> {
  return `${await getApiBaseUrl()}|${userId}`;
}

export async function getContribSince(userId: string): Promise<string | null> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_CONTRIB_SINCE);
  if (!marks || typeof marks !== "object") return null;
  const value = (marks as Record<string, unknown>)[
    await accountInstanceKey(userId)
  ];
  return typeof value === "string" ? value : null;
}

export async function setContribSince(
  userId: string,
  since: string,
): Promise<void> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_CONTRIB_SINCE);
  await store.set(KEY_CONTRIB_SINCE, {
    // A mark from before this format was a bare string: it is dropped.
    ...(marks && typeof marks === "object" ? marks : {}),
    [await accountInstanceKey(userId)]: since,
  });
}

/**
 * Whether an order received by one of the reader's shops, or a step taken on
 * one of their orders, raises a notification. On unless turned off.
 */
export async function getOrderNotifications(): Promise<boolean> {
  const store = await getStore();
  const value = await store.get<unknown>(KEY_ORDER_NOTIFICATIONS);
  return typeof value === "boolean" ? value : true;
}

export async function setOrderNotifications(enabled: boolean): Promise<void> {
  const store = await getStore();
  await store.set(KEY_ORDER_NOTIFICATIONS, enabled);
}

/**
 * Whether a refining order reaching its end raises a notification. On unless
 * turned off.
 */
export async function getRefiningNotifications(): Promise<boolean> {
  const store = await getStore();
  const value = await store.get<unknown>(KEY_REFINING_NOTIFICATIONS);
  return typeof value === "boolean" ? value : true;
}

export async function setRefiningNotifications(
  enabled: boolean,
): Promise<void> {
  const store = await getStore();
  await store.set(KEY_REFINING_NOTIFICATIONS, enabled);
}

/**
 * The refining orders whose end was already told, one list per account and
 * per instance; null before the first read, which only sets it.
 */
export async function getRefiningNotified(
  userId: string,
): Promise<string[] | null> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_REFINING_NOTIFIED);
  if (!marks || typeof marks !== "object") return null;
  const value = (marks as Record<string, unknown>)[
    await accountInstanceKey(userId)
  ];
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === "string")
    : null;
}

export async function setRefiningNotified(
  userId: string,
  ids: string[],
): Promise<void> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_REFINING_NOTIFIED);
  await store.set(KEY_REFINING_NOTIFIED, {
    ...(marks && typeof marks === "object" ? marks : {}),
    [await accountInstanceKey(userId)]: ids,
  });
}

/**
 * The site's clock at the last read of the orders, sent back as `since`: one
 * mark per account and per instance, like the contribution events'.
 */
export async function getOrdersSince(userId: string): Promise<string | null> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_ORDERS_SINCE);
  if (!marks || typeof marks !== "object") return null;
  const value = (marks as Record<string, unknown>)[
    await accountInstanceKey(userId)
  ];
  return typeof value === "string" ? value : null;
}

export async function setOrdersSince(
  userId: string,
  since: string,
): Promise<void> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_ORDERS_SINCE);
  await store.set(KEY_ORDERS_SINCE, {
    ...(marks && typeof marks === "object" ? marks : {}),
    [await accountInstanceKey(userId)]: since,
  });
}

/**
 * Whether activity on the request board raises a notification: a request from
 * a friend or an organization, an offer, a message, a step on an offer. On
 * unless turned off. The site's own setting («Me prévenir des nouvelles
 * demandes») decides whether new requests are recorded at all.
 */
export async function getRequestNotifications(): Promise<boolean> {
  const store = await getStore();
  const value = await store.get<unknown>(KEY_REQUEST_NOTIFICATIONS);
  return typeof value === "boolean" ? value : true;
}

export async function setRequestNotifications(enabled: boolean): Promise<void> {
  const store = await getStore();
  await store.set(KEY_REQUEST_NOTIFICATIONS, enabled);
}

/** The site's clock at the last read of the requests, like the orders'. */
export async function getRequestsSince(userId: string): Promise<string | null> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_REQUESTS_SINCE);
  if (!marks || typeof marks !== "object") return null;
  const value = (marks as Record<string, unknown>)[
    await accountInstanceKey(userId)
  ];
  return typeof value === "string" ? value : null;
}

export async function setRequestsSince(
  userId: string,
  since: string,
): Promise<void> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_REQUESTS_SINCE);
  await store.set(KEY_REQUESTS_SINCE, {
    ...(marks && typeof marks === "object" ? marks : {}),
    [await accountInstanceKey(userId)]: since,
  });
}

/**
 * The cargo sheet, kept entirely on this machine: it is a scratch pad for a
 * haul in progress, not shared data. `null` means no sheet has been started.
 */
export async function getStoredCargoSheet(): Promise<unknown> {
  const store = await getStore();
  return (await store.get<unknown>(KEY_CARGO_SHEET)) ?? null;
}

export async function setStoredCargoSheet(sheet: unknown): Promise<void> {
  const store = await getStore();

  if (sheet === null) await store.delete(KEY_CARGO_SHEET);
  else await store.set(KEY_CARGO_SHEET, sheet);
}

/**
 * The place whose map the Carte overlay shows, kept as a slug.
 *
 * Stored rather than held in memory because the overlay is created once
 * and outlives any navigation: closing it and reopening it mid-drop should show
 * the same map, not an empty window.
 */
export async function getPinnedMap(): Promise<string | null> {
  const store = await getStore();
  return (await store.get<string>(KEY_PINNED_MAP)) ?? null;
}

export async function setPinnedMap(slug: string | null): Promise<void> {
  const store = await getStore();

  if (slug === null) await store.delete(KEY_PINNED_MAP);
  else await store.set(KEY_PINNED_MAP, slug);
}

/**
 * Where the NPS overlay guides to: a recorded place, by its slug, a point
 * typed in by hand, or one of the player's markers. Kept for the same reason
 * as the pinned map: the overlay outlives a hide and a show.
 */
export type NpsDestination =
  | { slug: string }
  | {
      point: {
        /** What the player called it, if anything. */
        name?: string;
        /** The star system whose frame the position is in, if known. */
        systemSlug?: string;
        position: PlacePosition;
      };
    }
  | {
      /**
       * Un marqueur, par son id, avec ce qu'il faut pour y guider encore s'il
       * disparaît de la liste : supprimé ailleurs, ou la liste pas encore lue.
       * Le marqueur tel que le site le donne passe devant cette copie.
       */
      marker: {
        id: string;
        name: string;
        systemSlug?: string;
        position: PlacePosition;
      };
    }
  | {
      /**
       * Un joueur en jeu, par son id : le NPS le suit à chaque relevé qu'il
       * envoie. La copie sert tant que la liste n'est pas lue, ou après
       * qu'il a cessé de partager : on va alors à sa dernière position.
       */
      player: {
        id: string;
        name: string;
        systemSlug?: string;
        position: PlacePosition;
        /** L'heure de ce relevé, ISO : la copie suit le joueur. */
        at?: string;
      };
    };

function isNpsDestination(value: unknown): value is NpsDestination {
  if (!value || typeof value !== "object") return false;
  if ("slug" in value) return typeof value.slug === "string";
  if ("marker" in value || "player" in value) {
    const kept = "marker" in value ? value.marker : value.player;
    if (!kept || typeof kept !== "object") return false;
    const { id, name, ...rest } = kept as {
      id?: unknown;
      name?: unknown;
    };
    return (
      typeof id === "string" && typeof name === "string" && isNpsPoint(rest)
    );
  }
  if (!("point" in value) || !value.point || typeof value.point !== "object") {
    return false;
  }
  const { name, ...rest } = value.point as { name?: unknown };
  return (name === undefined || typeof name === "string") && isNpsPoint(rest);
}

/** Un système facultatif et une position : le point et le marqueur en ont. */
function isNpsPoint(value: unknown): boolean {
  const { systemSlug, position } = value as {
    name?: unknown;
    systemSlug?: unknown;
    position?: Partial<Record<keyof PlacePosition, unknown>>;
  };
  const optionalString = (one: unknown) =>
    one === undefined || typeof one === "string";
  return (
    optionalString(systemSlug) &&
    !!position &&
    optionalString(position.body) &&
    [position.x, position.y, position.z].every(
      (one) => typeof one === "number" && Number.isFinite(one),
    )
  );
}

export async function getNpsDestination(): Promise<NpsDestination | null> {
  const store = await getStore();
  const stored = await store.get<unknown>(KEY_NPS_DESTINATION);
  // Before points could be typed in, only a slug was kept.
  if (typeof stored === "string") return { slug: stored };
  return isNpsDestination(stored) ? stored : null;
}

export async function setNpsDestination(
  destination: NpsDestination | null,
): Promise<void> {
  const store = await getStore();

  if (destination === null) await store.delete(KEY_NPS_DESTINATION);
  else await store.set(KEY_NPS_DESTINATION, destination);
}

/**
 * Ce que le formulaire d'un marqueur propose d'abord, et ce que le raccourci
 * prend sans rien demander : la dernière collection utilisée (`null` : « Sans
 * collection ») et la dernière catégorie.
 */
export type MarkerDefaults = {
  collectionId: string | null;
  kind: MarkerKind;
};

export const DEFAULT_MARKER_DEFAULTS: MarkerDefaults = {
  collectionId: null,
  kind: "ore",
};

export async function getMarkerDefaults(): Promise<MarkerDefaults> {
  const store = await getStore();
  const stored =
    await store.get<Partial<Record<keyof MarkerDefaults, unknown>>>(
      KEY_MARKER_DEFAULTS,
    );
  return {
    collectionId:
      typeof stored?.collectionId === "string" ? stored.collectionId : null,
    kind: isMarkerKind(stored?.kind)
      ? stored.kind
      : DEFAULT_MARKER_DEFAULTS.kind,
  };
}

export async function setMarkerDefaults(
  defaults: MarkerDefaults,
): Promise<void> {
  const store = await getStore();
  await store.set(KEY_MARKER_DEFAULTS, defaults);
}

/**
 * The star system the NPS last saw the player in. Out in space, far from any
 * body, a reading does not say which system it belongs to: this one is kept.
 */
export async function getNpsSystem(): Promise<string | null> {
  const store = await getStore();
  return (await store.get<string>(KEY_NPS_SYSTEM)) ?? null;
}

export async function setNpsSystem(slug: string): Promise<void> {
  const store = await getStore();
  await store.set(KEY_NPS_SYSTEM, slug);
}

/**
 * The star system the player said they are in, from the NPS overlay: it
 * outranks what the readings say until they go back to automatic (`null`).
 */
export async function getNpsSystemChoice(): Promise<string | null> {
  const store = await getStore();
  return (await store.get<string>(KEY_NPS_SYSTEM_CHOICE)) ?? null;
}

export async function setNpsSystemChoice(slug: string | null): Promise<void> {
  const store = await getStore();
  if (slug) await store.set(KEY_NPS_SYSTEM_CHOICE, slug);
  else await store.delete(KEY_NPS_SYSTEM_CHOICE);
}

/**
 * Where the game's debug lines (`r_displayInfo 1`) are on screen, as drawn
 * in the calibration: a box on one monitor, in fractions of it.
 */
export type NpsScreenRegion = {
  monitorX: number;
  monitorY: number;
  selection: { x: number; y: number; width: number; height: number };
};

/** The NPS following the player from those lines (`src-tauri/src/nps_screen.rs`). */
export type NpsScreenSettings = {
  enabled: boolean;
  intervalMs: number;
  region: NpsScreenRegion | null;
};

export const DEFAULT_NPS_SCREEN: NpsScreenSettings = {
  enabled: false,
  intervalMs: 1000,
  region: null,
};

export async function getNpsScreen(): Promise<NpsScreenSettings> {
  const store = await getStore();
  const stored = await store.get<Partial<NpsScreenSettings>>(KEY_NPS_SCREEN);
  return { ...DEFAULT_NPS_SCREEN, ...stored };
}

export async function setNpsScreen(settings: NpsScreenSettings): Promise<void> {
  const store = await getStore();
  await store.set(KEY_NPS_SCREEN, settings);
}

/**
 * Last known ship list from `/api/cargo-ships`. The only part of the cargo
 * sheet that comes from the network, hence the only part worth caching: with
 * it, the tool opens and works with no connection at all.
 */
export async function getCachedCargoShips(): Promise<unknown> {
  const store = await getStore();
  return (await store.get<unknown>(KEY_CARGO_SHIPS)) ?? null;
}

export async function setCachedCargoShips(ships: unknown): Promise<void> {
  const store = await getStore();
  await store.set(KEY_CARGO_SHIPS, ships);
}

/** The radar scanner reading the scan's signature (`src-tauri/src/radar_screen.rs`). */
export type RadarScreenSettings = {
  enabled: boolean;
  intervalMs: number;
  /** The box around the signature, as drawn in the calibration. */
  region: NpsScreenRegion | null;
};

export const DEFAULT_RADAR_SCREEN: RadarScreenSettings = {
  enabled: false,
  intervalMs: 1000,
  region: null,
};

export async function getRadarScreen(): Promise<RadarScreenSettings> {
  const store = await getStore();
  const stored =
    await store.get<Partial<RadarScreenSettings>>(KEY_RADAR_SCREEN);
  return { ...DEFAULT_RADAR_SCREEN, ...stored };
}

export async function setRadarScreen(
  settings: RadarScreenSettings,
): Promise<void> {
  const store = await getStore();
  await store.set(KEY_RADAR_SCREEN, settings);
}

/** Where the player scans, so what they can meet there comes first. */
export async function getRadarContext(): Promise<RadarContext> {
  const store = await getStore();
  const stored = await store.get<unknown>(KEY_RADAR_CONTEXT);
  return isRadarContext(stored) ? stored : "all";
}

export async function setRadarContext(context: RadarContext): Promise<void> {
  const store = await getStore();
  await store.set(KEY_RADAR_CONTEXT, context);
}

/**
 * Last known list from `/api/radar-signatures`, so the scanner identifies
 * what it reads with no connection.
 */
export async function getCachedRadarSignatures(): Promise<unknown> {
  const store = await getStore();
  return (await store.get<unknown>(KEY_RADAR_SIGNATURES)) ?? null;
}

export async function setCachedRadarSignatures(
  signatures: unknown,
): Promise<void> {
  const store = await getStore();
  await store.set(KEY_RADAR_SIGNATURES, signatures);
}

/** Turns `Ctrl+Shift+KeyB` into `Ctrl + Maj + B` for display (in French). */
export function formatShortcut(accelerator: string): string {
  const t = translator("Shortcuts");

  return accelerator
    .split("+")
    .map((token) => {
      switch (token) {
        case "Shift":
          return t("keys.shift");
        case "Super":
          return "Win";
        default:
          return token.replace(/^Key/, "").replace(/^Digit/, "");
      }
    })
    .join(" + ");
}

/**
 * What the store held last time, and the cookie it stands for: opening it is a
 * trip to Rust, and every request asks for the cookie.
 */
let openedSession: { stored: string; cookie: string } | null = null;

/**
 * The raw `Cookie` header value replayed on authenticated requests.
 * Captured from `Set-Cookie` when signing in, so we never have to guess
 * better-auth's cookie name (it is prefixed with `__Secure-` over HTTPS).
 *
 * The store only holds it encrypted for the Windows account
 * (`src-tauri/src/session.rs`). One written by an older version, in clear, is
 * encrypted the first time it is read.
 */
export async function getSessionCookie(): Promise<string | null> {
  const store = await getStore();
  const stored = await store.get<string>(KEY_SESSION_COOKIE);
  if (!stored) return null;
  if (openedSession?.stored === stored) return openedSession.cookie;

  const cookie = await invoke<string | null>("open_session", { stored });
  // Not remembered when it fails: Windows may answer the next time.
  if (cookie === null) return null;
  openedSession = { stored, cookie };

  if (cookie === stored) {
    const sealed = await sealSession(cookie);
    // Left alone if a sign-in or a sign-out went by in the meantime.
    if ((await store.get<string>(KEY_SESSION_COOKIE)) === stored) {
      await store.set(KEY_SESSION_COOKIE, sealed);
    }
  }
  return cookie;
}

export async function setSessionCookie(cookie: string | null): Promise<void> {
  const store = await getStore();
  if (cookie) {
    const sealed = await sealSession(cookie);
    openedSession = { stored: sealed, cookie };
    await store.set(KEY_SESSION_COOKIE, sealed);
  } else {
    await store.delete(KEY_SESSION_COOKIE);
  }
}

/** In clear rather than not at all: the player must still be able to sign in. */
async function sealSession(cookie: string): Promise<string> {
  try {
    return await invoke<string>("seal_session", { cookie });
  } catch (error) {
    console.error("cannot encrypt the session", error);
    return cookie;
  }
}

/**
 * The language of the app. On first launch, the system's own if the app
 * speaks it, French otherwise; written down at once, so it stays put even if
 * the system language changes later — only the settings change it.
 */
export async function getLocaleSetting(): Promise<Locale> {
  const store = await getStore();
  const value = await store.get<string>(KEY_LOCALE);
  if (isLocale(value)) return value;

  const detected = detectSystemLocale();
  await store.set(KEY_LOCALE, detected);
  return detected;
}

export async function setLocaleSetting(locale: Locale): Promise<void> {
  const store = await getStore();
  await store.set(KEY_LOCALE, locale);
}

/**
 * Whether an invitation — an event or a private place a player shared with
 * the reader — raises a notification. On unless turned off.
 */
export async function getInviteNotifications(): Promise<boolean> {
  const store = await getStore();
  const value = await store.get<unknown>(KEY_INVITE_NOTIFICATIONS);
  return typeof value === "boolean" ? value : true;
}

export async function setInviteNotifications(enabled: boolean): Promise<void> {
  const store = await getStore();
  await store.set(KEY_INVITE_NOTIFICATIONS, enabled);
}

/**
 * The invitations already notified, by id: one list per account and per
 * instance, like the refining orders'. `null` before the first read.
 */
export async function getInvitesNotified(
  userId: string,
): Promise<string[] | null> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_INVITES_NOTIFIED);
  if (!marks || typeof marks !== "object") return null;
  const value = (marks as Record<string, unknown>)[
    await accountInstanceKey(userId)
  ];
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === "string")
    : null;
}

export async function setInvitesNotified(
  userId: string,
  ids: string[],
): Promise<void> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_INVITES_NOTIFIED);
  await store.set(KEY_INVITES_NOTIFIED, {
    ...(marks && typeof marks === "object" ? marks : {}),
    [await accountInstanceKey(userId)]: ids,
  });
}

/** What the quantum navigation overlay was last set to. */
export type HaloRouteSettings = {
  from: string;
  /** `null`: the destination with the widest window into the band. */
  to: string | null;
  band: number;
  /** Its tab: a band of the Aaron Halo, or the NPS destination. */
  mode?: "band" | "point";
  /**
   * The departure towards the NPS destination: `me` (the NPS reading), a
   * beacon's slug, or `null` for the best pair of beacons.
   */
  pointFrom?: string | null;
};

export async function getHaloRoute(): Promise<Partial<HaloRouteSettings>> {
  const store = await getStore();
  const stored = await store.get<unknown>(KEY_HALO_ROUTE);
  if (!stored || typeof stored !== "object") return {};
  const { from, to, band, mode, pointFrom } = stored as Record<string, unknown>;
  return {
    ...(typeof from === "string" ? { from } : {}),
    ...(typeof to === "string" || to === null ? { to } : {}),
    ...(typeof band === "number" ? { band } : {}),
    ...(mode === "band" || mode === "point" ? { mode } : {}),
    ...(typeof pointFrom === "string" || pointFrom === null
      ? { pointFrom }
      : {}),
  };
}

export async function setHaloRoute(route: HaloRouteSettings): Promise<void> {
  const store = await getStore();
  await store.set(KEY_HALO_ROUTE, route);
}

/**
 * Last known bands and jump targets from `/api/aaron-halo`, so the navigator
 * works with no connection.
 */
export async function getCachedHaloData(): Promise<unknown> {
  const store = await getStore();
  return (await store.get<unknown>(KEY_HALO_DATA)) ?? null;
}

export async function setCachedHaloData(data: unknown): Promise<void> {
  const store = await getStore();
  await store.set(KEY_HALO_DATA, data);
}

/**
 * Whether the Job Board raises notifications: a new contract in one of my
 * orgs, a delivery to validate, mine validated or refused. On unless turned
 * off. The site's own setting decides whether new contracts are recorded.
 */
export async function getJobNotifications(): Promise<boolean> {
  const store = await getStore();
  const value = await store.get<unknown>(KEY_JOB_NOTIFICATIONS);
  return typeof value === "boolean" ? value : true;
}

export async function setJobNotifications(enabled: boolean): Promise<void> {
  const store = await getStore();
  await store.set(KEY_JOB_NOTIFICATIONS, enabled);
}

/** The site's clock at the last read of the Job Board, like the requests'. */
export async function getJobBoardSince(userId: string): Promise<string | null> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_JOB_BOARD_SINCE);
  if (!marks || typeof marks !== "object") return null;
  const value = (marks as Record<string, unknown>)[
    await accountInstanceKey(userId)
  ];
  return typeof value === "string" ? value : null;
}

export async function setJobBoardSince(
  userId: string,
  since: string,
): Promise<void> {
  const store = await getStore();
  const marks = await store.get<unknown>(KEY_JOB_BOARD_SINCE);
  await store.set(KEY_JOB_BOARD_SINCE, {
    ...(marks && typeof marks === "object" ? marks : {}),
    [await accountInstanceKey(userId)]: since,
  });
}

/** A patrol in progress for a Job Board contract, with the NPS fixes taken. */
export type StoredPatrol = {
  contractId: string;
  title: string;
  slotId: string | null;
  /** ISO. */
  start: string;
  fixes: { x: number; y: number; z: number; at: number }[];
};

export async function getStoredPatrol(): Promise<StoredPatrol | null> {
  const store = await getStore();
  const value = await store.get<unknown>(KEY_JOB_PATROL);
  if (!value || typeof value !== "object") return null;
  const patrol = value as Partial<StoredPatrol>;
  if (typeof patrol.contractId !== "string" || typeof patrol.start !== "string") {
    return null;
  }
  return {
    contractId: patrol.contractId,
    title: typeof patrol.title === "string" ? patrol.title : "",
    slotId: typeof patrol.slotId === "string" ? patrol.slotId : null,
    start: patrol.start,
    fixes: Array.isArray(patrol.fixes) ? patrol.fixes : [],
  };
}

export async function setStoredPatrol(patrol: StoredPatrol | null): Promise<void> {
  const store = await getStore();
  if (patrol) await store.set(KEY_JOB_PATROL, patrol);
  else await store.delete(KEY_JOB_PATROL);
}
