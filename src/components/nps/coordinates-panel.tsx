/** A destination typed by hand. */
import { type ClipboardEvent, type FormEvent, useMemo, useState } from "react";
import { Navigation } from "lucide-react";
import { useFormatter, useTranslations } from "use-intl";
import {
  bodyAt,
  formatDistance,
  fromGeo,
  inSystem,
  looksLikeGameCoordinates,
  parseBodyCoordinates,
  parseGameCoordinates,
  parseNumber,
  positionOf,
} from "@/lib/nps";
import type { NpsDestination } from "@/lib/nps-destination";
import { cn } from "@/lib/utils";
import type { NpsBody } from "@/types/nexus";
import { PickerHeader } from "@/components/nps/destination-picker";

type ManualPoint = Extract<NpsDestination, { point: unknown }>["point"];

type Xyz = { x: string; y: string; z: string };
type Unit = "m" | "km";

const EMPTY_XYZ: Xyz = { x: "", y: "", z: "" };

/**
 * Within this many radii of a body's centre, typed X, Y, Z are plausible;
 * past it, they were most likely typed in metres with the unit left on km.
 */
const MAX_BODY_RADII = 3;

/**
 * A destination typed in by hand. On a planet or a moon, in its own frame:
 * the X, Y, Z `r_displayInfo` shows on the line of its zone, or latitude,
 * longitude and altitude as the NPS shows them under « Ma position ». The
 * ground turns, so a position in the system frame would be wrong a minute
 * later. In space, by the system coordinates `/showlocation` gives, which
 * can be pasted whole.
 *
 * The planets and moons may arrive after it opens: what it picks by default
 * is worked out from them on each render, so nothing typed is lost.
 */
