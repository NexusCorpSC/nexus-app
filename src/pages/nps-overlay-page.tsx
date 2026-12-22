import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Compass,
  Crosshair,
  Keyboard,
  MapPinPlus,
  MapPinned,
  Search,
  X,
} from "lucide-react";
import { useFormatter, useTranslations } from "use-intl";
import { OverlayLockButton } from "@/components/overlay-lock-button";
import { OverlayOpacityButton } from "@/components/overlay-opacity-button";
import { useOverlayLocked } from "@/hooks/use-overlay-lock";
import { useOverlayMode } from "@/hooks/use-overlay-opacity";
import { markersChanged, useMarkersSync } from "@/hooks/use-markers-sync";
import { useTransparentWindow } from "@/hooks/use-transparent-window";
import {
  usePlayersInGame,
  usePositionReporting,
  usePositionSharing,
} from "@/hooks/use-position-sharing";
import { useSystemChoice } from "@/hooks/use-system-choice";
import {
  PLAYER_COLOR,
  PlayerAvatar,
  ShareCard,
  SharePanel,
} from "@/components/nps-position-sharing";
import { translator } from "@/i18n/translate";
import { getNpsData } from "@/lib/api/nps";
import {
  createMarker,
  deleteMarker,
  isNotFound,
  markerErrorMessage,
} from "@/lib/api/markers";
import {
  MARKER_ARRIVAL_M,
  MARK_FORM_EVENT,
  defaultMarkerName,
  isFresh,
  markerPositionOf,
  whereOf,
} from "@/lib/markers";
import { notify } from "@/lib/notifications";
import {
  type Fix,
  MAX_TRAVEL_AGE_MS,
  bodyAt,
  formatDistance,
  geoOf,
  guide,
  inSystem,
  nearestPlaces,
  positionOf,
  previousFor,
  systemsOf,
  toBodyFrame,
  withSystem,
} from "@/lib/nps";
import {
  type NpsDestination,
  onDestinationChange,
  readNpsDestination,
  setDestination,
} from "@/lib/nps-destination";
import { withChosenSystem } from "@/lib/nps-system";
import { overlaySkin } from "@/lib/overlay-opacity";
import {
  DEFAULT_NPS_SCREEN,
  type NpsScreenRegion,
  type NpsScreenSettings,
  getMarkerDefaults,
  getNpsScreen,
  getNpsSystem,
  setMarkerDefaults,
  setNpsScreen,
  setNpsSystem,
} from "@/lib/settings";
import { cn } from "@/lib/utils";
import { DEFAULT_MARKER_COLOR, type MarkerListResponse } from "@/types/markers";
import {
  type ScreenStatus,
  ScreenTracking,
} from "@/components/nps/screen-tracking";
import { formatAge, kilometres, targetOf } from "@/components/nps/format";
import {
  DestinationPicker,
  PickerHeader,
} from "@/components/nps/destination-picker";
import { CoordinatesPanel } from "@/components/nps/coordinates-panel";
import {
  ArrivedAtMarker,
  MarkPanel,
  RecordPanel,
} from "@/components/nps/record-panels";
import {
  Guidance,
  PlayerReading,
  SystemPicker,
} from "@/components/nps/readings";

/**
 * Carries a reading of `/showlocation`, from `src-tauri/src/nps.rs`, or one
 * read off the screen, from `src-tauri/src/nps_screen.rs`.
 */
const POSITION_EVENT = "nps://position";

/** How the reading off the screen goes, each time it changes. */
const SCREEN_STATUS_EVENT = "nps://screen-status";

/** The box drawn around the game's debug lines, and whether it read. */
const CALIBRATED_EVENT = "nps://calibrated";

/** Ten minutes of readings off the screen, at the shortest interval. */
const MAX_HISTORY = 1200;

/** How often the age of the reading is redrawn. */
const TICK_MS = 1000;

