import { useEffect, useState } from "react";
import { Copy, Plus, Users } from "lucide-react";
import { apiRequest } from "../lib/api";

interface GroupOrderData {
  id: string;
  code: string;
  title: string;
  restaurant_id: string | null;
  status: string;
  items: {
    id: number;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    restaurant_name: string;
    price: number;
    quantity: number;
    line_total: number;
  }[];
  subtotal: number;
  item_count: number;
}

export function GroupOrderView({
  initialCode,
  onNotify,
}: {
  initialCode?: string;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [title, setTitle] = useState("Friday Team Lunch");
  const [lookupCode, setLookupCode] = useState(initialCode || "");
  const [group, setGroup] = useState<GroupOrderData | null>(null);
  const [friendName, setFriendName] = useState("");
  const [dishId, setDishId] = useState("D0001");
  const [qty, setQty] = useState(1);

  const loadGroup = async (code: string) => {
    try {
      const data = await apiRequest<GroupOrderData>(`/api/group-orders/${code.trim()}`, {}, null);
      setGroup(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Group order not found", true);
    }
  };

  useEffect(() => {
    if (initialCode) void loadGroup(initialCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCode]);

  const createGroup = async () => {
    try {
      const data = await apiRequest<GroupOrderData>("/api/group-orders", {
        method: "POST",
        body: JSON.stringify({ title }),
      });
      await loadGroup(data.code);
      setLookupCode(data.code);
      onNotify(`Group link ready! Share code ${data.code}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to create group order", true);
    }
  };

  const addFriendItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!group) return;
    try {
      const data = await apiRequest<GroupOrderData>(
        `/api/group-orders/${group.code}/items`,
        {
          method: "POST",
          body: JSON.stringify({
            participant_name: friendName.trim() || "Friend",
            dish_id: dishId.trim().toUpperCase(),
            quantity: qty,
          }),
        },
        null
      );
      setGroup(data);
      setFriendName("");
      onNotify("Added item to group cart!");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not add item", true);
    }
  };

  const shareUrl = group ? `${window.location.origin}/?group=${group.code}` : "";

  return (
    <div className="page-scroll">
      <div className="page-inner" style={{ maxWidth: 820 }}>
        <div className="page-header">
          <div>
            <h2>Group Orders (Bonus)</h2>
            <p style={{ fontSize: "0.88rem", color: "var(--ink-secondary)", marginTop: 3 }}>
              Create a shareable link so friends can add their dishes to one combined order.
            </p>
          </div>
          <span className="chip chip-accent">
            <Users size={13} /> Shared Link
          </span>
        </div>

        <div className="field-row" style={{ marginBottom: 20 }}>
          <div className="panel-card">
            <h3 style={{ fontSize: "1rem", marginBottom: 10 }}>Start a new group cart</h3>
            <div className="field">
              <label>Order title</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <button type="button" className="btn btn-primary" onClick={() => void createGroup()}>
              <Plus size={15} /> Create Shareable Link
            </button>
          </div>

          <div className="panel-card">
            <h3 style={{ fontSize: "1rem", marginBottom: 10 }}>Join existing group cart</h3>
            <div className="field">
              <label>Group code</label>
              <input
                value={lookupCode}
                onChange={(e) => setLookupCode(e.target.value)}
                placeholder="e.g. A1B2C3D4"
              />
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => lookupCode && void loadGroup(lookupCode)}
            >
              Open Group Cart
            </button>
          </div>
        </div>

        {group && (
          <div className="panel-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
              <div>
                <h3>{group.title}</h3>
                <p style={{ fontSize: "0.82rem", color: "var(--ink-muted)", marginTop: 2 }}>
                  Code: <code>{group.code}</code> · {group.item_count} item(s) · Subtotal ₹{group.subtotal}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  void navigator.clipboard.writeText(shareUrl);
                  onNotify("Shareable link copied!");
                }}
              >
                <Copy size={13} /> Copy Link
              </button>
            </div>

            <form
              onSubmit={addFriendItem}
              style={{
                display: "grid",
                gridTemplateColumns: "1.3fr 1fr 80px auto",
                gap: 8,
                marginTop: 16,
                paddingTop: 14,
                borderTop: "1px solid var(--border)",
              }}
            >
              <input
                placeholder="Friend's name (e.g. Rohan)"
                value={friendName}
                onChange={(e) => setFriendName(e.target.value)}
                style={{ padding: "8px 10px", border: "1px solid var(--border-strong)", borderRadius: 8 }}
                required
              />
              <input
                placeholder="Dish ID (e.g. D0001)"
                value={dishId}
                onChange={(e) => setDishId(e.target.value)}
                style={{ padding: "8px 10px", border: "1px solid var(--border-strong)", borderRadius: 8 }}
                required
              />
              <input
                type="number"
                min={1}
                max={20}
                value={qty}
                onChange={(e) => setQty(Number(e.target.value))}
                style={{ padding: "8px 10px", border: "1px solid var(--border-strong)", borderRadius: 8 }}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Add
              </button>
            </form>

            <div style={{ marginTop: 16 }}>
              {group.items.length === 0 ? (
                <p style={{ fontSize: "0.85rem", color: "var(--ink-muted)" }}>
                  No items yet. Share the link above or add the first dish!
                </p>
              ) : (
                group.items.map((item) => (
                  <div key={item.id} className="dish-row">
                    <div>
                      <strong>{item.dish_name}</strong>{" "}
                      <span style={{ fontSize: "0.8rem", color: "var(--ink-muted)" }}>
                        ({item.dish_id}) · added by <strong>{item.participant_name}</strong>
                      </span>
                    </div>
                    <div>
                      {item.quantity}× ₹{item.price} = <strong>₹{item.line_total}</strong>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
