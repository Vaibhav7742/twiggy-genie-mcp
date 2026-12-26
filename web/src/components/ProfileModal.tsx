import { useState } from "react";
import { KeyRound, X } from "lucide-react";
import { apiRequest, type UserProfile } from "../lib/api";
import { PasswordField, checkPasswordStrength } from "./PasswordField";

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

  const [showPwSection, setShowPwSection] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [pwError, setPwError] = useState("");
  const [pwSuccess, setPwSuccess] = useState("");
  const [pwSaving, setPwSaving] = useState(false);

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

  const handlePasswordChange = async () => {
    setPwError("");
    setPwSuccess("");
    if (!currentPassword) {
      setPwError("Enter your current password.");
      return;
    }
    const strength = checkPasswordStrength(newPassword);
    if (!strength.valid) {
      setPwError("Use 8+ chars with uppercase, lowercase, number, and symbol.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError("New passwords do not match.");
      return;
    }
    setPwSaving(true);
    try {
      await apiRequest("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setPwSuccess("Password updated successfully!");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
    } catch (err) {
      setPwError(err instanceof Error ? err.message : "Could not change password.");
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 500 }}
        role="dialog"
        aria-modal="true"
        aria-label="Profile & Safety Guardrails"
        onClick={(e) => e.stopPropagation()}
      >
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

          <div className="modal-section-divider">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setShowPwSection((s) => !s);
                setPwError("");
                setPwSuccess("");
              }}
            >
              <KeyRound size={14} /> {showPwSection ? "Hide password settings" : "Change password"}
            </button>

            {showPwSection && (
              <div style={{ marginTop: 12 }}>
                <PasswordField
                  id="pw-current"
                  label="Current password"
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  autoComplete="current-password"
                  required={false}
                  placeholder="Enter current password"
                />
                <PasswordField
                  id="pw-new"
                  label="New password"
                  value={newPassword}
                  onChange={setNewPassword}
                  autoComplete="new-password"
                  required={false}
                  showStrength
                  placeholder="Min 8 chars, Aa, 0-9, symbol"
                />
                <PasswordField
                  id="pw-confirm"
                  label="Confirm new password"
                  value={confirmNewPassword}
                  onChange={setConfirmNewPassword}
                  autoComplete="new-password"
                  required={false}
                  placeholder="Re-enter new password"
                  errorText={
                    confirmNewPassword.length > 0 && confirmNewPassword !== newPassword
                      ? "New passwords do not match."
                      : undefined
                  }
                />
                {pwError && (
                  <p className="pw-error" style={{ marginBottom: 8 }}>
                    {pwError}
                  </p>
                )}
                {pwSuccess && (
                  <p style={{ fontSize: "0.8rem", color: "var(--veg)", fontWeight: 600, marginBottom: 8 }}>
                    {pwSuccess}
                  </p>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handlePasswordChange()}
                  disabled={pwSaving}
                >
                  {pwSaving ? "Updating..." : "Update password"}
                </button>
              </div>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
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
