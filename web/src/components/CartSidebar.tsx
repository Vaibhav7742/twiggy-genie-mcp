import { AlertTriangle, Clock, ShieldCheck, ShoppingBag, Trash2 } from "lucide-react";
import type { CartSummary, PendingConfirm } from "../lib/api";

export function CartSidebar({
  cart,
  pendingConfirm,
  onUpdateQty,
  onClear,
  onPreview,
  onPlaceOrder,
  busy,
}: {
  cart: CartSummary | null;
  pendingConfirm: PendingConfirm | null;
  onUpdateQty: (dishId: string, qty: number) => void;
  onClear: () => void;
  onPreview: () => void;
  onPlaceOrder: (confirmHighValue: boolean) => void;
  busy: boolean;
}) {
  const items = cart?.items ?? [];
  const budgetPct = cart && cart.budget > 0 ? Math.min(100, Math.round((cart.total / cart.budget) * 100)) : 0;

  return (
    <aside className="cart-sidebar" aria-label="Live Cart">
      <div className="cart-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <ShoppingBag size={18} color="var(--accent)" />
          <h3 style={{ fontSize: "1rem" }}>Live Cart</h3>
          {cart && cart.item_count > 0 && (
            <span className="chip chip-accent" style={{ padding: "1px 8px" }}>
              {cart.item_count}
            </span>
          )}
        </div>
        {items.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClear} disabled={busy} title="Clear cart">
            <Trash2 size={14} />
          </button>
        )}
      </div>

      <div className="cart-body">
        {items.length === 0 ? (
          <div style={{ textAlign: "center", padding: "48px 16px", color: "var(--ink-muted)" }}>
            <ShoppingBag size={30} style={{ opacity: 0.35, marginBottom: 10 }} />
            <p style={{ fontWeight: 600, color: "var(--ink-secondary)", fontSize: "0.92rem" }}>Your cart is empty</p>
            <p style={{ fontSize: "0.82rem", marginTop: 4 }}>
              Ask Genie to build an order or add safe dishes from Browse.
            </p>
          </div>
        ) : (
          <>
            <div style={{ marginBottom: 10, paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
              <div style={{ fontWeight: 700, fontSize: "0.9rem" }}>{cart?.restaurant_name}</div>
              <div style={{ fontSize: "0.78rem", color: "var(--ink-muted)", display: "flex", alignItems: "center", gap: 8, marginTop: 2 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                  <Clock size={12} /> ETA ~{cart?.eta_minutes} mins
                </span>
                <span>· {cart?.distance_km} km</span>
              </div>
            </div>

            {items.map((item) => (
              <div key={item.dish_id} className="cart-item">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: "0.87rem", display: "flex", alignItems: "center", gap: 6 }}>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 2,
                        flexShrink: 0,
                        background:
                          item.veg_type === "veg"
                            ? "var(--veg)"
                            : item.veg_type === "egg"
                              ? "var(--amber)"
                              : "var(--danger)",
                      }}
                    />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {item.name}
                    </span>
                  </div>
                  <div style={{ fontSize: "0.76rem", color: "var(--ink-muted)", marginTop: 2 }}>
                    ₹{item.unit_price} · spice {item.spice_level}/5
                    {item.jain_friendly ? " · Jain" : ""}
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 5 }}>
                  <div className="qty-stepper">
                    <button type="button" onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)} disabled={busy}>
                      −
                    </button>
                    <span>{item.quantity}</span>
                    <button type="button" onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)} disabled={busy}>
                      +
                    </button>
                  </div>
                  <strong style={{ fontSize: "0.84rem" }}>₹{item.line_total}</strong>
                </div>
              </div>
            ))}
          </>
        )}
      </div>

      {cart && items.length > 0 && (
        <div className="cart-footer">
          <div className="bill-row">
            <span>Subtotal</span>
            <span>₹{cart.subtotal}</span>
          </div>
          <div className="bill-row">
            <span>Delivery fee {cart.delivery_fee === 0 ? "(Free)" : ""}</span>
            <span>₹{cart.delivery_fee}</span>
          </div>
          <div className="bill-row">
            <span>GST (5%)</span>
            <span>₹{cart.taxes}</span>
          </div>
          <div className="bill-row total">
            <span>To Pay</span>
            <span>₹{cart.total}</span>
          </div>

          <div className="budget-meter">
            <div
              className={`budget-meter-fill ${
                cart.requires_high_value_confirm ? "danger" : !cart.within_budget ? "warn" : ""
              }`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
          <div style={{ fontSize: "0.74rem", color: "var(--ink-muted)", marginBottom: 10 }}>
            Budget: ₹{cart.total} / ₹{cart.budget}
          </div>

          {cart.requires_high_value_confirm && (
            <div
              style={{
                background: "var(--amber-soft)",
                border: "1px solid #e9be69",
                borderRadius: "var(--radius-sm)",
                padding: "8px 10px",
                fontSize: "0.78rem",
                color: "var(--amber)",
                display: "flex",
                gap: 6,
                marginBottom: 10,
              }}
            >
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>Over ₹2,000 safety limit. Double confirmation is enforced in code.</span>
            </div>
          )}

          {pendingConfirm ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{
                  fontSize: "0.74rem",
                  color: "var(--veg)",
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  fontFamily: "var(--font-mono)",
                }}
              >
                <ShieldCheck size={13} />
                {pendingConfirm.confirmationId}
              </div>
              <button
                type="button"
                className="btn btn-safe btn-block"
                onClick={() => onPlaceOrder(pendingConfirm.requiresHighValueConfirm)}
                disabled={busy}
              >
                {pendingConfirm.requiresHighValueConfirm
                  ? `Confirm High-Value ₹${pendingConfirm.total}`
                  : `Place Order · ₹${pendingConfirm.total}`}
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-primary btn-block" onClick={onPreview} disabled={busy}>
              Preview & Get Confirmation ID
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
