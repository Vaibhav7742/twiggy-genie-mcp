import { getDb } from "../db/database.js";
import { config } from "../utils/config.js";
import { advanceOrderStatus } from "./service.js";

let timer: NodeJS.Timeout | null = null;

export function startOrderSimulator(): void {
  if (timer) return;
  if (config.orderSimIntervalMs <= 0) return;

  timer = setInterval(() => {
    try {
      const db = getDb();
      const activeOrders = db
        .prepare(
          `SELECT id, status, updated_at FROM orders
           WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')`
        )
        .all();

      const now = Date.now();
      for (const row of activeOrders) {
        const updatedAt = new Date(String(row.updated_at)).getTime();
        if (now - updatedAt >= config.orderSimIntervalMs) {
          advanceOrderStatus(String(row.id), undefined, db);
        }
      }
    } catch {
      // Keep simulator resilient across transient DB closes during tests.
    }
  }, Math.max(500, Math.min(config.orderSimIntervalMs, 2000)));

  timer.unref?.();
}

export function stopOrderSimulator(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
