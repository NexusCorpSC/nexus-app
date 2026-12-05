import { emit } from "@tauri-apps/api/event";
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
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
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
      .map(normalized);
    return names.some(
      (name) => name === seen || name.includes(seen) || seen.includes(name),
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

export async function startPatrol(
  contract: Pick<OrgContract, "id" | "title">,
  slotId: string | null,
): Promise<StoredPatrol> {
  const patrol: StoredPatrol = {
    contractId: contract.id,
    title: contract.title,
    slotId,
    start: new Date().toISOString(),
    fixes: [],
  };
  await setStoredPatrol(patrol);
  await emit(PATROL_EVENT, patrol);
  return patrol;
}

export async function stopPatrol(): Promise<void> {
  await setStoredPatrol(null);
  await emit(PATROL_EVENT, null);
}

/** Adds an NPS fix to the patrol in progress, if any. */
export async function recordPatrolFix(fix: {
  x: number;
  y: number;
  z: number;
  at: number;
}): Promise<void> {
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
}
