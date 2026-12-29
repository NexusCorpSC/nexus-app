import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { Badge, Button, Card, Input } from "@/components/ui";
import {
  SettingsCardTitle,
  SettingsError,
} from "@/components/settings/section-header";
import {
  getSquadAutoDown,
  getTelemetryEnabled,
  setSquadAutoDown,
  setTelemetryEnabled,
} from "@/lib/settings";
import {
  setTelemetryPassphrase,
  syncTelemetry,
  telemetryErrorCode,
} from "@/lib/telemetry";
import { useTelemetry } from "@/hooks/use-telemetry";
import { TelemetryBadge } from "@/components/telemetry/telemetry-panel";

/**
 * The game's telemetry: whether the app listens to it, how to turn it on in
 * the game's own options, and the passphrase the game asks of every client.
 * The passphrase goes to Rust, which stores it encrypted, and never comes back.
 */
export function TelemetrySettingsCard() {
  const t = useTranslations("SettingsGame.telemetry");
  const errors = useTranslations("Telemetry.errors");
  const telemetry = useTelemetry();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [autoDown, setAutoDown] = useState<boolean | null>(null);
  const [passphrase, setPassphrase] = useState("");
  // `null`: nothing saved from here yet, what Rust says holds.
  const [stored, setStored] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasPassphrase = stored ?? telemetry.hasPassphrase;

  useEffect(() => {
    void getTelemetryEnabled().then(setEnabled);
    void getSquadAutoDown().then(setAutoDown);
  }, []);

  async function toggle(next: boolean) {
    setEnabled(next);
    await setTelemetryEnabled(next);
    await syncTelemetry().catch(() => {});
  }

  async function toggleAutoDown(next: boolean) {
    setAutoDown(next);
    await setSquadAutoDown(next);
  }

  async function save(next: string) {
    setBusy(true);
    setError(null);
    try {
      await setTelemetryPassphrase(next);
      setStored(next !== "");
      setPassphrase("");
    } catch (cause) {
      const code = telemetryErrorCode(cause);
      setError(code ? errors(code) : String(cause));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (passphrase.trim()) void save(passphrase.trim());
  }

  return (
    <Card>
      <SettingsCardTitle>{t("title")}</SettingsCardTitle>
      <div className="space-y-4 p-4">
        <p className="text-xs text-nexus-muted">{t("description")}</p>

        <label className="flex cursor-pointer items-center gap-2 text-[13.5px] text-nexus-bright">
          <input
            type="checkbox"
            checked={enabled ?? true}
            disabled={enabled === null}
            onChange={(event) => void toggle(event.target.checked)}
            className="accent-nexus-accent"
          />
          {t("enable")}
        </label>

        <div className="space-y-1">
          <label className="flex cursor-pointer items-center gap-2 text-[13.5px] text-nexus-bright">
            <input
              type="checkbox"
              checked={autoDown ?? true}
              disabled={autoDown === null || enabled === false}
              onChange={(event) => void toggleAutoDown(event.target.checked)}
              className="accent-nexus-accent"
            />
            {t("squadAutoDown")}
          </label>
          <p className="pl-6 text-xs text-nexus-muted">
            {t("squadAutoDownHint")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-nexus-muted">
          <TelemetryBadge telemetry={telemetry} />
          <span>{t("port", { port: telemetry.port })}</span>
        </div>

        <div className="space-y-2">
          <div className="font-display text-[11px] font-semibold tracking-[0.12em] text-nexus-muted uppercase">
            {t("inGame")}
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-[13px] text-nexus-soft">
            <li>{t("steps.open")}</li>
            <li>{t("steps.enable")}</li>
            <li>{t("steps.actions")}</li>
            <li>{t("steps.passphrase")}</li>
          </ol>
        </div>

        <form className="space-y-2" onSubmit={submit}>
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="telemetry-passphrase"
              className="text-[13px] text-nexus-bright"
            >
              {t("passphrase")}
            </label>
            {telemetry.connection === "unauthorized" ? (
              <Badge tone="warning">{t("passphraseRefused")}</Badge>
            ) : hasPassphrase ? (
              <Badge tone="success">{t("passphraseStored")}</Badge>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="telemetry-passphrase"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={passphrase}
              placeholder={
                hasPassphrase ? t("passphraseReplace") : t("passphrasePaste")
              }
              onChange={(event) => setPassphrase(event.target.value)}
              className="min-w-0 flex-1"
            />
            <Button type="submit" disabled={busy || !passphrase.trim()}>
              {t("save")}
            </Button>
            {hasPassphrase ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void save("")}
              >
                {t("forget")}
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-nexus-muted">{t("passphraseHint")}</p>
          {error ? <SettingsError>{error}</SettingsError> : null}
        </form>
      </div>
    </Card>
  );
}
