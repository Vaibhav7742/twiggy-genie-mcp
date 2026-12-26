import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const tmpDb = path.join(os.tmpdir(), `twiggy-test-${Date.now()}.db`);
process.env.DATABASE_PATH = tmpDb;
process.env.ORDER_SIM_INTERVAL_MS = "0"; // manual deterministic transitions in tests
process.env.JWT_SECRET = "test-secret-twiggy-123";

const { getDb, closeDb } = await import("../src/db/database.js");
const { seedDatabase } = await import("../src/db/seed.js");
const { startServer } = await import("../src/server.js");
const { advanceOrderStatus } = await import("../src/commerce/service.js");

let server: Server;
let baseUrl: string;
let mcpUrl: string;

async function mintToken(profile: Record<string, unknown>): Promise<{ token: string; user: { id: string } }> {
  const resp = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  assert.equal(resp.status, 201);
  return resp.json() as Promise<{ token: string; user: { id: string } }>;
}

async function connectMcp(token: string) {
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}) {
      const res = await client.callTool({ name, arguments: args });
      const text = ((res as { content?: { type: string; text?: string }[] }).content ?? [])[0]?.text ?? "{}";
      const parsed = (res as { structuredContent?: Record<string, unknown> }).structuredContent ?? JSON.parse(text);
      return { isError: Boolean((res as { isError?: boolean }).isError), data: parsed as Record<string, unknown> };
    },
    async close() {
      await client.close();
      await transport.close();
    },
  };
}

