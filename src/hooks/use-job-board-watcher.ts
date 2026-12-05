import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { useQueryClient } from "@tanstack/react-query";
import { translator } from "@/i18n/translate";
import { getMyJobBoard } from "@/lib/api/job-board";
import {
  applyPatrolRequest,
  MY_JOB_BOARD_KEY,
  PATROL_REQUEST_EVENT,
  recordPatrolFix,
  routeOfContractPath,
  type PatrolRequest,
} from "@/lib/job-board";
import { notify, type NotificationInput } from "@/lib/notifications";
import { startPolling } from "@/lib/polling";
import {
  getJobBoardSince,
  getJobNotifications,
  setJobBoardSince,
} from "@/lib/settings";
import { formatNumber } from "@/lib/utils";
import type { ContractNotice } from "@/types/job-board";

/** A delivery waits for its validator: the site is read every minute. */
const CHECK_INTERVAL_MS = 60 * 1000;

/** No more toasts than this at once: a backlog is summed up instead. */
const MAX_TOASTS = 3;

const POSITION_EVENT = "nps://position";

function toNotification(notice: ContractNotice): NotificationInput {
  const t = translator("JobBoard.notify");
  const route = routeOfContractPath(notice.path);
  const name = notice.actorName;
  const body = notice.orgName
    ? `${notice.summary} · ${notice.orgName}`
    : notice.summary;

  switch (notice.type) {
    case "contract":
      return { kind: "info", route, title: t("contract", { name }), body };
    case "delivery":
      return { kind: "info", route, title: t("delivery", { name }), body };
    case "validated":
      return {
        kind: "success",
        route,
        title: t("validated", { name }),
        body:
          notice.merit !== undefined
            ? `${body} · ${t("merit", { merit: formatNumber(notice.merit) })}`
            : body,
      };
    case "refused":
      return {
        kind: "warning",
        route,
        title: t("refused", { name }),
        body: notice.reason ? `${body} · ${notice.reason}` : body,
      };
    case "released":
      return { kind: "warning", route, title: t("released"), body };
    case "filled":
      return { kind: "success", route, title: t("filled"), body };
    case "paid":
      return { kind: "success", route, title: t("paid", { name }), body };
    default:
      return { kind: "info", route, title: notice.summary };
  }
}

/**
 * Tells the reader what happens on their orgs' Job Boards — a new contract, a
 * delivery to validate, theirs validated, refused or paid — and keeps the
 * summary the Job Board screen, the overlay and the game log read. The first
 * read for an account on an instance only sets the mark.
 *
 * Also records the NPS fixes of a patrol in progress, whichever window
 * started it: this window is always there.
 */
export function useJobBoardWatcher(userId: string | null) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    const look = async () => {
      try {
        const since = await getJobBoardSince(userId);
        const summary = await getMyJobBoard(since ?? undefined);
        if (cancelled) return;
        await setJobBoardSince(userId, summary.now);
        queryClient.setQueryData([...MY_JOB_BOARD_KEY, userId], summary);
        if (!since || summary.events.length === 0) return;
        void queryClient.invalidateQueries({ queryKey: ["contract"] });
        void queryClient.invalidateQueries({ queryKey: ["org-job-board"] });
        if (!(await getJobNotifications())) return;

        const events = summary.events;
        const shown = events.slice(-MAX_TOASTS);
        if (events.length > shown.length) {
          const t = translator("JobBoard.notify");
          await notify({
            title: t("backlogTitle"),
            body: t("backlog", { count: events.length - shown.length }),
            route: "/job-board",
          });
        }
        for (const notice of shown) {
          await notify(toNotification(notice));
        }
      } catch (error) {
        console.error("cannot read the Job Board", error);
      }
    };

    const stop = startPolling(look, CHECK_INTERVAL_MS);
    return () => {
      cancelled = true;
      stop();
    };
  }, [userId, queryClient]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let gone = false;
    void listen<{ x: number; y: number; z: number; at: number }>(
      POSITION_EVENT,
      (event) => {
        const fix = event.payload;
        if (![fix?.x, fix?.y, fix?.z, fix?.at].every(Number.isFinite)) return;
        void recordPatrolFix(fix).catch((error) =>
          console.error("cannot record a patrol fix", error),
        );
      },
    ).then((stop) => {
      if (gone) stop();
      else unlisten = stop;
    });
    // Starts and stops asked by the overlay: written here, in order with the fixes.
    let unlistenRequests: (() => void) | null = null;
    void listen<PatrolRequest>(PATROL_REQUEST_EVENT, (event) => {
      const request = event.payload;
      if (request?.action !== "start" && request?.action !== "stop") return;
      void applyPatrolRequest(request).catch((error) =>
        console.error("cannot change the patrol", error),
      );
    }).then((stop) => {
      if (gone) stop();
      else unlistenRequests = stop;
    });
    return () => {
      gone = true;
      unlisten?.();
      unlistenRequests?.();
    };
  }, []);
}
