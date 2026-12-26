import { useState } from "react";
import { X } from "lucide-react";
import { apiRequest, type UserProfile } from "../lib/api";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "shellfish", "dairy", "gluten", "egg", "soy"];

export function ProfileModal({
  user,
  onClose,
  onUpdated,
}: {
  user: UserProfile;
  onClose: () => void;
  onUpdated: (user: UserProfile) => void;
}) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<string>(user.diet);
  const [budget, setBudget] = useState(String(user.budget));
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [saving, setSaving] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{ user: UserProfile }>("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({
          name,
          city,
          address,
          diet,
          allergens,
          budget: Number(budget) || 500,
        }),
      });
      onUpdated(res.user);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h3>Profile & Safety Guardrails</h3>
            <p style={{ fontSize: "0.82rem", color: "var(--ink-muted)", marginTop: 2 }}>
              Enforced on every MCP tool call and REST cart action.
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form className="modal-body" onSubmit={save}>
          <div className="field">
            <label>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>

          <div className="field-row">
            <div className="field">
              <label>City</label>
              <select value={city} onChange={(e) => setCity(e.target.value)}>
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Diet</label>
              <select value={diet} onChange={(e) => setDiet(e.target.value)}>
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label>Delivery address</label>
            <input value={address} onChange={(e) => setAddress(e.target.value)} required />
          </div>

          <div className="field">
            <label>Default budget (₹)</label>
            <input type="number" min={100} value={budget} onChange={(e) => setBudget(e.target.value)} />
          </div>

          <div className="field">
            <label>Allergens strictly blocked in code</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
              {ALLERGENS.map((a) => (
                <button
                  type="button"
                  key={a}
                  className={`chip chip-btn ${allergens.includes(a) ? "selected" : ""}`}
                  onClick={() => toggleAllergen(a)}
                >
                  {a.replace("_", " ")}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : "Save profile"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