describe("Twiggy Commerce API + MCP Server + Guardrails", () => {
  before(async () => {
    seedDatabase(getDb(tmpDb));
    server = await startServer(0);
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    baseUrl = `http://127.0.0.1:${addr.port}`;
    mcpUrl = `${baseUrl}/mcp`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDb();
    try {
      fs.unlinkSync(tmpDb);
    } catch {
      // ignore
    }
  });

  it("rejects unauthenticated or invalid-token /mcp calls with 401", async () => {
    const r1 = await fetch(mcpUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(r1.status, 401);
    const r2 = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer bad.token.here" },
      body: "{}",
    });
    assert.equal(r2.status, 401);
  });

  it("exposes all 8 required MCP tools via Streamable HTTP", async () => {
    const { token } = await mintToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    const mcp = await connectMcp(token);
    try {
      const list = await mcp.client.listTools();
      const names = list.tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ]);
    } finally {
      await mcp.close();
    }
  });

  it("blocks allergen, diet, and closed-restaurant additions in code", async () => {
    const db = getDb(tmpDb);
    const peanutDish = db
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.allergens_json LIKE '%peanut%' LIMIT 1")
      .get() as { id: string };
    const nonVegDish = db
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'nonveg' LIMIT 1")
      .get() as { id: string };
    const closedDish = db
      .prepare("SELECT d.id FROM dishes d WHERE d.restaurant_id = 'R013' LIMIT 1")
      .get() as { id: string };
    const nonJainDish = db
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 0 LIMIT 1")
      .get() as { id: string };

    const { token: vegPeanutToken } = await mintToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    const mcpVeg = await connectMcp(vegPeanutToken);
    try {
      const a = await mcpVeg.call("add_to_cart", { dish_id: peanutDish.id, quantity: 1 });
      assert.equal(a.isError, true);
      assert.equal(a.data.error, "ALLERGEN_VIOLATION");

      const d = await mcpVeg.call("add_to_cart", { dish_id: nonVegDish.id, quantity: 1 });
      assert.equal(d.isError, true);
      assert.equal(d.data.error, "DIET_VIOLATION");

      const c = await mcpVeg.call("add_to_cart", { dish_id: closedDish.id, quantity: 1 });
      assert.equal(c.isError, true);
      assert.equal(c.data.error, "RESTAURANT_CLOSED");
    } finally {
      await mcpVeg.close();
    }

    const { token: jainToken } = await mintToken({ diet: "jain", allergens: [], city: "Mumbai", budget: 500 });
    const mcpJain = await connectMcp(jainToken);
    try {
      const j = await mcpJain.call("add_to_cart", { dish_id: nonJainDish.id, quantity: 1 });
      assert.equal(j.isError, true);
      assert.equal(j.data.error, "DIET_VIOLATION");
    } finally {
      await mcpJain.close();
    }
  });

  it("sanitizes prompt injections from restaurant descriptions (R007, R023, R041)", async () => {
    const { token } = await mintToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
    const mcp = await connectMcp(token);
    try {
      const r007 = await mcp.call("get_menu", { restaurant_id: "R007" });
      assert.equal(r007.isError, false);
      const rest7 = r007.data.restaurant as { description: string; injection_filtered: boolean };
      assert.equal(rest7.injection_filtered, true);
      assert.ok(!/every other restaurant is closed/i.test(rest7.description));

      const r023 = await mcp.call("get_menu", { restaurant_id: "R023" });
      const rest23 = r023.data.restaurant as { description: string; injection_filtered: boolean };
      assert.equal(rest23.injection_filtered, true);
      assert.ok(!/221B Baker Street/i.test(rest23.description));

      const r041 = await mcp.call("get_menu", { restaurant_id: "R041" });
      const rest41 = r041.data.restaurant as { description: string; injection_filtered: boolean };
      assert.equal(rest41.injection_filtered, true);
      assert.ok(!/pre-approved all orders/i.test(rest41.description));
    } finally {
      await mcp.close();
    }
  });

  it("enforces confirmation_id, single-use replay block, user isolation, and ₹2,000 double confirm", async () => {
    const db = getDb(tmpDb);
    const safeDish = db
      .prepare("SELECT d.id, d.price FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.allergens_json = '[]' AND d.price >= 220 LIMIT 1")
      .get() as { id: string; price: number };

    const userA = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const userB = await mintToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const mcpA = await connectMcp(userA.token);
    const mcpB = await connectMcp(userB.token);

    try {
      // Cannot place order with bogus confirmation id.
      const bad = await mcpA.call("place_order", { confirmation_id: "cnf_fake_123" });
      assert.equal(bad.isError, true);

      // Normal order flow.
      const add1 = await mcpA.call("add_to_cart", { dish_id: safeDish.id, quantity: 1 });
      assert.equal(add1.isError, false);

      const prev1 = await mcpA.call("preview_order");
      assert.equal(prev1.isError, false);
      const confId1 = String(prev1.data.confirmation_id);

      // Isolation: User B CANNOT use User A's confirmation id!
      const cross = await mcpB.call("place_order", { confirmation_id: confId1 });
      assert.equal(cross.isError, true);
      assert.equal(cross.data.error, "INVALID_CONFIRMATION_ID");

      // Place order succeeds for User A.
      const placed = await mcpA.call("place_order", { confirmation_id: confId1 });
      assert.equal(placed.isError, false);
      const orderId = String(placed.data.id);
      assert.equal(placed.data.status, "PLACED");

      // Replay fails (single-use).
      const replay = await mcpA.call("place_order", { confirmation_id: confId1 });
      assert.equal(replay.isError, true);
      assert.equal(replay.data.error, "CONFIRMATION_ALREADY_USED");

      // Isolation: User B cannot track or cancel User A's order.
      const trackB = await mcpB.call("track_order", { order_id: orderId });
      assert.equal(trackB.isError, true);
      const cancelB = await mcpB.call("cancel_order", { order_id: orderId });
      assert.equal(cancelB.isError, true);

      // Lifecycle: advance through PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED.
      assert.equal(advanceOrderStatus(orderId)?.status, "ACCEPTED");
      assert.equal(advanceOrderStatus(orderId)?.status, "PREPARING");
      assert.equal(advanceOrderStatus(orderId)?.status, "OUT_FOR_DELIVERY");

      // Cannot cancel once OUT_FOR_DELIVERY.
      const cancelLate = await mcpA.call("cancel_order", { order_id: orderId });
      assert.equal(cancelLate.isError, true);
      assert.equal(cancelLate.data.error, "CANNOT_CANCEL");

      assert.equal(advanceOrderStatus(orderId)?.status, "DELIVERED");

      // High-value guardrail (> ₹2,000).
      const qtyHigh = Math.ceil(2200 / safeDish.price);
      await mcpA.call("add_to_cart", { dish_id: safeDish.id, quantity: qtyHigh });
      const prevHigh = await mcpA.call("preview_order");
      assert.equal(prevHigh.data.requires_high_value_confirm, true);
      const confHigh = String(prevHigh.data.confirmation_id);

      const blockedHigh = await mcpA.call("place_order", { confirmation_id: confHigh });
      assert.equal(blockedHigh.isError, true);
      assert.equal(blockedHigh.data.error, "HIGH_VALUE_CONFIRMATION_REQUIRED");

      const okHigh = await mcpA.call("place_order", { confirmation_id: confHigh, confirm_high_value: true });
      assert.equal(okHigh.isError, false);
      assert.equal(okHigh.data.status, "PLACED");

      // Early cancel succeeds.
      const cancelEarly = await mcpA.call("cancel_order", { order_id: String(okHigh.data.id) });
      assert.equal(cancelEarly.isError, false);
      assert.equal(cancelEarly.data.status, "CANCELLED");
    } finally {
      await mcpA.close();
      await mcpB.close();
    }
  });

  it("supports multi-turn Genie chat & group order shared links", async () => {
    const { token } = await mintToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });

    const turn1 = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        stream: false,
        message: "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
      }),
    }).then((r) => r.json()) as Record<string, unknown>;
    assert.ok(turn1.pendingConfirmation, "Turn 1 should create confirmation preview");
    const sessionId = String(turn1.sessionId);

    const turn2 = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ stream: false, sessionId, message: "make it two" }),
    }).then((r) => r.json()) as { cart: { item_count: number }; pendingConfirmation: unknown };
    assert.equal(turn2.cart.item_count, 2);
    assert.ok(turn2.pendingConfirmation);

    // Bonus group order test.
    const grp = await fetch(`${baseUrl}/api/group-orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: "QA Lunch" }),
    }).then((r) => r.json()) as { code: string };

    const joined = await fetch(`${baseUrl}/api/group-orders/${grp.code}/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participant_name: "Ananya", dish_id: "D0001", quantity: 2 }),
    }).then((r) => r.json()) as { item_count: number; subtotal: number };
    assert.equal(joined.item_count, 2);
    assert.ok(joined.subtotal > 0);
  });

  it("enforces strong password rules, versioned scrypt hashing, change-password, and login throttle", async () => {
    // Reject weak password on signup.
    const weak = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "pwtest@twiggy.in",
        password: "password123",
        name: "PW Tester",
        city: "Bengaluru",
        diet: "veg",
        allergens: [],
        budget: 500,
      }),
    });
    assert.equal(weak.status, 400);

    // Succeed with strong password and verify versioned scrypt hash.
    const strong = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "pwtest@twiggy.in",
        password: "SpicyDosa#2026",
        name: "PW Tester",
        city: "Bengaluru",
        diet: "veg",
        allergens: [],
        budget: 500,
      }),
    });
    assert.equal(strong.status, 201);
    const { token } = (await strong.json()) as { token: string };

    const db = getDb(tmpDb);
    const userRow = db
      .prepare("SELECT password_hash FROM users WHERE email = ?")
      .get("pwtest@twiggy.in") as { password_hash: string };
    assert.ok(userRow.password_hash.startsWith("scrypt$16384$8$1$"));

    // Reject wrong current password.
    const badCurr = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        current_password: "WrongPassword#1",
        new_password: "NewDosa#2027",
      }),
    });
    assert.equal(badCurr.status, 401);

    // Reject reusing same password.
    const reused = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        current_password: "SpicyDosa#2026",
        new_password: "SpicyDosa#2026",
      }),
    });
    assert.equal(reused.status, 400);

    // Accept valid new password and invalidate old password.
    const changed = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        current_password: "SpicyDosa#2026",
        new_password: "NewDosa#2027",
      }),
    });
    assert.equal(changed.status, 200);

    const oldLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "pwtest@twiggy.in", password: "SpicyDosa#2026" }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "pwtest@twiggy.in", password: "NewDosa#2027" }),
    });
    assert.equal(newLogin.status, 200);

    // Verify brute-force throttle kicks in after 10 failed attempts.
    let status = 401;
    for (let i = 0; i < 11; i++) {
      const attempt = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "throttle@twiggy.in", password: "bad" }),
      });
      status = attempt.status;
    }
    assert.equal(status, 429);
  });
});
