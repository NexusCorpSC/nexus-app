import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "use-intl";
import { BriefcaseBusiness, ExternalLink, X } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { useWindowVisible } from "@/hooks/use-window-visible";
import { useTransparentWindow } from "@/hooks/use-transparent-window";
import { useOverlayMode } from "@/hooks/use-overlay-opacity";
import { useOverlayLocked } from "@/hooks/use-overlay-lock";
import { OverlayOpacityButton } from "@/components/overlay-opacity-button";
import { OverlayLockButton } from "@/components/overlay-lock-button";
import {
  ContractProgress,
  contractObject,
  KindIcon,
} from "@/components/job-board/contract-ui";
import { getMyJobBoard } from "@/lib/api/job-board";
import {
  contractRoute,
  PATROL_EVENT,
  startPatrol,
  stopPatrol,
} from "@/lib/job-board";
import { openMainRoute } from "@/lib/main-window";
import { overlaySkin } from "@/lib/overlay-opacity";
import { getStoredPatrol, type StoredPatrol } from "@/lib/settings";
import { cn, formatAgo } from "@/lib/utils";
import { showOverlay } from "@/lib/windows";
import { contractQuantityLabel } from "@/types/job-board";

/** The overlay reads the site itself: it has its own query cache. */
const REFRESH_MS = 60 * 1000;

/**
 * « Mes contrats » over the game: the Job Board contracts I am engaged on,
 * what is left to deliver, the deliveries waiting for me to validate, and the
 * patrol in progress — started and stopped here, its NPS fixes recorded by
 * the main window. Declaring opens the contract in the main window.
 */
