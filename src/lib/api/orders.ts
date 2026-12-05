import { apiRequest } from "@/lib/api-client";
import type {
  AppOrderDetail,
  AppOrdersSummary,
  OrderCommand,
} from "@/types/nexus";

/**
 * The reader's marketplace orders (see `GET /api/me/orders` in Nexus Tools):
 * those they placed, those their shops received, and what happened to them
 * since `since`.
 */
export function getMyOrders(since?: string) {
  return apiRequest<AppOrdersSummary>("/api/me/orders", {
    params: { since },
  });
}

/** One order, seen from the reader's side: thread, steps, rendez-vous. */
export function getOrderDetail(orderId: string) {
  return apiRequest<AppOrderDetail>(
    `/api/me/orders/${encodeURIComponent(orderId)}`,
  );
}

/**
 * Writes in an order's thread, takes a step (confirm, quote, ready…) or, for
 * the shop, sets the rendez-vous. Answers the order as it now stands.
 */
export function sendOrderCommand(orderId: string, command: OrderCommand) {
  return apiRequest<AppOrderDetail>(
    `/api/me/orders/${encodeURIComponent(orderId)}`,
    { method: "POST", body: command },
  );
}