/** Le raccourci « Marquer ma position » (`src-tauri/src/nps.rs`). */
const MARK_EVENT = "nps://mark";

/** Le bouton « Annuler » de la notification d'un marqueur créé au raccourci. */
const UNDO_MARK_EVENT = "markers://undo";

/**
 * Combien attendre un relevé neuf pour le raccourci : le suivi à l'écran en
 * donne un chaque seconde ou presque ; `/showlocation`, lui, attend que le
 * joueur le colle dans le chat du jeu.
 */
const SCREEN_WAIT_MS = 10_000;
const PASTE_WAIT_MS = 60_000;

type Panel =
  | "guide"
  | "destination"
  | "coordinates"
  | "record"
  | "mark"
  | "share";

/**
 * Le prochain relevé, d'où qu'il vienne, pris à partir de `after` ; `null`
 * passé `timeoutMs`.
 */
function nextReading(after: number, timeoutMs: number): Promise<Fix | null> {
  return new Promise((resolve) => {
    let done = false;
    let stop: (() => void) | null = null;
    const finish = (reading: Fix | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stop?.();
      resolve(reading);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    void listen<Fix>(POSITION_EVENT, (event) => {
      if (event.payload.at >= after) finish(event.payload);
    })
      .then((unlisten) => {
        if (done) unlisten();
        else stop = unlisten;
      })
      .catch(() => finish(null));
  });
}

/**
 * The NPS — Nexus Positioning System — over the game.
 *
 * The game gives a position, never an orientation: `/showlocation` copies the
 * player's coordinates to the clipboard, and that is all. So the window says
 * how far the destination is and which bearing leads there, and — once two
 * readings are a few metres apart — how far to turn from the way one is
 * going. The button puts `/showlocation` on the clipboard; pasting it in the
 * chat is the player's part, and the answer is picked up on its own
 * (`src-tauri/src/nps.rs`). Typing the command by hand works just as well.
 *
 * Places have no position until players record one, from here, standing on
 * the spot: the position goes to the site as a contribution.
 *
 * Les marqueurs du joueur se posent d'ici aussi, au dernier relevé : par le
 * formulaire sous « Ma position », ou d'un coup par le raccourci, qui affiche
 * la fenêtre sans lui donner la main. On s'y fait guider comme vers un lieu.
 */
export default function NpsOverlayPage() {
  useTransparentWindow();
  const t = useTranslations("NpsOverlay");
  const format = useFormatter();

  const mode = useOverlayMode("nps");
  const locked = useOverlayLocked("nps");

  // The readings of the last minutes, oldest first: the latest says where one
  // is, an earlier one far enough behind which way one is going.
  const [readings, setReadings] = useState<Fix[]>([]);
  const [screen, setScreen] = useState<NpsScreenSettings>(DEFAULT_NPS_SCREEN);
  const [screenLoaded, setScreenLoaded] = useState(false);
  const [screenStatus, setScreenStatus] = useState<ScreenStatus>({
    state: "idle",
  });
  // Set once a box has been drawn: whether a position was read in it, or
  // whether it was too small to keep.
  const [calibration, setCalibration] = useState<
    "found" | "empty" | "tooSmall" | null
  >(null);
  const [waiting, setWaiting] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [panel, setPanel] = useState<Panel>("guide");
  const [destination, setDestinationState] = useState<NpsDestination | null>(
    null,
  );
  // The last system a reading named or was near a body of: from
  // `/showlocation` in open space, coordinates do not tell Stanton from Pyro,
  // each centred on its own star.
  const [lastSystem, setLastSystem] = useState<string | null>(null);
  // The system the player picked by hand: it outranks the readings, which
  // still mistake Nyx for Stanton at times, until they go back to automatic.
  const [chosenSystem, chooseSystem] = useSystemChoice();
  // Arrivé à un marqueur, « Le garder » range la question pour celui-là.
  const [keptMarker, setKeptMarker] = useState<string | null>(null);
  const [arrivalError, setArrivalError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  useMarkersSync();
  const share = usePositionSharing();

  const data = useQuery({
    queryKey: ["nps"],
    queryFn: getNpsData,
    staleTime: 5 * 60 * 1000,
  });
  const bodies = useMemo(() => data.data?.bodies ?? [], [data.data]);
  const places = useMemo(() => data.data?.places ?? [], [data.data]);
  const markers = useMemo(() => data.data?.markers ?? [], [data.data]);
  const systems = useMemo(
    () => systemsOf({ bodies, places }),
    [bodies, places],
  );
  // Each reading with the system picked by hand, or else the one its zones
  // name: the only word on it far from any body, or in a system whose bodies
  // the site does not describe yet (Nyx). Every body found for it is then one
  // of that system.
  const history = useMemo(
    () => readings.map((one) => withChosenSystem(one, systems, chosenSystem)),
    [readings, systems, chosenSystem],
  );
  const fix = history.length > 0 ? history[history.length - 1] : null;

  useEffect(() => {
    const pending = listen<Fix>(POSITION_EVENT, (event) => {
      const reading = event.payload;
      setReadings((last) =>
        [...last, reading]
          .filter((one) => reading.at - one.at <= MAX_TRAVEL_AGE_MS)
          .slice(-MAX_HISTORY),
      );
      if (reading.source !== "screen") setWaiting(false);
    });
    return () => {
      void pending.then((stop) => stop()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void getNpsScreen()
      .then((stored) => {
        if (!alive) return;
        setScreen(stored);
        setScreenLoaded(true);
      })
      .catch((error) => console.error("cannot read the NPS tracking", error));
    const status = listen<ScreenStatus>(SCREEN_STATUS_EVENT, (event) => {
      setScreenStatus(event.payload);
      // Once the reading says how it goes, that is what to show.
      if (event.payload.state !== "idle") setCalibration(null);
    });
    const calibrated = listen<{
      region: NpsScreenRegion | null;
      found: boolean;
    }>(CALIBRATED_EVENT, (event) => {
      const { region, found } = event.payload;
      if (!region) {
        setCalibration("tooSmall");
        return;
      }
      setCalibration(found ? "found" : "empty");
      // A box that reads turns the tracking on: that is what it was drawn
      // for.
      setScreen((last) => ({
        ...last,
        region,
        enabled: last.enabled || found,
      }));
    });
    return () => {
      alive = false;
      void status.then((stop) => stop()).catch(() => {});
      void calibrated.then((stop) => stop()).catch(() => {});
    };
  }, []);

  // Rust reads the screen; the settings live here, in the store.
  useEffect(() => {
    if (!screenLoaded) return;
    void invoke("nps_screen_configure", { settings: screen }).catch((error) =>
      console.error("cannot apply the NPS tracking", error),
    );
    void setNpsScreen(screen).catch((error) =>
      console.error("cannot save the NPS tracking", error),
    );
  }, [screen, screenLoaded]);

  // The destination lives in the store: the main window can set it from a
  // place's page, and this window outlives any hide and show.
  useEffect(() => {
    let alive = true;
    function refresh() {
      void readNpsDestination()
        .then((stored) => {
          if (alive) setDestinationState(stored);
        })
        .catch((error) =>
          console.error("cannot read the NPS destination", error),
        );
    }
    refresh();
    const pending = onDestinationChange(refresh);
    return () => {
      alive = false;
      void pending.then((stop) => stop()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void getNpsSystem()
      .then((slug) => {
        if (alive && slug) setLastSystem((seen) => seen ?? slug);
      })
      .catch((error) => console.error("cannot read the NPS system", error));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // Locked, the window does not take the mouse: no list to pick from.
  useEffect(() => {
    if (locked) setPanel("guide");
  }, [locked]);

  // Les positions des autres ne se relisent que pour choisir un joueur ou
  // pour le suivre.
  const followed =
    destination && "player" in destination ? destination.player : null;
  const players = usePlayersInGame(
    share.sharing !== null && (panel === "destination" || followed !== null),
  );
  const others = useMemo(
    () => players.data?.filter((one) => !one.me),
    [players.data],
  );

  const target = useMemo(
    () =>
      targetOf(destination, places, markers, others, bodies, {
        manualName: t("manualName"),
        noCollection: t("mark.noCollection"),
      }),
    [destination, places, markers, others, bodies, t],
  );
  const body = fix ? bodyAt(fix, bodies) : null;
  // What the last reading says on its own, the choice by hand aside: the
  // system remembered for automatic detection, and a hint when the two differ.
  const lastReading =
    readings.length > 0 ? readings[readings.length - 1] : null;
  const detected = useMemo(() => {
    if (!lastReading) return null;
    const own = withSystem(lastReading, systems);
    return own.system ?? bodyAt(own, bodies)?.systemSlug ?? null;
  }, [lastReading, systems, bodies]);
  const system = chosenSystem ?? detected ?? lastSystem;
  const shareError = usePositionReporting(fix, bodies, system, share.sharing);

  // Le joueur suivi a bougé : la copie gardée avec la destination suit, pour
  // guider vers sa dernière position s'il cesse de partager.
  const followedNow = followed
    ? others?.find((one) => one.userId === followed.id)
    : undefined;
  useEffect(() => {
    if (!followed || !followedNow || followedNow.at === followed.at) return;
    void setDestination({
      player: {
        id: followed.id,
        name: followedNow.name,
        systemSlug: followedNow.systemSlug,
        position: followedNow.position,
        at: followedNow.at,
      },
    });
  }, [followed, followedNow]);
  const systemName = [...bodies, ...places].find(
    (one) => one.systemSlug === system,
  )?.systemName;
  const bodyFrame = fix && body ? toBodyFrame(fix, body) : null;
  const geo = bodyFrame && body ? geoOf(bodyFrame, body) : null;
  const elsewhere = target ? !inSystem(target, system) : false;
  const previous = useMemo(
    () => (fix ? previousFor(fix, history, bodies) : null),
    [fix, history, bodies],
  );
  const guidance =
    fix && target && !elsewhere
      ? guide(fix, previous, target.position, bodies)
      : null;
  const live = screen.enabled && screen.region !== null;
  const nearest = fix
    ? nearestPlaces(fix, places, bodies, system, 1)[0]
    : undefined;

  useEffect(() => {
    // A system picked by hand is not one seen: back to automatic, the last
    // system detected still holds.
    if (chosenSystem || !detected || detected === lastSystem) return;
    setLastSystem(detected);
    void setNpsSystem(detected).catch((error) =>
      console.error("cannot save the NPS system", error),
    );
  }, [chosenSystem, detected, lastSystem]);

  // Ce que le raccourci lit au moment où il part : il écoute une fois pour
  // toutes, et l'état aura changé d'ici là.
  const latest = useRef({ fix, system, chosenSystem, live });
  useEffect(() => {
    latest.current = { fix, system, chosenSystem, live };
  }, [fix, system, chosenSystem, live]);
  const marking = useRef(false);

  useEffect(() => {
    /**
     * Le raccourci « Marquer ma position » : sans formulaire, au dernier
     * relevé s'il a moins de 30 s, sinon au prochain — lu à l'écran si le
     * suivi tourne, sinon `/showlocation` remis dans le presse-papiers.
     */
    async function quickMark() {
      if (marking.current) return;
      marking.current = true;
      const t = translator("NpsOverlay.mark");
      try {
        const started = Date.now();
        let reading = latest.current.fix;
        if (!isFresh(reading, started)) {
          const screenOn = latest.current.live;
          if (!screenOn) {
            await invoke("nps_copy_command");
            await notify({
              kind: "info",
              title: t("pasteTitle"),
              body: t("pasteBody"),
            });
          }
          reading = await nextReading(
            started,
            screenOn ? SCREEN_WAIT_MS : PASTE_WAIT_MS,
          );
          if (!reading) throw new Error(t("noReading"));
        }

        // Sans les corps, une position sur une planète serait prise dans le
        // repère du système, qui tourne sous le marqueur.
        const nps = await queryClient.ensureQueryData({
          queryKey: ["nps"],
          queryFn: getNpsData,
        });
        reading = withChosenSystem(
          reading,
          systemsOf(nps),
          latest.current.chosenSystem,
        );
        const system = latest.current.system;
        const where = whereOf(reading, nps, system);
        const located = markerPositionOf(reading, nps.bodies, system);
        if (!located.position?.body && !located.systemSlug) {
          throw new Error(t("noSystem"));
        }
        const name = defaultMarkerName(
          where.body?.name ?? where.systemName ?? t("defaultWhere"),
          reading.at,
        );
        const defaults = await getMarkerDefaults();
        let collectionId = defaults.collectionId;
        let created: { id: string };
        try {
          created = await createMarker({
            name,
            kind: defaults.kind,
            collectionId: collectionId ?? undefined,
            ...located,
          });
        } catch (error) {
          // La dernière collection a pu être supprimée sur le site : le
          // marqueur va « Sans collection » plutôt que nulle part.
          if (!collectionId || !isNotFound(error)) throw error;
          collectionId = null;
          await setMarkerDefaults({ ...defaults, collectionId });
          created = await createMarker({
            name,
            kind: defaults.kind,
            ...located,
          });
        }
        markersChanged(queryClient);

        const collectionName = collectionId
          ? queryClient
              .getQueryData<MarkerListResponse>(["markers"])
              ?.collections.find((one) => one.id === collectionId)?.name
          : translator("Markers")("noCollection");
        await notify({
          kind: "success",
          title: t("created", { name }),
          body: [collectionName, where.body?.name ?? where.systemName]
            .filter(Boolean)
            .join(" · "),
          route: "/markers",
          action: {
            label: t("undo"),
            event: UNDO_MARK_EVENT,
            payload: { id: created.id, name },
          },
        });
      } catch (error) {
        console.error("cannot mark the position", error);
        await notify({
          kind: "error",
          title: t("failed"),
          body: markerErrorMessage(error),
        }).catch(() => {});
      } finally {
        marking.current = false;
      }
    }

    /** « Annuler » sur la notification : le marqueur tout juste créé. */
    async function undo(id: string, name: string) {
      const t = translator("NpsOverlay.mark");
      try {
        await deleteMarker(id);
        markersChanged(queryClient);
        await notify({ kind: "info", title: t("undone", { name }) });
      } catch (error) {
        await notify({
          kind: "error",
          title: t("undoFailed"),
          body: markerErrorMessage(error),
        }).catch(() => {});
      }
    }

    const mark = listen(MARK_EVENT, () => void quickMark());
    const form = listen(MARK_FORM_EVENT, () => setPanel("mark"));
    const undone = listen<{ id: string; name: string }>(
      UNDO_MARK_EVENT,
      (event) => void undo(event.payload.id, event.payload.name),
    );
    return () => {
      for (const pending of [mark, form, undone]) {
        void pending.then((stop) => stop()).catch(() => {});
      }
    };
  }, [queryClient]);

  async function removeArrivedMarker(id: string) {
    setArrivalError(null);
    try {
      await deleteMarker(id);
      await setDestination(null);
      markersChanged(queryClient);
    } catch (error) {
      setArrivalError(markerErrorMessage(error));
    }
  }

  async function refreshPosition() {
    setCopyError(false);
    try {
      await invoke("nps_copy_command");
      setWaiting(true);
    } catch (error) {
      console.error("cannot copy /showlocation", error);
      setCopyError(true);
    }
  }

  function calibrate() {
    setCalibration(null);
    void invoke("nps_calibrate").catch((error) =>
      console.error("cannot start the NPS calibration", error),
    );
  }

  function close() {
    void invoke("close_nps_overlay");
  }

  const open = panel !== "guide" && !locked;

  return (
    <div
      className={cn(
        "flex h-screen w-screen flex-col overflow-hidden text-nexus-bright",
        overlaySkin(mode),
      )}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        if (open) setPanel("guide");
        else close();
      }}
    >
      {/* Sans décorations, l'en-tête tient lieu de barre de titre. */}
      <div
        data-tauri-drag-region
        className="nexus-ov-header flex shrink-0 cursor-grab items-center gap-2 px-3 py-2"
      >
        <Compass className="pointer-events-none size-4 shrink-0 text-nexus-muted" />
        <p className="nexus-ov-title pointer-events-none min-w-0 flex-1 truncate text-sm font-medium">
          {t("title")}
        </p>
        <OverlayOpacityButton label="nps" mode={mode} />
        <OverlayLockButton label="nps" locked={locked} />
        <button
          type="button"
          onClick={close}
          title={t("close")}
          className="nexus-ov-icon shrink-0 rounded p-1 text-nexus-muted transition hover:bg-nexus-accent/10 hover:text-nexus-white"
        >
          <span className="sr-only">{t("close")}</span>
          <X className="size-4" />
        </button>
      </div>

      {open && panel === "destination" ? (
        <DestinationPicker
          places={places}
          markers={markers}
          players={others ?? []}
          fix={fix}
          bodies={bodies}
          system={system}
          onPick={(slug) => {
            setPanel("guide");
            void setDestination({ slug });
          }}
          onPickMarker={(marker) => {
            setPanel("guide");
            void setDestination({
              marker: {
                id: marker.id,
                name: marker.name,
                systemSlug: marker.systemSlug,
                position: marker.position,
              },
            });
          }}
          onPickPlayer={(player) => {
            setPanel("guide");
            void setDestination({
              player: {
                id: player.userId,
                name: player.name,
                systemSlug: player.systemSlug,
                position: player.position,
                at: player.at,
              },
            });
          }}
          onCancel={() => setPanel("guide")}
        />
      ) : open && panel === "share" ? (
        <SharePanel
          share={share}
          header={
            <PickerHeader
              title={t("share.panelTitle")}
              onCancel={() => setPanel("guide")}
            />
          }
          onDone={() => setPanel("guide")}
        />
      ) : open && panel === "coordinates" ? (
        <CoordinatesPanel
          bodies={bodies}
          system={system}
          currentBody={body}
          loadFailed={data.isError}
          retrying={data.isFetching}
          onRetry={() => void data.refetch()}
          onPick={(point) => {
            setPanel("guide");
            void setDestination({ point });
          }}
          onCancel={() => setPanel("guide")}
        />
      ) : open && panel === "record" && fix ? (
        <RecordPanel
          fix={fix}
          system={system}
          onDone={() => setPanel("guide")}
          positionFor={() => positionOf(fix, bodies)}
        />
      ) : open && panel === "mark" ? (
        <MarkPanel
          fix={fix}
          live={live}
          bodies={bodies}
          places={places}
          bodiesReady={data.isSuccess}
          system={system}
          waiting={waiting}
          onRefresh={() => void refreshPosition()}
          onDone={() => setPanel("guide")}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3">
          <section className="nexus-ov-section space-y-1.5">
            <button
              type="button"
              onClick={() => void refreshPosition()}
              className="nexus-ov-btn nexus-ov-btn-primary flex w-full items-center justify-center gap-2 rounded-nexus-sm border border-nexus-accent/15 bg-nexus-accent/5 px-3 py-1.5 text-[13px] font-medium transition hover:bg-nexus-accent/10"
            >
              <Crosshair className="size-4" />
              {t("refresh")}
            </button>
            <ScreenTracking
              settings={screen}
              status={screenStatus}
              calibration={calibration}
              locked={locked}
              onChange={setScreen}
              onCalibrate={calibrate}
            />
            {copyError ? (
              <p className="text-[11px] text-red-300">{t("copyFailed")}</p>
            ) : waiting ? (
              <p className="text-[11px] text-nexus-soft">{t("waiting")}</p>
            ) : !fix && !live ? (
              <p className="text-[11px] text-nexus-muted">{t("hint")}</p>
            ) : null}
            <SystemPicker
              systems={systems}
              names={[...bodies, ...places]}
              chosen={chosenSystem}
              detected={detected}
              locked={locked}
              onChange={chooseSystem}
            />
          </section>

          {fix ? (
            <section className="nexus-ov-section space-y-0.5 text-[12px]">
              <p className="nexus-ov-label text-[11px] uppercase tracking-wide text-nexus-dim">
                {t("here")}
              </p>
              <p className="font-medium">
                {body ? body.name : t("space")}
                {systemName ? (
                  <span className="font-normal text-nexus-muted">
                    {" · "}
                    {systemName}
                  </span>
                ) : null}
                <span className="ml-2 font-normal text-nexus-muted">
                  {t("age", { age: formatAge(now - fix.at, t) })}
                </span>
              </p>
              {geo ? (
                <p className="text-nexus-muted">
                  {t("geo", {
                    altitude: formatDistance(geo.altitude, format),
                    latitude: format.number(geo.latitude, {
                      maximumFractionDigits: 2,
                    }),
                    longitude: format.number(geo.longitude, {
                      maximumFractionDigits: 2,
                    }),
                  })}
                </p>
              ) : null}
              {bodyFrame ? (
                // As r_displayInfo writes them on the body's line: to check
                // against the game, and to share.
                <p className="text-nexus-muted tabular-nums">
                  {t("local", {
                    x: kilometres(bodyFrame.x, format),
                    y: kilometres(bodyFrame.y, format),
                    z: kilometres(bodyFrame.z, format),
                  })}
                </p>
              ) : null}
              {nearest ? (
                <p className="text-nexus-muted">
                  {t("nearest", {
                    name: nearest.place.name,
                    distance: formatDistance(nearest.distance, format),
                  })}
                </p>
              ) : null}
            </section>
          ) : null}

          {/* Sans relevé, le formulaire invite à actualiser. */}
          <button
            type="button"
            onClick={() => setPanel("mark")}
            disabled={locked}
            className="nexus-ov-btn flex items-center justify-center gap-2 rounded-nexus-sm border px-3 py-1.5 text-[12px] font-medium transition disabled:opacity-40"
            style={{
              color: DEFAULT_MARKER_COLOR,
              borderColor: `${DEFAULT_MARKER_COLOR}55`,
              backgroundColor: `${DEFAULT_MARKER_COLOR}14`,
            }}
          >
            <MapPinned className="size-4" />
            {t("mark.button")}
          </button>

          <ShareCard
            share={share}
            error={shareError}
            now={now}
            locked={locked}
            formatAge={(ms) => formatAge(ms, t)}
            onChoose={() => setPanel("share")}
          />

          <section className="nexus-ov-section space-y-1">
            <div className="flex items-center gap-2">
              <p className="nexus-ov-label flex-1 text-[11px] uppercase tracking-wide text-nexus-dim">
                {t("destination")}
              </p>
              <button
                type="button"
                onClick={() => setPanel("destination")}
                disabled={locked}
                className="nexus-ov-btn flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-nexus-muted transition hover:bg-nexus-accent/10 hover:text-nexus-white disabled:opacity-40"
              >
                <Search className="size-3" />
                {t("choose")}
              </button>
              <button
                type="button"
                onClick={() => setPanel("coordinates")}
                disabled={locked}
                title={t("coordinatesHint")}
                className="nexus-ov-btn flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-nexus-muted transition hover:bg-nexus-accent/10 hover:text-nexus-white disabled:opacity-40"
              >
                <Keyboard className="size-3" />
                {t("coordinates")}
              </button>
              {destination ? (
                <button
                  type="button"
                  onClick={() => void setDestination(null)}
                  disabled={locked}
                  title={t("clearDestination")}
                  className="rounded p-0.5 text-nexus-muted transition hover:bg-nexus-accent/10 hover:text-nexus-white disabled:opacity-40"
                >
                  <span className="sr-only">{t("clearDestination")}</span>
                  <X className="size-3" />
                </button>
              ) : null}
            </div>

            {data.isPending ? (
              <p className="text-[12px] text-nexus-dim">…</p>
            ) : data.isError ? (
              <p className="text-[12px] text-nexus-muted">
                {t("loadFailed")}
                <button
                  type="button"
                  onClick={() => void data.refetch()}
                  className="ml-1 underline underline-offset-2 hover:text-nexus-bright"
                >
                  {t("retry")}
                </button>
              </p>
            ) : !target ? (
              <p className="text-[12px] text-nexus-muted">
                {places.length === 0 && markers.length === 0
                  ? t("noPlaces")
                  : t("noDestination")}
              </p>
            ) : (
              <>
                {target.player ? (
                  <p
                    className="text-[10px] uppercase tracking-wide"
                    style={{ color: PLAYER_COLOR }}
                  >
                    {t("players.label")}
                  </p>
                ) : null}
                <p className="flex items-center gap-1.5 truncate text-[13px] font-medium">
                  {target.player ? (
                    <PlayerAvatar
                      player={{
                        name: target.name,
                        friend: target.player.friend,
                      }}
                    />
                  ) : null}
                  {target.marker ? (
                    <MapPinned
                      className="size-3.5 shrink-0"
                      style={{ color: target.marker.color }}
                      aria-label={t("mark.markerLabel")}
                    />
                  ) : null}
                  <span className="truncate">{target.name}</span>
                </p>
                {target.marker?.detail ? (
                  <p className="truncate text-[11px] text-nexus-muted">
                    {target.marker.detail}
                  </p>
                ) : null}
                {target.player ? (
                  <PlayerReading
                    target={target}
                    player={target.player}
                    now={now}
                  />
                ) : null}
                {target.manual ? (
                  <p className="truncate text-[11px] text-nexus-dim">
                    {t("manualWhere", {
                      where: target.bodyName ?? target.systemName ?? t("space"),
                    })}
                  </p>
                ) : null}
                {elsewhere ? (
                  <p className="text-[12px] text-nexus-muted">
                    {t("otherSystem", {
                      system: target.systemName ?? "?",
                    })}
                  </p>
                ) : !fix ? (
                  <p className="text-[12px] text-nexus-muted">{t("needFix")}</p>
                ) : !guidance ? (
                  <p className="text-[12px] text-nexus-muted">
                    {t("unknownBody")}
                  </p>
                ) : (
                  <Guidance
                    guidance={guidance}
                    hasPrevious={Boolean(previous)}
                    live={fix.source === "screen"}
                  />
                )}
                {target.marker &&
                guidance &&
                guidance.distance <= MARKER_ARRIVAL_M &&
                keptMarker !== target.marker.id ? (
                  <ArrivedAtMarker
                    canDelete={target.marker.isOwner}
                    error={arrivalError}
                    disabled={locked}
                    onDelete={() => void removeArrivedMarker(target.marker!.id)}
                    onKeep={() => setKeptMarker(target.marker!.id)}
                  />
                ) : null}
              </>
            )}
          </section>

          {fix ? (
            <button
              type="button"
              onClick={() => setPanel("record")}
              disabled={locked}
              className="nexus-ov-btn mt-auto flex items-center justify-center gap-2 rounded-nexus-sm px-3 py-1.5 text-[12px] text-nexus-muted transition hover:bg-nexus-accent/10 hover:text-nexus-white disabled:opacity-40"
            >
              <MapPinPlus className="size-4" />
              {t("record")}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