export default function JobsOverlayPage() {
  const t = useTranslations("JobBoard");
  useTransparentWindow();
  const mode = useOverlayMode("jobs");
  const locked = useOverlayLocked("jobs");

  // Read only while someone can see it, and has an account to read for.
  const { user, loading } = useAuth();
  const visible = useWindowVisible();
  const summary = useQuery({
    queryKey: ["jobs-overlay", user?.id ?? null],
    queryFn: () => getMyJobBoard(),
    enabled: Boolean(user) && visible,
    refetchInterval: REFRESH_MS,
  });

  const [patrol, setPatrol] = useState<StoredPatrol | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void getStoredPatrol().then((stored) => alive && setPatrol(stored));
    const stop = listen<StoredPatrol | null>(PATROL_EVENT, (event) =>
      setPatrol(event.payload),
    );
    const timer = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
      void stop.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  function close() {
    void invoke("close_jobs_overlay");
  }

  const mine = (summary.data?.mine ?? []).filter((one) => one.myPart?.engaged);

  return (
    <div
      className={cn("flex h-screen w-screen flex-col overflow-hidden", overlaySkin(mode))}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        close();
      }}
    >
      {/* No decorations, so the header doubles as the title bar. */}
      <div
        data-tauri-drag-region
        className={cn(
          "flex shrink-0 cursor-grab items-center gap-2 px-3 py-2",
          mode === "opaque" ? "border-b border-nexus-accent/10" : null,
        )}
      >
        <BriefcaseBusiness className="pointer-events-none size-4 text-[#F5C46B]" />
        <p className="pointer-events-none flex-1 truncate text-sm font-medium text-nexus-bright">
          {t("overlay.title")}
        </p>
        <OverlayOpacityButton label="jobs" mode={mode} />
        <OverlayLockButton label="jobs" locked={locked} />
        <button
          type="button"
          onClick={close}
          title={t("overlay.close")}
          className="rounded p-1 text-nexus-muted transition hover:bg-nexus-accent/10 hover:text-nexus-white"
        >
          <span className="sr-only">{t("overlay.close")}</span>
          <X className="size-4" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3 text-nexus-white">
        {patrol ? (
          <div className="space-y-1.5 rounded border border-[#F5C46B]/40 bg-[#F5C46B]/8 p-2.5">
            <p className="text-xs font-semibold text-[#F5C46B]">
              {t("overlay.patrol", { title: patrol.title })}
            </p>
            <p className="text-xs text-nexus-bright">
              {t("patrol.running", {
                since: formatAgo(patrol.start),
                fixes: patrol.fixes.length,
              })}
            </p>
            <div className="flex gap-1.5">
              <button
                type="button"
                className="rounded bg-[#F5C46B] px-2 py-1 text-[11.5px] font-semibold text-nexus-abyss"
                onClick={() => void openMainRoute(contractRoute(patrol.contractId))}
              >
                {t("overlay.declare")}
              </button>
              <button
                type="button"
                className="rounded px-2 py-1 text-[11.5px] text-nexus-muted hover:text-nexus-white"
                onClick={() => void stopPatrol()}
              >
                {t("patrol.stop")}
              </button>
            </div>
          </div>
        ) : null}

        {summary.data && summary.data.toReview > 0 ? (
          <button
            type="button"
            className="rounded bg-amber-400/12 px-2.5 py-1.5 text-left text-xs text-amber-300"
            onClick={() => {
              // L'orga où des livraisons attendent, pas forcément la première.
              const org = summary.data?.orgs.find((one) => one.toReview > 0);
              void openMainRoute(
                `/job-board?tab=review${org ? `&org=${encodeURIComponent(org.id)}` : ""}`,
              );
            }}
          >
            {t("overlay.toReview", { count: summary.data.toReview })}
          </button>
        ) : null}

        {!user && !loading ? (
          <p className="text-xs text-nexus-muted">{t("overlay.signIn")}</p>
        ) : summary.isPending ? (
          <p className="text-xs text-nexus-muted">{t("overlay.loading")}</p>
        ) : summary.error ? (
          <p className="text-xs text-red-300">{t("overlay.error")}</p>
        ) : mine.length === 0 ? (
          <p className="text-xs text-nexus-muted">{t("overlay.empty")}</p>
        ) : (
          mine.map((contract) => {
            const part = contract.myPart!;
            const left = Math.max(0, part.promised - part.validated - part.pending);
            return (
              <div
                key={contract.id}
                className="space-y-1.5 rounded border border-nexus-accent/12 bg-nexus-card/60 p-2.5"
              >
                <div className="flex items-center gap-2">
                  <KindIcon kind={contract.kind} className="size-3.5" />
                  <p className="flex-1 truncate text-[13px] font-medium">{contract.title}</p>
                  <button
                    type="button"
                    title={t("open")}
                    className="text-nexus-muted hover:text-nexus-white"
                    onClick={() => void openMainRoute(contractRoute(contract.id))}
                  >
                    <ExternalLink className="size-3.5" />
                  </button>
                </div>
                <p className="truncate text-[11.5px] text-nexus-muted">
                  {contractObject(contract, t)} · {contract.orgName}
                </p>
                <ContractProgress contract={contract} />
                <p className="text-[11.5px] text-[#F5C46B]">
                  {left > 0
                    ? t("overlay.left", {
                        quantity: contractQuantityLabel(left, contract.unit),
                      })
                    : t("myPart", {
                        promised: contractQuantityLabel(part.promised, contract.unit),
                        validated: contractQuantityLabel(part.validated, contract.unit),
                      })}
                </p>
                {/* Une seule patrouille à la fois : l'autre s'arrête d'abord. */}
                {contract.kind === "patrol" && !patrol ? (
                  <button
                    type="button"
                    className="rounded border border-[#F5C46B]/40 px-2 py-1 text-[11.5px] text-[#F5C46B] hover:bg-[#F5C46B]/10"
                    onClick={() =>
                      void startPatrol(contract, part.slotIds[0] ?? null).then(() =>
                        showOverlay("nps"),
                      )
                    }
                  >
                    {t("patrol.start")}
                  </button>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