export function CoordinatesPanel({
  bodies,
  system,
  currentBody,
  loadFailed,
  retrying,
  onRetry,
  onPick,
  onCancel,
}: {
  bodies: NpsBody[];
  /** The system the player is in, if known: its bodies come first. */
  system: string | null;
  currentBody: NpsBody | null;
  /** The planets and moons could not be loaded from the site. */
  loadFailed: boolean;
  /** They are being asked for again. */
  retrying: boolean;
  onRetry: () => void;
  onPick: (point: ManualPoint) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("NpsOverlay");
  const format = useFormatter();
  const noBodies = bodies.length === 0;
  // Unset until the player picks: then the default follows the bodies.
  const [pickedMode, setMode] = useState<"body" | "space" | null>(null);
  const mode = noBodies
    ? "space"
    : (pickedMode ?? (currentBody ? "body" : "space"));
  const [name, setName] = useState("");
  const [pickedSlug, setBodySlug] = useState("");
  const bodySlug =
    pickedSlug ||
    currentBody?.slug ||
    bodies.find((one) => inSystem(one, system))?.slug ||
    bodies[0]?.slug ||
    "";
  // In-game, a body's frame is what one sees: r_displayInfo gives X, Y, Z.
  const [bodyInput, setBodyInput] = useState<"local" | "geo">("local");
  const [local, setLocal] = useState<Xyz>(EMPTY_XYZ);
  // r_displayInfo writes kilometres, /showlocation metres.
  const [localUnit, setLocalUnit] = useState<Unit>("km");
  const [geo, setGeo] = useState({ latitude: "", longitude: "", altitude: "" });
  const [xyz, setXyz] = useState<Xyz>(EMPTY_XYZ);
  const [unit, setUnit] = useState<Unit>("m");
  // When the pasted coordinates were read: close to a body, they place the
  // point as the body stood then. Typed by hand, they are taken as of now.
  const [pastedAt, setPastedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // By system, the player's own first, then by name.
  const groups = useMemo(() => {
    const bySystem = new Map<string, NpsBody[]>();
    for (const one of bodies) {
      const key = one.systemName ?? one.systemSlug ?? "";
      bySystem.set(key, [...(bySystem.get(key) ?? []), one]);
    }
    return [...bySystem.entries()]
      .map(([label, list]) => ({
        label,
        mine: list.some((one) => one.systemSlug === system),
        list: [...list].sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort(
        (a, b) =>
          Number(b.mine) - Number(a.mine) || a.label.localeCompare(b.label),
      );
  }, [bodies, system]);

  /**
   * Fills the fields from a line of the game, if `read` makes one out; a
   * line from the game it cannot place is not pasted raw into a field.
   */
  function pasting(
    event: ClipboardEvent,
    read: (text: string) => boolean,
    unknown: string,
  ) {
    const text = event.clipboardData.getData("text");
    if (read(text)) {
      event.preventDefault();
      setError(null);
    } else if (looksLikeGameCoordinates(text)) {
      event.preventDefault();
      setError(unknown);
    }
  }

  function pasted(event: ClipboardEvent) {
    pasting(
      event,
      (text) => {
        const point = parseGameCoordinates(text);
        if (!point) return false;
        setUnit("m");
        setXyz(asFields(point));
        setPastedAt(Date.now());
        return true;
      },
      t("manual.pasteSpaceUnknown"),
    );
  }

  function pastedLocal(event: ClipboardEvent) {
    pasting(
      event,
      (text) => {
        const found = parseBodyCoordinates(text, bodies, system);
        if (!found) return false;
        setBodySlug(found.body.slug);
        setLocalUnit("m");
        setLocal(asFields(found.point));
        return true;
      },
      t("manual.pasteBodyUnknown"),
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const label = name.trim() || undefined;
    const body = bodies.find((one) => one.slug === bodySlug);

    if (mode === "body" && bodyInput === "local") {
      const point = parseXyz(local, localUnit);
      if (!body || !point) {
        setError(t("manual.invalidXyz"));
        return;
      }
      const distance = Math.hypot(point.x, point.y, point.z);
      if (
        distance < body.radius / 2 ||
        distance > body.radius * MAX_BODY_RADII
      ) {
        setError(
          t("manual.implausibleXyz", {
            distance: formatDistance(distance, format),
            body: body.name,
            radius: formatDistance(body.radius, format),
          }),
        );
        return;
      }
      // The body's frame turns with it, as the one places are stored in.
      onPick({
        name: label,
        systemSlug: body.systemSlug,
        position: { body: body.slug, ...point },
      });
      return;
    }

    if (mode === "body") {
      const latitude = parseNumber(geo.latitude);
      const longitude = parseNumber(geo.longitude);
      const altitude = geo.altitude.trim() ? parseNumber(geo.altitude) : 0;
      if (
        !body ||
        latitude === null ||
        longitude === null ||
        altitude === null ||
        body.radius + altitude <= 0 ||
        Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180
      ) {
        setError(t("manual.invalidGeo"));
        return;
      }
      const position = fromGeo({ latitude, longitude, altitude }, body);
      onPick({
        name: label,
        systemSlug: body.systemSlug,
        position: { body: body.slug, ...position },
      });
      return;
    }

    const point = parseXyz(xyz, unit);
    if (!point) {
      setError(t("manual.invalidXyz"));
      return;
    }
    // Close to a body, the point turns with it from now on.
    const position = positionOf(
      { ...point, at: pastedAt ?? Date.now() },
      bodies,
    );
    onPick({
      name: label,
      systemSlug: bodyAt(point, bodies)?.systemSlug ?? system ?? undefined,
      position,
    });
  }

  return (
    <form
      onSubmit={submit}
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3"
    >
      <PickerHeader title={t("coordinatesTitle")} onCancel={onCancel} />

      <div className="flex shrink-0 gap-1 rounded-nexus-sm border border-nexus-accent/10 p-0.5 text-[12px]">
        {(["body", "space"] as const).map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={mode === one}
            // Without the planets and moons from the site, only system
            // coordinates can be placed.
            disabled={one === "body" && noBodies}
            onClick={() => {
              setMode(one);
              setError(null);
            }}
            className={cn(
              "nexus-ov-btn flex-1 rounded-md px-2 py-1 transition disabled:opacity-40",
              mode === one
                ? "bg-nexus-accent/15 text-nexus-white"
                : "text-nexus-muted hover:bg-nexus-accent/10",
            )}
          >
            {one === "body" ? t("manual.onBody") : t("manual.inSpace")}
          </button>
        ))}
      </div>

      {noBodies ? (
        <p className="text-[11px] text-amber-200">
          {loadFailed ? t("manual.bodiesFailed") : t("manual.noBodies")}
          {loadFailed ? (
            <button
              type="button"
              onClick={onRetry}
              disabled={retrying}
              className="ml-1 underline underline-offset-2 hover:text-amber-100 disabled:no-underline disabled:opacity-60"
            >
              {retrying ? "…" : t("retry")}
            </button>
          ) : null}
        </p>
      ) : null}

      {mode === "body" ? (
        <>
          <label className="space-y-0.5 text-[11px] text-nexus-muted">
            <span>{t("manual.body")}</span>
            <select
              value={bodySlug}
              onChange={(event) => {
                setBodySlug(event.target.value);
                setError(null);
              }}
              className={cn(FIELD, "block w-full")}
            >
              {groups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.list.map((one) => (
                    <option key={one.slug} value={one.slug}>
                      {one.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="flex shrink-0 gap-3 text-[11px] text-nexus-muted">
            {(["local", "geo"] as const).map((one) => (
              <label key={one} className="flex items-center gap-1">
                <input
                  type="radio"
                  name="bodyInput"
                  checked={bodyInput === one}
                  onChange={() => {
                    setBodyInput(one);
                    setError(null);
                  }}
                />
                {one === "local" ? t("manual.localXyz") : t("manual.latLong")}
              </label>
            ))}
          </div>
          {bodyInput === "local" ? (
            <>
              <XyzFields
                value={local}
                unit={localUnit}
                onChange={(value) => {
                  setLocal(value);
                  setError(null);
                }}
                onUnit={setLocalUnit}
                onPaste={pastedLocal}
              />
              <p className="text-[11px] text-nexus-dim">
                {t("manual.localHint")}
              </p>
            </>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-1.5">
                {(["latitude", "longitude", "altitude"] as const).map((key) => (
                  <label
                    key={key}
                    className="space-y-0.5 text-[11px] text-nexus-muted"
                  >
                    <span>{t(`manual.${key}`)}</span>
                    <input
                      value={geo[key]}
                      inputMode="decimal"
                      autoFocus={key === "latitude"}
                      placeholder={key === "altitude" ? "0" : undefined}
                      onChange={(event) => {
                        setGeo({ ...geo, [key]: event.target.value });
                        setError(null);
                      }}
                      className={cn(FIELD, "block w-full")}
                    />
                  </label>
                ))}
              </div>
              <p className="text-[11px] text-nexus-dim">
                {t("manual.bodyHint")}
              </p>
            </>
          )}
        </>
      ) : (
        <>
          <XyzFields
            value={xyz}
            unit={unit}
            onChange={(value) => {
              setXyz(value);
              setPastedAt(null);
              setError(null);
            }}
            onUnit={(value) => {
              setUnit(value);
              setPastedAt(null);
            }}
            onPaste={pasted}
          />
          <p className="text-[11px] text-nexus-dim">{t("manual.spaceHint")}</p>
        </>
      )}

      <label className="space-y-0.5 text-[11px] text-nexus-muted">
        <span>{t("manual.name")}</span>
        <input
          value={name}
          maxLength={60}
          placeholder={t("manualName")}
          onChange={(event) => setName(event.target.value)}
          className={cn(FIELD, "block w-full")}
        />
      </label>

      {error ? <p className="text-[12px] text-red-300">{error}</p> : null}

      <button
        type="submit"
        className="nexus-ov-btn nexus-ov-btn-primary flex shrink-0 items-center justify-center gap-2 rounded-nexus-sm border border-nexus-accent/40 bg-nexus-accent/10 px-3 py-1.5 text-[12px] font-medium transition hover:bg-nexus-accent/20"
      >
        <Navigation className="size-3.5" />
        {t("manual.go")}
      </button>
    </form>
  );
}

export const FIELD =
  "min-w-0 rounded-nexus-sm border border-nexus-accent/10 bg-black/40 px-2 py-1 text-[13px] text-nexus-white placeholder:text-nexus-dim focus:border-nexus-accent/25 focus:outline-none";

function asFields(point: { x: number; y: number; z: number }): Xyz {
  return { x: String(point.x), y: String(point.y), z: String(point.z) };
}

/** The three fields in metres, or `null` if one is not a number. */
function parseXyz(
  value: Xyz,
  unit: Unit,
): { x: number; y: number; z: number } | null {
  const factor = unit === "km" ? 1000 : 1;
  const [x, y, z] = [value.x, value.y, value.z].map(parseNumber);
  if (x === null || y === null || z === null) return null;
  return { x: x * factor, y: y * factor, z: z * factor };
}

/** X, Y, Z and their unit; a pasted line of the game can fill all three. */
function XyzFields({
  value,
  unit,
  onChange,
  onUnit,
  onPaste,
}: {
  value: Xyz;
  unit: Unit;
  onChange: (value: Xyz) => void;
  onUnit: (unit: Unit) => void;
  onPaste: (event: ClipboardEvent) => void;
}) {
  const t = useTranslations("NpsOverlay");
  return (
    <div className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-1.5">
      {(["x", "y", "z"] as const).map((key) => (
        <label key={key} className="space-y-0.5 text-[11px] text-nexus-muted">
          <span>{key.toUpperCase()}</span>
          <input
            value={value[key]}
            inputMode="decimal"
            autoFocus={key === "x"}
            onPaste={onPaste}
            onChange={(event) =>
              onChange({ ...value, [key]: event.target.value })
            }
            className={cn(FIELD, "block w-full")}
          />
        </label>
      ))}
      <select
        value={unit}
        onChange={(event) => onUnit(event.target.value as Unit)}
        aria-label={t("manual.unit")}
        className={cn(FIELD, "px-1")}
      >
        <option value="m">m</option>
        <option value="km">km</option>
      </select>
    </div>
  );
}
