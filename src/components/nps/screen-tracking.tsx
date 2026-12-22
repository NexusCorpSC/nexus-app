/** Following the position on screen: the calibration and the pace. */
import { Radar, ScanText } from "lucide-react";
import { useFormatter, useTranslations } from "use-intl";
import type { NpsScreenSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";

/** The intervals offered for reading the screen, in milliseconds. */
const SCREEN_INTERVALS = [500, 1000, 2000, 5000];

export type ScreenStatus =
  | { state: "idle" }
  | { state: "reading" }
  | { state: "unreadable" }
  | { state: "failed"; message: string };

/**
 * Following the player off the screen: the game's debug lines, read every
 * second or so in the box the player drew around them.
 */
export function ScreenTracking({
  settings,
  status,
  calibration,
  locked,
  onChange,
  onCalibrate,
}: {
  settings: NpsScreenSettings;
  status: ScreenStatus;
  calibration: "found" | "empty" | "tooSmall" | null;
  locked: boolean;
  onChange: (settings: NpsScreenSettings) => void;
  onCalibrate: () => void;
}) {
  const t = useTranslations("NpsOverlay");
  const format = useFormatter();
  const calibrated = settings.region !== null;

  const message =
    calibration === "tooSmall"
      ? { tone: "text-amber-200", text: t("screen.tooSmall") }
      : !calibrated
        ? { tone: "text-nexus-muted", text: t("screen.setup") }
        : calibration === "empty"
          ? { tone: "text-amber-200", text: t("screen.calibrationEmpty") }
          : !settings.enabled
            ? null
            : status.state === "unreadable"
              ? { tone: "text-amber-200", text: t("screen.unreadable") }
              : status.state === "failed"
                ? {
                    tone: "text-red-300",
                    text: t("screen.failed", { message: status.message }),
                  }
                : status.state === "reading"
                  ? { tone: "text-nexus-soft", text: t("screen.reading") }
                  : null;

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={locked || !calibrated}
          onClick={() => onChange({ ...settings, enabled: !settings.enabled })}
          aria-pressed={settings.enabled}
          title={settings.enabled ? t("screen.stop") : t("screen.start")}
          className={cn(
            "nexus-ov-btn flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-nexus-sm border px-2 py-1 text-[12px] transition disabled:opacity-40",
            settings.enabled && calibrated
              ? "border-nexus-accent/40 bg-nexus-accent/10 text-nexus-white hover:bg-nexus-accent/20"
              : "border-nexus-accent/15 bg-nexus-accent/5 hover:bg-nexus-accent/10",
          )}
        >
          <Radar className="size-3.5 shrink-0" />
          <span className="truncate">
            {settings.enabled && calibrated ? t("screen.on") : t("screen.off")}
          </span>
        </button>
        <button
          type="button"
          disabled={locked}
          onClick={onCalibrate}
          title={t("screen.calibrateHint")}
          className="nexus-ov-btn flex shrink-0 items-center gap-1 rounded-nexus-sm border border-nexus-accent/15 bg-nexus-accent/5 px-2 py-1 text-[12px] transition hover:bg-nexus-accent/10 disabled:opacity-40"
        >
          <ScanText className="size-3.5" />
          {calibrated ? t("screen.recalibrate") : t("screen.calibrate")}
        </button>
        <select
          value={settings.intervalMs}
          disabled={locked}
          onChange={(event) =>
            onChange({ ...settings, intervalMs: Number(event.target.value) })
          }
          title={t("screen.interval")}
          aria-label={t("screen.interval")}
          className="shrink-0 rounded-nexus-sm border border-nexus-accent/15 bg-black/40 px-1 py-1 text-[12px] text-nexus-bright focus:outline-none disabled:opacity-40"
        >
          {SCREEN_INTERVALS.map((ms) => (
            <option key={ms} value={ms}>
              {t("screen.every", {
                seconds: format.number(ms / 1000, {
                  maximumFractionDigits: 1,
                }),
              })}
            </option>
          ))}
        </select>
      </div>
      {message ? (
        <p className={cn("text-[11px]", message.tone)}>{message.text}</p>
      ) : null}
    </div>
  );
}
