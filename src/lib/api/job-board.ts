import { apiRequest } from "@/lib/api-client";
import type {
  AppJobBoardSummary,
  ContractDetail,
  ContractKind,
  ContractNotice,
  DeliveryHow,
  JobBoardSummary,
  JobBoardTab,
  MeritRow,
  OrgContract,
  ReviewItem,
} from "@/types/job-board";

/**
 * The Job Board of the reader's organizations, on Nexus Tools
 * (`app/api/job-board`, `app/api/orgs/:orgId/job-board`). Publishing and
 * editing a contract stay on the site: the app opens it there.
 */

/** Mine, the open contracts of my orgs and, since `since`, what to notify. */
export function getMyJobBoard(since?: string) {
  return apiRequest<AppJobBoardSummary>("/api/me/job-board", {
    params: { since },
  });
}

export function listOrgJobBoard(
  orgId: string,
  filters: { tab?: JobBoardTab; kind?: ContractKind; q?: string } = {},
) {
  return apiRequest<JobBoardSummary>(
    `/api/orgs/${encodeURIComponent(orgId)}/job-board`,
    { params: { tab: filters.tab, kind: filters.kind, q: filters.q } },
  );
}

export function listReviewQueue(orgId: string) {
  return apiRequest<{ items: ReviewItem[] }>(
    `/api/orgs/${encodeURIComponent(orgId)}/job-board/review`,
  );
}

export function getMeritRanking(orgId: string, month?: string) {
  return apiRequest<{ month: string; rows: MeritRow[] }>(
    `/api/orgs/${encodeURIComponent(orgId)}/job-board/merit`,
    { params: { month } },
  );
}

export function getContractDetail(id: string) {
  return apiRequest<ContractDetail>(
    `/api/job-board/${encodeURIComponent(id)}`,
  );
}

/** Closes or reopens a contract (editors). */
export function changeContract(id: string, action: "close" | "reopen") {
  return apiRequest<OrgContract>(`/api/job-board/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: { action },
  });
}

/** Engages on a contract, or updates the promise and the patrol slots. */
export function takeContract(
  id: string,
  input: { promised?: number | null; slotIds?: string[] },
) {
  return apiRequest<OrgContract>(
    `/api/job-board/${encodeURIComponent(id)}/parts`,
    { method: "POST", body: input },
  );
}

/** Leaves a contract, or only gives a slot back. */
export function leaveContract(id: string, slotId?: string) {
  return apiRequest<void>(`/api/job-board/${encodeURIComponent(id)}/parts`, {
    method: "DELETE",
    params: { slot: slotId },
  });
}

export type PatrolFix = { x: number; y: number; z: number; at: number };

export type DeliveryInput = {
  quantity: number;
  quality?: number | null;
  how?: DeliveryHow;
  note?: string | null;
  inventoryItemId?: string | null;
  slotId?: string | null;
  proof?: {
    gameLog?: { missionTitle: string; runId?: string | null; at?: string };
    patrol?: { start: string; end: string; fixes: PatrolFix[] };
  };
};

export function declareDelivery(id: string, input: DeliveryInput) {
  return apiRequest<ContractDetail["deliveries"][number]>(
    `/api/job-board/${encodeURIComponent(id)}/deliveries`,
    { method: "POST", body: input },
  );
}

export type ReviewAction =
  | { action: "validate"; quantity?: number }
  | { action: "refuse"; reason?: string }
  | { action: "pay" }
  | { action: "withdraw" };

export function reviewDelivery(deliveryId: string, input: ReviewAction) {
  return apiRequest<ContractDetail["deliveries"][number]>(
    `/api/job-board/deliveries/${encodeURIComponent(deliveryId)}`,
    { method: "PATCH", body: input },
  );
}

export function getJobNotices() {
  return apiRequest<{
    notices: ContractNotice[];
    unseen: number;
    alertsOff: boolean;
  }>("/api/me/job-notices");
}

export function markJobNoticesSeen() {
  return apiRequest<void>("/api/me/job-notices", { method: "POST", body: {} });
}
