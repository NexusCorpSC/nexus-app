/** Choosing where to go: a place, a marker, a friend. */
import { useState } from "react";
import { ArrowLeft, Lock, MapPinned } from "lucide-react";
import { useFormatter, useTranslations } from "use-intl";
import {
  PLAYER_COLOR,
  PlayerAvatar,
  Tag,
} from "@/components/nps-position-sharing";
import { withDistances } from "@/lib/markers";
import { type Fix, formatDistance, systemPositionOf } from "@/lib/nps";
import type { NpsBody, NpsPlace } from "@/types/nexus";
import { DEFAULT_MARKER_COLOR, type Marker } from "@/types/markers";
import type { PlayerInGame } from "@/types/player-positions";

/**
 * The recorded places, filtered as one types: there are hundreds, not more.
 * Les joueurs en jeu passent devant, puis les marqueurs du joueur, les plus
 * proches d'abord.
 */
export function DestinationPicker({
  places,
  markers,
  players,
  fix,
  bodies,
  system,
  onPick,
  onPickMarker,
  onPickPlayer,
  onCancel,
}: {
  places: NpsPlace[];
  markers: Marker[];
  /** Les joueurs en jeu dont je vois la position, sauf moi. */
  players: PlayerInGame[];
  fix: Fix | null;
  bodies: NpsBody[];
  system: string | null;
  onPick: (slug: string) => void;
  onPickMarker: (marker: Marker) => void;
  onPickPlayer: (player: PlayerInGame) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("NpsOverlay");
  const format = useFormatter();
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const shownMarkers = withDistances(
    markers.filter(
      (marker) =>
        !needle ||
        [
          marker.name,
          marker.note,
          marker.collectionName,
          marker.bodyName,
          marker.systemName,
        ].some((name) => name?.toLowerCase().includes(needle)),
    ),
    fix,
    bodies,
    system,
  ).slice(0, 20);
  const shown = places
    .filter(
      (place) =>
        !needle ||
        [place.name, place.parentName, place.bodyName, place.systemName].some(
          (name) => name?.toLowerCase().includes(needle),
        ),
    )
    .slice(0, 30);
  const shownPlayers = playersWithDistances(
    players.filter(
      (player) =>
        !needle ||
        [
          player.name,
          player.bodyName,
          player.systemName,
          ...player.orgs.flatMap((org) => [org.name, org.tag]),
        ].some((name) => name?.toLowerCase().includes(needle)),
    ),
    fix,
    bodies,
    system,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
      <PickerHeader title={t("chooseTitle")} onCancel={onCancel} />
      <input
        autoFocus
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={
          players.length > 0
            ? t("players.searchPlaceholder")
            : markers.length > 0
              ? t("mark.searchPlaceholder")
              : t("searchPlaceholder")
        }
        className="shrink-0 rounded-nexus-sm border border-nexus-accent/10 bg-black/40 px-3 py-1.5 text-[13px] text-nexus-white placeholder:text-nexus-dim focus:border-nexus-accent/25 focus:outline-none"
      />
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {shownPlayers.length > 0 ? (
          <>
            <p
              className="nexus-ov-label px-1 pt-1 text-[11px] uppercase tracking-wide"
              style={{ color: PLAYER_COLOR }}
            >
              {t("players.section")}
            </p>
            {shownPlayers.map(({ player, distance }) => (
              <button
                key={player.userId}
                type="button"
                onClick={() => onPickPlayer(player)}
                className="flex w-full items-center gap-2 rounded-nexus-sm px-2 py-1.5 text-left transition hover:bg-nexus-accent/10"
              >
                <PlayerAvatar player={player} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-nexus-white">
                    {player.name}
                    {player.orgs.map((org) =>
                      org.tag ? <Tag key={org.id}>{org.tag}</Tag> : null,
                    )}
                  </span>
                  <span className="block truncate text-[11px] text-nexus-muted">
                    {[
                      player.bodyName ?? player.systemName,
                      distance !== null
                        ? formatDistance(distance, format)
                        : undefined,
                      player.activity,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </button>
            ))}
            {shownMarkers.length === 0 ? (
              <p className="nexus-ov-label px-1 pt-2 text-[11px] uppercase tracking-wide text-nexus-dim">
                {t("mark.placesSection")}
              </p>
            ) : null}
          </>
        ) : null}
        {shownMarkers.length > 0 ? (
          <>
            <p
              className="nexus-ov-label px-1 pt-1 text-[11px] uppercase tracking-wide"
              style={{ color: DEFAULT_MARKER_COLOR }}
            >
              {t("mark.section")}
            </p>
            {shownMarkers.map(({ marker, distance }) => (
              <button
                key={marker.id}
                type="button"
                onClick={() => onPickMarker(marker)}
                className="block w-full rounded-nexus-sm px-2 py-1.5 text-left transition hover:bg-nexus-accent/10"
              >
                <span className="flex items-center gap-1.5 truncate text-[13px] text-nexus-white">
                  <MapPinned
                    className="size-3 shrink-0"
                    style={{ color: marker.color }}
                  />
                  <span className="truncate">{marker.name}</span>
                </span>
                <span className="block truncate text-[11px] text-nexus-muted">
                  {[
                    distance !== null
                      ? formatDistance(distance, format)
                      : undefined,
                    marker.bodyName ?? marker.systemName,
                    marker.collectionName,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            ))}
            <p className="nexus-ov-label px-1 pt-2 text-[11px] uppercase tracking-wide text-nexus-dim">
              {t("mark.placesSection")}
            </p>
          </>
        ) : null}
        {places.length === 0 ? (
          <p className="px-1 py-2 text-[12px] text-nexus-muted">
            {t("noPlaces")}
          </p>
        ) : shown.length === 0 ? (
          <p className="px-1 py-2 text-[12px] text-nexus-dim">
            {t("noResults")}
          </p>
        ) : (
          shown.map((place) => (
            <button
              key={place.slug}
              type="button"
              onClick={() => onPick(place.slug)}
              className="block w-full rounded-nexus-sm px-2 py-1.5 text-left transition hover:bg-nexus-accent/10"
            >
              <span className="flex items-center gap-1.5 truncate text-[13px] text-nexus-white">
                {/* Un lieu privé, à soi ou à son organisation. */}
                {place.private ? (
                  <Lock
                    className="size-3 shrink-0 text-[#c4b2ff]"
                    aria-label={
                      place.private.org
                        ? t("privateShared", { org: place.private.org })
                        : t("privateOwn")
                    }
                  />
                ) : null}
                <span className="truncate">{place.name}</span>
              </span>
              <span className="block truncate text-[11px] text-nexus-muted">
                {[place.systemName, place.bodyName, place.parentName]
                  .filter(
                    (name, index, all) => !!name && all.indexOf(name) === index,
                  )
                  .join(" › ")}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * Les joueurs et leur distance au relevé, les plus proches d'abord, puis ceux
 * d'un autre système, les relevés les plus récents d'abord. Comme les
 * marqueurs : d'un autre système, la distance ne veut rien dire.
 */
function playersWithDistances(
  players: PlayerInGame[],
  fix: Fix | null,
  bodies: NpsBody[],
  system: string | null,
): { player: PlayerInGame; distance: number | null }[] {
  return players
    .map((player) => {
      if (!fix || player.systemSlug !== system) {
        return { player, distance: null };
      }
      const point = systemPositionOf(player.position, bodies, fix.at);
      return {
        player,
        distance: point
          ? Math.hypot(point.x - fix.x, point.y - fix.y, point.z - fix.z)
          : null,
      };
    })
    .sort((a, b) =>
      a.distance !== null && b.distance !== null
        ? a.distance - b.distance
        : a.distance !== null
          ? -1
          : b.distance !== null
            ? 1
            : b.player.at.localeCompare(a.player.at),
    );
}

export function PickerHeader({
  title,
  onCancel,
}: {
  title: string;
  onCancel: () => void;
}) {
  const t = useTranslations("NpsOverlay");
  return (
    <div className="flex shrink-0 items-center gap-2">
      <button
        type="button"
        onClick={onCancel}
        title={t("back")}
        className="nexus-ov-icon rounded p-1 text-nexus-muted transition hover:bg-nexus-accent/10 hover:text-nexus-white"
      >
        <span className="sr-only">{t("back")}</span>
        <ArrowLeft className="size-4" />
      </button>
      <p className="text-[13px] font-medium">{title}</p>
    </div>
  );
}
