/** What the NPS writes: distances, ages, durations, and the target it aims at. */
import { useFormatter, useTranslations } from "use-intl";
import type { NpsDestination } from "@/lib/nps-destination";
import type { NpsBody, NpsPlace, PlacePosition } from "@/types/nexus";
import { DEFAULT_MARKER_COLOR, type Marker } from "@/types/markers";
import type { PlayerInGame } from "@/types/player-positions";

/** What the overlay guides to: a recorded place, or a point typed in. */
export type Target = {
  name: string;
  /** Typed in by hand, not a place of the catalogue. */
  manual: boolean;
  systemSlug?: string;
  systemName?: string;
  bodyName?: string;
  position: PlacePosition;
  /** Un marqueur : sa couleur, sa collection et sa note, et s'il est à soi. */
  marker?: { id: string; color: string; detail?: string; isOwner: boolean };
  /**
   * Un joueur en jeu : l'heure de son relevé, son activité, et s'il a cessé
   * de partager (on va alors à sa dernière position connue).
   */
  player?: {
    id: string;
    friend: boolean;
    at: number | null;
    activity: string | null;
    gone: boolean;
  };
};

/** The destination as stored, with what the overlay shows of it. */
export function targetOf(
  destination: NpsDestination | null,
  places: NpsPlace[],
  markers: Marker[],
  /** Les joueurs en jeu, sauf moi ; `undefined` tant que pas lus. */
  players: PlayerInGame[] | undefined,
  bodies: NpsBody[],
  labels: { manualName: string; noCollection: string },
): Target | null {
  if (!destination) return null;
  if ("player" in destination) {
    // Sa dernière position telle que le site la donne ; à défaut, la copie.
    const kept = destination.player;
    const found = players?.find((one) => one.userId === kept.id);
    const position = found?.position ?? kept.position;
    const systemSlug = found?.systemSlug ?? kept.systemSlug;
    const at = found?.at ?? kept.at;
    return {
      name: found?.name ?? kept.name,
      manual: false,
      systemSlug,
      systemName:
        found?.systemName ??
        bodies.find((one) => one.systemSlug === systemSlug)?.systemName,
      bodyName:
        found?.bodyName ??
        bodies.find((one) => one.slug === position.body)?.name,
      position,
      player: {
        id: kept.id,
        friend: found?.friend ?? true,
        at: at ? Date.parse(at) : null,
        activity: found?.activity ?? null,
        gone: players !== undefined && !found,
      },
    };
  }
  if ("marker" in destination) {
    // Le marqueur tel que le site le donne, renommé ou déplacé depuis ; à
    // défaut, la copie gardée avec la destination.
    const kept = destination.marker;
    const found = markers.find((one) => one.id === kept.id);
    const position = found?.position ?? kept.position;
    const systemSlug = found?.systemSlug ?? kept.systemSlug;
    return {
      name: found?.name ?? kept.name,
      manual: false,
      systemSlug,
      systemName:
        found?.systemName ??
        bodies.find((one) => one.systemSlug === systemSlug)?.systemName,
      bodyName:
        found?.bodyName ??
        bodies.find((one) => one.slug === position.body)?.name,
      position,
      marker: {
        id: kept.id,
        color: found?.color ?? DEFAULT_MARKER_COLOR,
        detail: found
          ? [found.collectionName ?? labels.noCollection, found.note]
              .filter(Boolean)
              .join(" · ")
          : undefined,
        isOwner: found?.isOwner ?? false,
      },
    };
  }
  if ("slug" in destination) {
    const place = places.find((one) => one.slug === destination.slug);
    return place
      ? {
          name: place.name,
          manual: false,
          systemSlug: place.systemSlug,
          systemName: place.systemName,
          bodyName: place.bodyName,
          position: place.position,
        }
      : null;
  }
  if (!("point" in destination)) return null;
  const { name, systemSlug, position } = destination.point;
  return {
    name: name || labels.manualName,
    manual: true,
    systemSlug,
    systemName: bodies.find((one) => one.systemSlug === systemSlug)?.systemName,
    bodyName: bodies.find((one) => one.slug === position.body)?.name,
    position,
  };
}

type Formatter = ReturnType<typeof useFormatter>;

/** As `r_displayInfo` writes a coordinate, in km to the metre. */
export function kilometres(meters: number, format: Formatter): string {
  return format.number(meters / 1000, { maximumFractionDigits: 3 });
}

export function formatAge(
  ms: number,
  t: ReturnType<typeof useTranslations<"NpsOverlay">>,
): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return t("seconds", { count: seconds });
  return t("minutes", { count: Math.floor(seconds / 60) });
}

export function formatDuration(
  seconds: number,
  t: ReturnType<typeof useTranslations<"NpsOverlay">>,
): string {
  const total = Math.round(seconds);
  if (total < 60) return t("seconds", { count: total });
  if (total < 3600) {
    return t("minutesSeconds", {
      minutes: Math.floor(total / 60),
      seconds: total % 60,
    });
  }
  return t("hoursMinutes", {
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
  });
}
