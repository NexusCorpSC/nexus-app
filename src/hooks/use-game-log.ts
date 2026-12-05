import { useEffect, useRef } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useAuth } from "@/auth/auth-context";
import { findBlueprintByName } from "@/lib/api/blueprints";
import { getMyJobBoard } from "@/lib/api/job-board";
import {
  GAME_LOG_ADD_BLUEPRINT_EVENT,
  GAME_LOG_BLUEPRINT_EVENT,
  GAME_LOG_MISSION_EVENT,
  syncGameLog,
  type AddFromLog,
  type BlueprintReceived,
  type MissionCompleted,
} from "@/lib/game-log";
import { contractsForMission, MY_JOB_BOARD_KEY } from "@/lib/job-board";
import type { AppJobBoardSummary } from "@/types/job-board";
import { notify } from "@/lib/notifications";
import { translator } from "@/i18n/translate";
import { useAddBlueprint } from "@/hooks/use-blueprint-ownership";

/** Long enough to finish a fight before answering. */
const OFFER_TIMEOUT_MS = 30_000;

function isBlueprintReceived(value: unknown): value is BlueprintReceived {
  const candidate = value as Partial<BlueprintReceived> | null;
  return typeof candidate?.name === "string" && candidate.name.length > 0;
}

function isMissionCompleted(value: unknown): value is MissionCompleted {
  const candidate = value as Partial<MissionCompleted> | null;
  return typeof candidate?.title === "string" && candidate.title.length > 0;
}

function isAddFromLog(value: unknown): value is AddFromLog {
  const candidate = value as Partial<AddFromLog> | null;
  return (
    typeof candidate?.blueprintId === "string" &&
    typeof candidate.name === "string" &&
    typeof candidate.slug === "string"
  );
}

/** Subscribes to a Tauri event for as long as the component is mounted. */
function useTauriEvent(event: string, handler: (payload: unknown) => void) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    let unlisten: UnlistenFn | null = null;
    let gone = false;

    void listen<unknown>(event, (message) => handlerRef.current(message.payload))
      .then((stop) => {
        if (gone) stop();
        else unlisten = stop;
      })
      .catch((error) => console.error(`cannot follow ${event}`, error));

    return () => {
      gone = true;
      unlisten?.();
    };
  }, [event]);
}

/**
 * What the game's log says, turned into something to do. Mounted once, by the
 * main window's shell: it is the window that holds the session, and it stays
 * alive — hidden — while the game has the screen.
 *
 * A blueprint received in game is offered for «mes blueprints», on a toast
 * whose button adds it. Closing the toast is the «no». A blueprint already
 * owned is not offered, and nothing is added unasked.
 *
 * A contract completed in game that matches an open mission contract of one
 * of my orgs' Job Boards is offered too: the toast opens the contract with
 * the delivery filled in — the game's mission id included, so that a mission
 * shared in game counts once. Nothing is declared unasked.
 */
export function useGameLog(signedIn: boolean): void {
  const signedInRef = useRef(signedIn);
  signedInRef.current = signedIn;

  const queryClient = useQueryClient();
  const { user } = useAuth();
  const userIdRef = useRef<string | null>(user?.id ?? null);
  userIdRef.current = user?.id ?? null;

  const add = useAddBlueprint();
  const addRef = useRef(add);
  addRef.current = add;

  // Rust cannot read the settings before a window has opened the store, so the
  // watcher starts when this one says so.
  useEffect(() => {
    void syncGameLog().catch((error) =>
      console.error("cannot follow the game log", error),
    );
  }, []);

  useTauriEvent(GAME_LOG_BLUEPRINT_EVENT, (payload) => {
    if (!isBlueprintReceived(payload)) return;
    void offer(payload.name, signedInRef.current);
  });

  useTauriEvent(GAME_LOG_MISSION_EVENT, (payload) => {
    if (!isMissionCompleted(payload) || !userIdRef.current) return;
    void offerContract(payload, userIdRef.current, queryClient);
  });

  useTauriEvent(GAME_LOG_ADD_BLUEPRINT_EVENT, (payload) => {
    if (!isAddFromLog(payload)) return;

    addRef.current.mutate(payload.blueprintId, {
      onSuccess: ({ changed }) => {
        const t = translator("GameLog");
        void notify({
          kind: "success",
          title: changed ? t("added") : t("alreadyOwned"),
          body: changed
            ? t("addedBody", { name: payload.name })
            : t("alreadyOwnedBody", { name: payload.name }),
          route: `/blueprints/${encodeURIComponent(payload.slug)}`,
        });
      },
      onError: (error) => {
        const t = translator("GameLog");
        void notify({
          kind: "error",
          title: t("addFailed"),
          body: t("addFailedBody", {
            name: payload.name,
            error: error instanceof Error ? error.message : t("unknownError"),
          }),
          route: `/blueprints/${encodeURIComponent(payload.slug)}`,
        });
      },
    });
  });
}

async function offer(name: string, signedIn: boolean): Promise<void> {
  const t = translator("GameLog");

  if (!signedIn) {
    await notify({
      kind: "info",
      title: t("received"),
      body: t("signInBody", { name }),
      route: "/settings?section=account",
    });
    return;
  }

  try {
    const blueprint = await findBlueprintByName(name);

    if (!blueprint) {
      await notify({
        kind: "warning",
        title: t("received"),
        body: t("unknownBody", { name }),
      });
      return;
    }

    // Nothing to ask: the account already says so.
    if (blueprint.owned) return;

    await notify({
      kind: "info",
      title: t("received"),
      body: t("offerBody", { name: blueprint.name }),
      timeoutMs: OFFER_TIMEOUT_MS,
      action: {
        label: t("add"),
        event: GAME_LOG_ADD_BLUEPRINT_EVENT,
        payload: {
          blueprintId: blueprint.id,
          name: blueprint.name,
          slug: blueprint.slug,
        } satisfies AddFromLog,
      },
      route: `/blueprints/${encodeURIComponent(blueprint.slug)}`,
    });
  } catch (error) {
    console.error("cannot look up a blueprint from the game log", error);
    await notify({
      kind: "error",
      title: t("received"),
      body: t("lookupFailedBody", { name }),
    });
  }
}

/**
 * A contract completed in game, offered to the Job Board contract it may fill.
 * Silent when none matches: most missions have nothing to do with the orgs.
 */
async function offerContract(
  mission: MissionCompleted,
  userId: string,
  queryClient: QueryClient,
): Promise<void> {
  try {
    const key = [...MY_JOB_BOARD_KEY, userId];
    const summary =
      queryClient.getQueryData<AppJobBoardSummary>(key) ?? (await getMyJobBoard());
    const [contract] = contractsForMission(mission.title, [
      ...summary.mine,
      ...summary.open.filter(
        (open) => !summary.mine.some((mine) => mine.id === open.id),
      ),
    ]);
    if (!contract) return;

    const params = new URLSearchParams({ mission: mission.title });
    if (mission.missionId) params.set("run", mission.missionId);
    params.set("at", mission.loggedAt);
    const t = translator("JobBoard.gameLog");
    await notify({
      kind: "info",
      title: t("title"),
      body: t("body", { mission: mission.title, contract: contract.title }),
      timeoutMs: OFFER_TIMEOUT_MS,
      route: `/job-board/${contract.id}?${params.toString()}`,
    });
  } catch (error) {
    console.error("cannot match a mission to the Job Board", error);
  }
}
