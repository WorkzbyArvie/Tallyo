"use client";

import { api, ApiError } from "../api";
import type { OrderDto } from "../types";
import { outboxStore } from "./idb";

/**
 * Offline sales outbox.
 *
 * A sale made offline is stored with TWO idempotency keys (create order, cash payment).
 * Sync replays both requests in order. Because the server keeps an IdempotencyRecord
 * per key, a replay after a timeout or crash can never create a second order or a
 * second payment. The server assigns the real (gap-free) receipt number at sync time;
 * the customer's printed slip carries the offline reference until then.
 *
 * Errors:
 *  - network / 5xx / session expired  -> stop, keep the entry, try again later
 *  - any other 4xx                    -> mark "failed" with the message for a manager
 */
export interface OutboxSale {
  id: string; // also the offline reference printed on the slip (short form)
  createdAt: string;
  staffId: string;
  staffName: string;
  orderKey: string;
  paymentKey: string;
  cart: unknown;
  tendered: string;
  total: string;
  status: "pending" | "failed" | "review";
  error?: string;
  orderId?: string;
  receiptNumber?: string | null;
}

export const offlineRef = (id: string) => `OFF-${id.slice(0, 8).toUpperCase()}`;

const listeners = new Set<() => void>();
export function onOutboxChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const notify = () => listeners.forEach((l) => l());

export async function enqueueSale(sale: Omit<OutboxSale, "status">): Promise<void> {
  await outboxStore.put({ ...sale, status: "pending" });
  notify();
}

export const listOutbox = () => outboxStore.all<OutboxSale>().catch(() => [] as OutboxSale[]);

export async function dismissOutbox(id: string) {
  await outboxStore.del(id);
  notify();
}

/** Put a failed entry back in the queue (after fixing the cause, e.g. reopening the shift). */
export async function retryOutbox(id: string) {
  const sale = (await listOutbox()).find((s) => s.id === id);
  if (sale) await outboxStore.put({ ...sale, status: "pending", error: undefined });
  notify();
}

const retryable = (e: unknown) => !(e instanceof ApiError) || e.code === "NETWORK" || e.status >= 500 || e.code === "UNAUTHENTICATED" || e.code === "OFFLINE_UNAVAILABLE";

let running: Promise<{ sent: number; failed: number; remaining: number }> | null = null;

/** Send pending sales in the order they were made. Single-flight. */
export function syncOutbox(): Promise<{ sent: number; failed: number; remaining: number }> {
  running ??= (async () => {
    let sent = 0;
    let failed = 0;
    try {
      for (const sale of await listOutbox()) {
        if (sale.status !== "pending") continue;
        let orderId = sale.orderId;
        try {
          const order = await api<OrderDto>("/api/pos/orders", { body: { idempotencyKey: sale.orderKey, cart: sale.cart, clientCreatedAt: sale.createdAt } });
          orderId = order.id;
          const paid = await api<{ order: OrderDto }>(`/api/pos/orders/${order.id}/payments`, { body: { method: "CASH", idempotencyKey: sale.paymentKey, tendered: sale.tendered, offline: true } });
          if (paid.order.status === "COMPLETED") {
            await outboxStore.del(sale.id);
            sent += 1;
          } else {
            // Prices changed between the sale and the sync: the order stays partly paid.
            await outboxStore.put({ ...sale, status: "review", orderId: order.id, error: `Total on sync is ${paid.order.totalAmount} (paid ${paid.order.amountPaid}). Finish it under Open orders.` });
            failed += 1;
          }
        } catch (e) {
          if (retryable(e)) break;
          await outboxStore.put({ ...sale, ...(orderId ? { orderId } : {}), status: "failed", error: e instanceof ApiError ? e.message : "Rejected by the server" });
          failed += 1;
        }
      }
    } finally {
      running = null;
      notify();
    }
    const remaining = (await listOutbox()).filter((s) => s.status === "pending").length;
    return { sent, failed, remaining };
  })();
  return running;
}
