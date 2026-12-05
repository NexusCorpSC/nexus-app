import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ApiError } from "@/lib/api-client";
import {
  getStoredPatrol,
  setStoredPatrol,
  type StoredPatrol,
} from "@/lib/settings";
import {
  CONTRACT_ERRORS,
  type AppOpenContract,
  type ContractErrorCode,
  type OrgContract,
} from "@/types/job-board";

/** My engagements and the open contracts of my orgs, refreshed by the watcher. */
export const MY_JOB_BOARD_KEY = ["my-job-board"] as const;

/** One org's board, one query per set of filters. */
export const ORG_JOB_BOARD_KEY = ["org-job-board"] as const;

/** One contract's detail. */
export const contractDetailKey = (id: string) => ["contract", id] as const;

/** The app's screen for a contract, and for a delivery on it. */
export function contractRoute(id: string, deliveryId?: string): string {
  return `/job-board/${id}${deliveryId ? `?delivery=${deliveryId}` : ""}`;
}

/** The site's path for a contract (`/orgs/…/job-board/…`), turned into the app's. */
export function routeOfContractPath(path: string): string {
  const match =
    /^\/orgs\/[^/]+\/job-board\/([^/#?]+)(?:#livraison-([^/?]+))?/.exec(path);
  if (match && match[1] !== "new") return contractRoute(match[1], match[2]);
  return "/job-board";
}

/** The known refusals of the API, by their code; null for anything else. */
export function contractErrorCode(error: unknown): ContractErrorCode | null {
  if (!(error instanceof ApiError)) return null;
  const code = (error.body as { error?: unknown } | undefined)?.error;
  return (CONTRACT_ERRORS as readonly unknown[]).includes(code)
    ? (code as ContractErrorCode)
    : null;
}

function normalized(text: string): string {
  // Lettres et chiffres seulement, mots séparés par une espace.
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Whether `words` appear in `text` as whole words, in order. */
function containsWords(text: string, words: string): boolean {
  return ` ${text} `.includes(` ${words} `);
}

/**
 * The open mission contracts a contract completed in game may fill: the
 * mission's title, or the contract's, read on the HUD. Those I am engaged on
 * come first.
 */
export function contractsForMission(
  title: string,
  contracts: (AppOpenContract | OrgContract)[],
): (AppOpenContract | OrgContract)[] {
  const seen = normalized(title);
  if (!seen) return [];
  const matches = contracts.filter((contract) => {
    if (contract.kind !== "mission") return false;
    if (contract.status !== "OPEN" && contract.status !== "TAKEN") return false;
    const names = [contract.mission?.title, contract.title]
      .filter((name): name is string => Boolean(name))
      .map(normalized)
      .filter(Boolean);
    // Mots entiers : « Ice » ne doit pas répondre à « Office Delivery ».
    return names.some(
      (name) => name === seen || containsWords(name, seen) || containsWords(seen, name),
    );
  });
  return matches.sort(
    (a, b) => Number(Boolean(b.myPart?.engaged)) - Number(Boolean(a.myPart?.engaged)),
  );
}

/** Tells every window the patrol changed: the overlay and the detail redraw. */
export const PATROL_EVENT = "job-board://patrol";

/** At most one fix kept per this many milliseconds, and this many in all. */
const FIX_SPACING_MS = 15_000;
const MAX_FIXES = 500;

/** Asks the main window to start or stop a patrol: it alone writes `jobPatrol`. */
export const PATROL_REQUEST_EVENT = "job-board://patrol-request";

export type PatrolRequest =
  | { action: "start"; contractId: string; title: string; slotId: string | null }
  | { action: "stop" };

/**
 * Every write to the stored patrol goes through this queue, in the main
 * window: a fix, a start and a stop never overwrite one another. The other
 * windows send a {@link PatrolRequest} instead (`use-job-board-watcher.ts`).
 */
let patrolQueue: Promise<unknown> = Promise.resolve();

function queued<T>(task: () => Promise<T>): Promise<T> {
  const next = patrolQueue.then(task, task);
  patrolQueue = next.catch(() => {});
  return next;
}

function isMainWindow(): boolean {
  return getCurrentWindow().label === "main";
}

/** Runs a request from another window. Main window only. */
export function applyPatrolRequest(request: PatrolRequest): Promise<void> {
  return queued(async () => {
    const patrol: StoredPatrol | null =
      request.action === "start"
        ? {
            contractId: request.contractId,
            title: request.title,
            slotId: request.slotId,
            start: new Date().toISOString(),
            fixes: [],
          }
        : null;
    await setStoredPatrol(patrol);
    await emit(PATROL_EVENT, patrol);
  });
}

export async function startPatrol(
  contract: Pick<OrgContract, "id" | "title">,
  slotId: string | null,
): Promise<void> {
  const request: PatrolRequest = {
    action: "start",
    contractId: contract.id,
    title: contract.title,
    slotId,
  };
  if (isMainWindow()) await applyPatrolRequest(request);
  else await emit(PATROL_REQUEST_EVENT, request);
}

export async function stopPatrol(): Promise<void> {
  if (isMainWindow()) await applyPatrolRequest({ action: "stop" });
  else await emit(PATROL_REQUEST_EVENT, { action: "stop" } satisfies PatrolRequest);
}

/** Adds an NPS fix to the patrol in progress, if any. Main window only. */
export function recordPatrolFix(fix: {
  x: number;
  y: number;
  z: number;
  at: number;
}): Promise<void> {
  return queued(async () => {
    const patrol = await getStoredPatrol();
    if (!patrol) return;
    const last = patrol.fixes[patrol.fixes.length - 1];
    if (last && fix.at - last.at < FIX_SPACING_MS) return;
    if (patrol.fixes.length >= MAX_FIXES) return;
    const next = {
      ...patrol,
      fixes: [...patrol.fixes, { x: fix.x, y: fix.y, z: fix.z, at: fix.at }],
    };
    await setStoredPatrol(next);
    await emit(PATROL_EVENT, next);
  });
}
