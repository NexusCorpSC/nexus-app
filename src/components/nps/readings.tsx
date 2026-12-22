/** Where the player is and where to turn. */
import { ArrowLeft, ArrowRight, ArrowUp, Navigation } from "lucide-react";
import { useFormatter, useTranslations } from "use-intl";
import { AHEAD_DEGREES, NpsCompass } from "@/components/nps-compass";
import {
  MIN_CLOSING_SPEED,
  compassPoint,
  formatDistance,
  guide,
} from "@/lib/nps";
import { POSITION_STALE_MS } from "@/types/player-positions";
import {
  type Target,
  formatAge,
  formatDuration,
} from "@/components/nps/format";

/** Où est le joueur suivi, depuis quand, et si sa position a vieilli. */
export function PlayerReading({
  target,
  player,
  now,
}: {
  target: Target;
  player: NonNullable<Target["player"]>;
  now: number;
}) {
  const t = useTranslations("NpsOverlay");
  const age = player.at !== null ? Math.max(0, now - player.at) : null;
  return (
    <>
      <p className="truncate text-[11px] text-nexus-muted">
        {[
          player.activity,
          target.bodyName ?? target.systemName,
          age !== null
            ? t("players.reading", { age: formatAge(age, t) })
            : undefined,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {player.gone ? (
        <p className="text-[11px] text-amber-200">{t("players.gone")}</p>
      ) : age !== null && age > POSITION_STALE_MS ? (
        <p className="text-[11px] text-amber-200">
          {t("players.stale", { age: formatAge(age, t) })}
        </p>
      ) : null}
    </>
  );
}

export function Guidance({
  guidance,
  hasPrevious,
  live,
}: {
  guidance: NonNullable<ReturnType<typeof guide>>;
  hasPrevious: boolean;
  /** Followed off the screen: no need to refresh by hand. */
  live: boolean;
}) {
  const t = useTranslations("NpsOverlay");
  const format = useFormatter();
  const { surface, turn } = guidance;

  const TurnIcon = !turn
    ? null
    : !turn.signed || Math.abs(turn.degrees) < AHEAD_DEGREES
      ? ArrowUp
      : turn.degrees < 0
        ? ArrowLeft
        : ArrowRight;

  return (
    <div className="space-y-1.5">
      <NpsCompass guidance={guidance} />
      <p className="text-2xl font-semibold tabular-nums">
        {formatDistance(surface?.distance ?? guidance.distance, format)}
      </p>
      {surface ? (
        <p className="flex items-center gap-1.5 text-[13px]">
          <Navigation
            className="size-3.5 text-nexus-accent"
            style={{ transform: `rotate(${surface.heading - 45}deg)` }}
          />
          {t("heading", {
            degrees: Math.round(surface.heading),
            point: t(`compass.${compassPoint(surface.heading)}`),
          })}
          <span className="text-nexus-muted">
            ·{" "}
            {t("straight", {
              distance: formatDistance(guidance.distance, format),
            })}
          </span>
        </p>
      ) : null}

      {turn && TurnIcon ? (
        <p className="flex items-center gap-1.5 text-[13px]">
          <TurnIcon className="size-4 text-nexus-accent" />
          {!turn.signed
            ? t("offCourse", { degrees: Math.round(turn.degrees) })
            : Math.abs(turn.degrees) < AHEAD_DEGREES
              ? t("ahead")
              : turn.degrees < 0
                ? t("turnLeft", { degrees: Math.round(-turn.degrees) })
                : t("turnRight", { degrees: Math.round(turn.degrees) })}
        </p>
      ) : (
        <p className="text-[11px] text-nexus-muted">
          {live
            ? t("moveLive")
            : hasPrevious
              ? t("moveMore")
              : t("moveThenRefresh")}
        </p>
      )}

      {guidance.closingSpeed !== undefined ? (
        <p className="text-[12px] text-nexus-muted">
          {guidance.closingSpeed > MIN_CLOSING_SPEED
            ? t("closing", {
                speed: format.number(guidance.closingSpeed, {
                  maximumFractionDigits: 0,
                }),
                eta: formatDuration(guidance.eta ?? 0, t),
              })
            : guidance.closingSpeed < -MIN_CLOSING_SPEED
              ? t("receding")
              : t("steady")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The system the player says they are in, for when the readings get it wrong:
 * automatic by default, a choice kept until they go back to it.
 */
export function SystemPicker({
  systems,
  names,
  chosen,
  detected,
  locked,
  onChange,
}: {
  systems: string[];
  names: { systemSlug?: string; systemName?: string }[];
  chosen: string | null;
  detected: string | null;
  locked: boolean;
  onChange: (slug: string | null) => void;
}) {
  const t = useTranslations("NpsOverlay.system");
  const options =
    chosen && !systems.includes(chosen) ? [...systems, chosen] : systems;
  const nameOf = (slug: string) =>
    names.find((one) => one.systemSlug === slug)?.systemName ?? slug;
  return (
    <div className="space-y-1">
      <label className="flex items-center gap-2 text-[12px] text-nexus-soft">
        <span className="shrink-0">{t("label")}</span>
        <select
          value={chosen ?? AUTO_SYSTEM}
          disabled={locked}
          onChange={(event) =>
            onChange(
              event.target.value === AUTO_SYSTEM ? null : event.target.value,
            )
          }
          className="min-w-0 flex-1 rounded-nexus-sm border border-nexus-accent/15 bg-black/40 px-1 py-1 text-[12px] text-nexus-bright focus:outline-none disabled:opacity-40"
        >
          <option value={AUTO_SYSTEM}>{t("auto")}</option>
          {options
            .map((slug) => ({ slug, name: nameOf(slug) }))
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((one) => (
              <option key={one.slug} value={one.slug}>
                {one.name}
              </option>
            ))}
        </select>
      </label>
      {chosen ? (
        <p className="text-[11px] text-amber-200/90">
          {t("manual")}
          {detected && detected !== chosen
            ? ` ${t("disagrees", { system: nameOf(detected) })}`
            : null}
        </p>
      ) : null}
    </div>
  );
}

/** The value of the automatic choice: no system slug looks like it. */
const AUTO_SYSTEM = "";
