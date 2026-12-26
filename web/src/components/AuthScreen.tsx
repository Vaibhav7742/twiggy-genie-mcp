import { useState } from "react";
import { ShieldCheck, Sparkles } from "lucide-react";
import { apiRequest, type UserProfile } from "../lib/api";
import { PasswordField, checkPasswordStrength } from "./PasswordField";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "shellfish", "dairy", "gluten", "egg", "soy"];

export function AuthScreen({ onAuth }: { onAuth: (user: UserProfile, token: string) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState("veg");
  const [budget, setBudget] = useState("500");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const passwordMismatch =
    mode === "signup" && confirmPassword.length > 0 && confirmPassword !== password;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (mode === "signup") {
      const strength = checkPasswordStrength(password);
      if (!strength.valid) {
        setError("Please use a stronger password (8+ chars, upper & lowercase, number, and symbol).");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }
    setLoading(true);
    try {
      const payload =
        mode === "login"
          ? { email, password }
          : { email, password, name, city, diet, budget: Number(budget) || 500, allergens };
      const res = await apiRequest<{ user: UserProfile; token: string }>(
        mode === "login" ? "/api/auth/login" : "/api/auth/signup",
        { method: "POST", body: JSON.stringify(payload) },
        null
      );
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  const loginDemo = async () => {
    setError("");
    setLoading(true);
    try {
      const res = await apiRequest<{ user: UserProfile; token: string }>(
        "/api/auth/login",
        {
          method: "POST",
          body: JSON.stringify({ email: "demo@twiggy.in", password: "TwiggyDemo123!" }),
        },
        null
      );
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-visual">
        <img src="/hero-feast.jpg" alt="Warm Indian feast with masala dosa and saffron biryani" />
        <div className="auth-visual-content">
          <div className="brand-mark">
            <span className="brand-dot" />
            Twiggy
          </div>
          <h1>Order food by chat — safely, every time.</h1>
          <p>
            One commerce platform, one remote Streamable HTTP MCP server, and Genie — your
            diet-, allergen-, and budget-aware AI food assistant across 6 Indian cities.
          </p>
        </div>
      </div>

      <div className="auth-panel">
        <div className="auth-card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div className="brand-mark" style={{ fontSize: "1.5rem" }}>
              <span className="brand-dot" />
              Twiggy Genie
            </div>
            <span className="chip chip-veg">
              <ShieldCheck size={13} /> MCP Safe
            </span>
          </div>

          <div className="auth-tabs">
            <button
              type="button"
              id="tab-login"
              className={`auth-tab ${mode === "login" ? "active" : ""}`}
              onClick={() => {
                setMode("login");
                setError("");
                setConfirmPassword("");
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              id="tab-signup"
              className={`auth-tab ${mode === "signup" ? "active" : ""}`}
              onClick={() => {
                setMode("signup");
                setError("");
              }}
            >
              Create account
            </button>
          </div>

          <form onSubmit={submit}>
            {mode === "signup" && (
              <div className="field">
                <label htmlFor="auth-name">Full name</label>
                <input
                  id="auth-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Priya Nair"
                />
              </div>
            )}

            <div className="field">
              <label htmlFor="auth-email">Email</label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>

            <PasswordField
              id="auth-password"
              label="Password"
              value={password}
              onChange={setPassword}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              minLength={mode === "login" ? 1 : 8}
              showStrength={mode === "signup"}
              placeholder={mode === "login" ? "Enter your password" : "Min 8 chars, Aa, 0-9, symbol"}
            />

            {mode === "signup" && (
              <PasswordField
                id="auth-confirm-password"
                label="Confirm password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                autoComplete="new-password"
                placeholder="Re-enter your password"
                errorText={passwordMismatch ? "Passwords do not match." : undefined}
              />
            )}

            {mode === "signup" && (
              <>
                <div className="field-row">
                  <div className="field">
                    <label htmlFor="auth-city">City</label>
                    <select id="auth-city" value={city} onChange={(e) => setCity(e.target.value)}>
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="auth-diet">Diet</label>
                    <select id="auth-diet" value={diet} onChange={(e) => setDiet(e.target.value)}>
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="auth-budget">Default budget (₹)</label>
                  <input
                    id="auth-budget"
                    type="number"
                    min={100}
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label>Allergens to strictly block in code</label>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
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
              </>
            )}

            {error && (
              <div
                style={{
                  background: "var(--danger-soft)",
                  color: "var(--danger)",
                  padding: "9px 12px",
                  borderRadius: "var(--radius-sm)",
                  fontSize: "0.84rem",
                  marginBottom: 12,
                }}
              >
                {error}
              </div>
            )}

            <button type="submit" id="auth-submit-btn" className="btn btn-primary btn-block" disabled={loading}>
              {loading ? "Working..." : mode === "login" ? "Sign in to Twiggy" : "Create safe profile"}
            </button>
          </form>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              margin: "16px 0",
              color: "var(--ink-muted)",
              fontSize: "0.78rem",
            }}
          >
            <span style={{ flex: 1, height: 1, background: "var(--border)" }} />
            <span>or try instantly</span>
            <span style={{ flex: 1, height: 1, background: "var(--border)" }} />
          </div>

          <button
            type="button"
            id="demo-login-btn"
            className="btn btn-secondary btn-block"
            onClick={loginDemo}
            disabled={loading}
          >
            <Sparkles size={15} color="var(--accent)" />
            Continue as Demo User (Veg · No Peanut)
          </button>
          <p style={{ fontSize: "0.74rem", color: "var(--ink-muted)", marginTop: 10, textAlign: "center" }}>
            <code>demo@twiggy.in</code> · <code>TwiggyDemo123!</code> · Bengaluru
          </p>
        </div>
      </div>
    </div>
  );
}
