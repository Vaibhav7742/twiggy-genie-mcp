import { Clock, FastForward, XCircle } from "lucide-react";
import type { OrderRecord } from "../lib/api";

const STAGES = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "On the way" },
  { key: "DELIVERED", label: "Delivered" },
] as const;

export function OrderTimeline({
  order,
  onCancel,
  onAdvance,
}: {
  order: OrderRecord;
  onCancel?: (orderId: string) => void;
  onAdvance?: (orderId: string) => void;
}) {
  const isCancelled = order.status === "CANCELLED";
  const canCancel = ["PLACED", "ACCEPTED", "PREPARING"].includes(order.status);
  const canAdvance = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(order.status);
  const currentIdx = STAGES.findIndex((s) => s.key === order.status);
  const latestEvent = order.events?.[order.events.length - 1];

  return (
    <div className="inline-order-card">
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <strong style={{ fontSize: "0.95rem" }}>{order.restaurant_name}</strong>
            <span
              className={`chip ${
                isCancelled
                  ? "chip-danger"
                  : order.status === "DELIVERED"
                    ? "chip-veg"
                    : "chip-accent"
              }`}
            >
              {order.status.replace(/_/g, " ")}
            </span>
          </div>
          <div style={{ fontSize: "0.78rem", color: "var(--ink-muted)", marginTop: 2 }}>
            <span style={{ fontFamily: "var(--font-mono)" }}>{order.id}</span> · ₹{order.total} ·{" "}
            <Clock size={11} style={{ verticalAlign: "-1px" }} /> ETA ~{order.eta_minutes} mins
          </div>
        </div>

        <div style={{ display: "flex", gap: 6 }}>
          {canAdvance && onAdvance && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onAdvance(order.id)}>
              <FastForward size={13} /> Advance
            </button>
          )}
          {canCancel && onCancel && (
            <button type="button" className="btn btn-danger btn-sm" onClick={() => onCancel(order.id)}>
              <XCircle size={13} /> Cancel
            </button>
          )}
        </div>
      </div>

      {!isCancelled && (
        <div className="order-steps">
          {STAGES.map((stage, idx) => {
            const state = idx < currentIdx ? "done" : idx === currentIdx ? "active" : "";
            return (
              <div key={stage.key} className={`order-step ${state}`}>
                <div className="order-step-bar" />
                <span>{stage.label}</span>
              </div>
            );
          })}
        </div>
      )}

      {latestEvent && (
        <p style={{ fontSize: "0.81rem", color: "var(--ink-secondary)", marginTop: 10 }}>
          {latestEvent.message}
        </p>
      )}
    </div>
  );
}
