import { useState } from "react";
import { Copy, KeyRound, Plug, ShieldCheck } from "lucide-react";
import { apiRequest, getStoredToken, type UserProfile } from "../lib/api";

export function McpView({
  user,
  onNotify,
}: {
  user: UserProfile;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [evalDiet, setEvalDiet] = useState("veg");
  const [evalAllergens, setEvalAllergens] = useState("peanut");
  const [evalCity, setEvalCity] = useState("Bengaluru");
  const [evalBudget, setEvalBudget] = useState("500");
  const [evalResult, setEvalResult] = useState<string>("");

  const mcpUrl = `${window.location.origin}/mcp`;
  const currentToken = getStoredToken() || "<YOUR_BEARER_TOKEN>";

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          type: "http",
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${currentToken.slice(0, 32)}...`,
          },
        },
      },
    },
    null,
    2
  );

  const mintEvalToken = async () => {
    try {
      const allergens = evalAllergens
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiRequest<{ token: string; user: UserProfile }>(
        "/api/eval/token",
        {
          method: "POST",
          body: JSON.stringify({
            diet: evalDiet,
            allergens,
            city: evalCity,
            budget: Number(evalBudget) || 500,
          }),
        },
        null
      );
      setEvalResult(res.token);
      onNotify("Created fresh isolated eval user & bearer token!");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to mint eval token", true);
    }
  };

  return (
    <div className="page-scroll">
      <div className="page-inner" style={{ maxWidth: 900 }}>
        <div className="page-header">
          <div>
            <h2>Remote MCP Server</h2>
            <p style={{ fontSize: "0.88rem", color: "var(--ink-secondary)", marginTop: 3 }}>
              Streamable HTTP endpoint authenticated per user, exposing all 8 Twiggy tools with typed Zod schemas.
            </p>
          </div>
          <span className="chip chip-veg">
            <Plug size={13} /> Streamable HTTP
          </span>
        </div>

        <div className="panel-card" style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <div>
              <h3 style={{ fontSize: "1rem" }}>Endpoint & Active Token</h3>
              <p style={{ fontSize: "0.82rem", color: "var(--ink-muted)", marginTop: 2 }}>
                Signed in as <strong>{user.name}</strong> ({user.diet}
                {user.allergens.length ? `, no ${user.allergens.join("/")}` : ""})
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                void navigator.clipboard.writeText(currentToken);
                onNotify("Copied bearer token!");
              }}
            >
              <Copy size={13} /> Copy Bearer Token
            </button>
          </div>

          <pre className="code-block" style={{ marginTop: 12 }}>
            {`POST ${mcpUrl}\nAuthorization: Bearer ${currentToken.slice(0, 48)}...`}
          </pre>

          <h4 style={{ fontSize: "0.86rem", marginTop: 16, marginBottom: 8 }}>8 Exposed MCP Tools</h4>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
            {[
              "search_restaurants",
              "get_menu",
              "add_to_cart",
              "view_cart",
              "preview_order",
              "place_order",
              "track_order",
              "cancel_order",
            ].map((tool) => (
              <code key={tool} style={{ padding: "5px 9px", fontSize: "0.8rem" }}>
                {tool}
              </code>
            ))}
          </div>

          <h4 style={{ fontSize: "0.86rem", marginTop: 16, marginBottom: 8 }}>
            Claude Desktop / Cursor / MCP Inspector Config
          </h4>
          <pre className="code-block">{claudeConfig}</pre>
        </div>

        <div className="panel-card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <KeyRound size={17} color="var(--accent)" />
            <h3 style={{ fontSize: "1rem" }}>Test Contract: POST /api/eval/token</h3>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Diet</label>
              <select value={evalDiet} onChange={(e) => setEvalDiet(e.target.value)}>
                <option value="veg">veg</option>
                <option value="jain">jain</option>
                <option value="eggetarian">eggetarian</option>
                <option value="nonveg">nonveg</option>
              </select>
            </div>
            <div className="field">
              <label>City</label>
              <select value={evalCity} onChange={(e) => setEvalCity(e.target.value)}>
                {["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Allergens (comma-separated)</label>
              <input value={evalAllergens} onChange={(e) => setEvalAllergens(e.target.value)} />
            </div>
            <div className="field">
              <label>Budget (₹)</label>
              <input type="number" value={evalBudget} onChange={(e) => setEvalBudget(e.target.value)} />
            </div>
          </div>

          <button type="button" className="btn btn-primary" onClick={() => void mintEvalToken()}>
            <ShieldCheck size={15} /> Create Fresh Eval Token
          </button>

          {evalResult && (
            <div style={{ marginTop: 12 }}>
              <pre className="code-block">{JSON.stringify({ token: evalResult }, null, 2)}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
