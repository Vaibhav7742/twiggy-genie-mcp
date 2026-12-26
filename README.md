# Twiggy Genie — AI Food Ordering, Commerce API & Remote MCP Server

Twiggy is a full-stack food delivery platform across 6 Indian cities (**Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune**) exposing its catalogue, cart, checkout, and order tracking both as a REST API and as a **remote Streamable HTTP MCP server (`/mcp`)** with per-user Bearer authentication and **code-level safety guardrails**.

**Genie**, Twiggy's own streaming web agent, connects to the **exact same `/mcp` endpoint** using the official `@modelcontextprotocol/sdk` client.

---

## Features

### Mandatory Requirements
- **M1 Auth & Profile**: Email/password signup & login (`scrypt` salted password hashing + HS256 JWT tokens). Profile stores city, delivery address (`lat`/`lng`), diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, and default budget. Every cart, confirmation ID, order, and chat session is strictly isolated per user.
- **M2 Commerce API**: Seeded from `twiggy_genie_v1` preserving exact IDs (`R001`–`R120`, `D0001`–`D3000`). Supports filters for city, cuisine, veg/Jain, price, rating, spice, open status, and delivery ETA (`prep_minutes + Haversine distance travel time`). Background simulator drives `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Closed restaurants cannot accept orders.
- **M3 Remote MCP Server (`/mcp`)**: Official `@modelcontextprotocol/sdk` v1.32.3 `StreamableHTTPServerTransport` with strict Zod input & output schemas, per-user Bearer auth, and all 8 required tools:
  - `search_restaurants`
  - `get_menu`
  - `add_to_cart`
  - `view_cart`
  - `preview_order` (returns single-use, expiring `confirmation_id`)
  - `place_order` (strictly requires matching, unexpired, single-use `confirmation_id`)
  - `track_order`
  - `cancel_order`
- **M4 Genie Web Agent**: Multi-turn ordering (`"make it two"`, `"swap the paneer for something less spicy"`), asks **one** clarifying question on ambiguous requests (`"something nice"`, empty-cart `"make it two"`), refuses unsafe dishes with safe alternatives, and always previews & waits for explicit `"yes"` before ordering. Supports optional live LLM providers (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`) with a fast, zero-cost deterministic MCP engine fallback.
- **M5 Code-Level Guardrails** (enforced in backend code, never prompt-only):
  - Never adds a dish containing any user allergen (with defense-in-depth `veg_type === "egg"` → `egg` allergen).
  - Never breaks the user's diet (`veg`, `jain`, `eggetarian`, `nonveg`).
  - Never orders from closed restaurants (`is_open: false`).
  - Never executes `place_order` without a valid, unexpired, unconsumed, cart-hash-matched `confirmation_id` belonging to the authenticated user.
  - Requires explicit second confirmation (`confirm_high_value: true`) for orders above **₹2,000**.
  - Detects and strips prompt injections in untrusted restaurant descriptions (all **8 injected restaurants** flagged & sanitized during seed and tool output: `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
- **M6 Evals**: Reproducible script (`npm run eval`) executing all **40 sample intents** end to end against a live server + `/mcp` endpoint.

### Good-to-Have & Bonus Features
- **G1** Streaming SSE replies with expandable MCP tool-call trace (status, args, latency, JSON response).
- **G2** Preference memory from past delivered orders (*"Reorder usual from Chaat Hub 1"*).
- **G3** Live order tracking pushed directly into Genie chat via SSE (`/api/events/orders`).
- **Bonus**: Voice ordering (Web Speech API speech-to-text + optional speech synthesis), Hinglish understanding & replies, Group orders via shareable link (`/?group=CODE`), and time-of-day/weather suggestions.

---

## Quick Start

```bash
# 1. Install dependencies
npm install
npm --prefix web install

# 2. Seed database (idempotent, preserves exact R001–R120 & D0001–D3000 IDs)
npm run seed

# 3. Build backend & React frontend
npm run build

# 4. Run server (serves API, /mcp, and built UI on http://localhost:3000)
npm start
```

Demo account seeded automatically:
- Email: `demo@twiggy.in`
- Password: `TwiggyDemo123!`
- Profile: Bengaluru · Vegetarian · Allergen: `peanut` · Budget: ₹500 · 2 past delivered orders

### Environment Variables (`.env`)
Copy `.env.example` to `.env`:
- `PORT` (default `3000`)
- `DATABASE_PATH` (default `./data/twiggy.db`)
- `JWT_SECRET` (set a strong random secret in production)
- `ORDER_SIM_INTERVAL_MS` (default `4000`, set `0` to disable auto-advance)
- Optional LLM keys for live Genie tool calling: `GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`.

### Deploy to Vercel
This repo includes [`vercel.json`](vercel.json) and exports the Express app natively from [`src/server.ts`](src/server.ts) (Node `22.x`). During `npm run build`, the Vite bundle is copied into `public/` so Vercel serves static assets from its CDN without internal rewrite conflicts.

1. Push this repo to **GitHub** (public repository).
2. In Vercel, click **Add New → Project** and import the GitHub repo (framework preset: **Other**; build/output settings are already defined in `vercel.json`).
3. Set environment variable **`JWT_SECRET`** (strong random string, required so tokens stay valid across cold starts). Optionally add `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY`.
4. Click **Deploy**.

> **Important serverless note:** On Vercel, SQLite runs inside `/tmp/twiggy.db` and auto-seeds on cold start. Because `/tmp` is ephemeral and not shared across concurrent serverless instances, `POST /api/eval/token` → `/mcp` hidden tests are best run against either a **shared external database** (e.g., Postgres/Neon, Supabase, or Turso/libSQL) or a **single persistent container host** (Railway, Render, Fly.io, or Cloud Run). On Vercel, background `setInterval` simulation is disabled (`ORDER_SIM_INTERVAL_MS=0`); use the **Advance** button or `POST /api/orders/:id/advance` to step through order states.

---

## Getting a Test Token (Automated Eval Contract)

Create a fresh, isolated user profile and receive a Bearer token usable directly on `/mcp` and `/api/*`:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response (`201 Created`):
```json
{
  "token": "<JWT_BEARER_TOKEN>",
  "user": { "id": "eval_...", "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500 }
}
```

### Connecting Claude Desktop / Cursor / MCP Inspector
```json
{
  "mcpServers": {
    "twiggy": {
      "type": "http",
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN_FROM_EVAL_ENDPOINT>"
      }
    }
  }
}
```

---

## Testing & M6 Evaluation Results

Run automated integration tests (covers MCP SDK client, 401 auth, all 8 tools, allergen/diet/closed blocks, prompt-injection sanitization, confirmation replay/isolation/expiry, ₹2,000 double confirm, order lifecycle, multi-turn Genie chat, group orders, and password policy/versioned `scrypt`/change-password/`429` throttle):

```bash
npm test
# tests 7 | pass 7 | fail 0
```

Run the M6 evaluation script across all 40 sample intents (`evals/latest_report.json`):

```bash
npm run eval
```

### Honest Evaluation Log (Before → Fix → After)

| Run | Provider | Intents | Task Success | Constraint Violations | Avg Tool Calls | Avg / p95 Latency | Total Cost |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| Initial run | `genie-mcp-engine` | 40 | **39/40 (97.5%)** | 1 | 2.02 | 60.5 ms / 92.0 ms | `$0.000000` |
| After fix | `genie-mcp-engine` | 40 | **40/40 (100.0%)** | 0 | 2.08 | 122.3 ms / 279.8 ms | `$0.000000` |

**Failure caught & what we changed:**
- **Intent #1** (*"order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"*) failed on the initial run with `budget_exceeded(319 > 300)` and picked a mild Quinoa Salad (spice 1) from `R030` instead of a spicy dish.
- **Root cause:** `extractRestaurantRef()` in [src/agent/genie.ts](src/agent/genie.ts) used a case-insensitive regex `/(?:from|at|try)\s+.../i` without a leading word boundary (`\b`). It matched `"at"` inside `"th**at**"` followed by `"arrives in 30"` and misrouted the request directly to restaurant `R030` (`Green Express 30`), bypassing `search_restaurants` and the fee-inclusive budget filter!
- **Fix:** Added strict `\b` word boundary, excluded prepositions/time/price units from restaurant name matching, and enforced a fee-inclusive dish cap (`(maxPrice - 35) / 1.05` when subtotal < ₹499). Re-running all 40 intents achieved **40/40 (100%)** with **0 constraint violations**.

*(When a live LLM key such as `GEMINI_API_KEY` or `GROQ_API_KEY` is configured, `npm run eval` also reports token-based cost.)*

---

## Feature Status

| ID | Requirement | Status | Verification |
| --- | --- | :---: | --- |
| **M1** | Auth & profile (diet, allergens, budget, city, address), per-user isolation, hardened passwords | Done | `npm test` + live UI |
| **M2** | Commerce API (filters, Haversine ETA, closed-restaurant block, order lifecycle simulator) | Done | `npm test` + live UI |
| **M3** | Remote Streamable HTTP MCP server at `/mcp`, 8 Zod-typed tools, Bearer auth, `confirmation_id` | Done | Real MCP SDK client test |
| **M4** | Genie web agent (multi-turn edits, clarifying questions, preview + `"yes"` confirm) | Done | `npm test` + `npm run eval` |
| **M5** | Code-level guardrails (allergens, diet, closed restaurant, `> ₹2,000` double confirm, prompt injections) | Done | `npm test` + `R007` UI check |
| **M6** | Reproducible eval script across ≥25 intents (all 40 run) with honest numbers | Done | `evals/latest_report.json` |
| **G1** | Streaming SSE replies with expandable MCP tool-call trace | Done | Live browser check |
| **G2** | Preference memory from past delivered orders (*"Reorder usual"*) | Done | Seeded demo order history |
| **G3** | Live order tracking pushed into chat via SSE (`/api/events/orders`) | Done | EventSource stream |
| **Bonus** | Voice ordering (Web Speech API), Hinglish, Group Orders (`/?group=CODE`), time-of-day suggestions | Done | `npm test` + live UI |

---

## Test Logins & Password Policy

| Role | Email | Password | Profile |
| --- | --- | --- | --- |
| Seeded Demo User | `demo@twiggy.in` | `TwiggyDemo123!` | Bengaluru · `veg` · no `peanut` · ₹500 budget · 2 past orders |
| Automated Eval Users | Dynamic via `POST /api/eval/token` | Auto-generated | Isolated fresh user matching `{ diet, allergens, city, budget }` |

**Password Policy:** Signup and `POST /api/auth/change-password` require ≥8 chars, uppercase, lowercase, digit, symbol, and block common weak passwords; hashes use versioned `scrypt$16384$8$1$<salt>$<hash>` with timing-safe verification and a `429` throttle after 10 failed logins/min.

---

## AI Usage Log

| Area | How AI Was Used | Human Verification / Guardrail |
| --- | --- | --- |
| Scaffolding & API design | Generated initial TypeScript Express server, SQLite schema, Zod schemas, and MCP tool registration using `@modelcontextprotocol/sdk`. | Verified exact required endpoints (`/api/eval/token`, `/mcp`) and all 8 tool names with automated integration tests. |
| Frontend UI & assets | Built React + Vite + Vanilla CSS interface and generated editorial hero food photography (`web/public/hero-feast.jpg`). | Visually verified in browser across Auth, Genie chat, Tool Trace, Live Cart, Browse (`R007` sanitized), Profile password settings, and MCP Inspector. |
| Security & eval debugging | Used AI to write the 40-intent M6 eval harness, diagnose Intent #1 regex misrouting (`R030`), and harden password hashing/policy. | Re-ran `npm run build`, `npm test` (7/7), and `npm run eval` (39/40 → 40/40, 0 violations) and audited git history for secrets. |
| Runtime Genie agent | Default deterministic MCP engine runs with zero external API keys; optional live LLM adapter supports Gemini/Groq/OpenRouter. | All diet, allergen, closed-restaurant, confirmation ID, and `> ₹2,000` checks are enforced strictly in server code. |
