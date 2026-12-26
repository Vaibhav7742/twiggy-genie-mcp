import { Router, type Response } from "express";
import { z } from "zod";
import {
  addGroupOrderItem,
  addToCart,
  advanceOrderStatus,
  authenticateUser,
  cancelOrder,
  changePassword,
  clearCart,
  CommerceError,
  createEvalUserAndToken,
  createGroupOrder,
  createUser,
  getCart,
  getGroupOrderByCode,
  getMenu,
  getOrderById,
  getUserPreferencesAndSuggestions,
  listOrders,
  orderEvents,
  placeOrder,
  previewOrder,
  searchRestaurants,
  updateCartItemQuantity,
  updateUserProfile,
} from "../commerce/service.js";
import { getChatMessages, runGenieTurn } from "../agent/genie.js";
import {
  ChangePasswordInputSchema,
  EvalTokenInputSchema,
  LoginInputSchema,
  ProfileUpdateSchema,
  SignupInputSchema,
} from "../types.js";
import { SUPPORTED_CITIES, config } from "../utils/config.js";
import { KNOWN_ALLERGENS } from "../guardrails/safety.js";
import { getDb } from "../db/database.js";
import { requireAuth, type AuthenticatedRequest } from "./auth.js";

function handleError(res: Response, err: unknown): void {
  if (err instanceof CommerceError) {
    res.status(err.status).json({
      error: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({
      error: "VALIDATION_ERROR",
      message: err.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; "),
      details: { issues: err.errors },
    });
    return;
  }
  console.error("API error:", err);
  res.status(500).json({
    error: "INTERNAL_ERROR",
    message: err instanceof Error ? err.message : "Unexpected server error.",
  });
}

export function createApiRouter(getBaseUrl: () => string): Router {
  const router = Router();

  // Public metadata
  router.get("/meta", (_req, res) => {
    res.json({
      cities: SUPPORTED_CITIES,
      allergens: KNOWN_ALLERGENS,
      diets: ["veg", "jain", "eggetarian", "nonveg"],
      high_value_threshold: config.highValueThreshold,
      confirmation_ttl_seconds: config.confirmationTtlSeconds,
      llm_configured: Boolean(config.geminiApiKey || config.groqApiKey || config.openrouterApiKey),
    });
  });

  // Required automated-test contract: POST /api/eval/token
  router.post("/eval/token", (req, res) => {
    try {
      const parsed = EvalTokenInputSchema.parse(req.body ?? {});
      const { user, token } = createEvalUserAndToken(parsed);
      res.status(201).json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Auth routes
  router.post("/auth/signup", (req, res) => {
    try {
      const parsed = SignupInputSchema.parse(req.body ?? {});
      const result = createUser(parsed);
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/auth/login", (req, res) => {
    try {
      const parsed = LoginInputSchema.parse(req.body ?? {});
      const result = authenticateUser(parsed.email, parsed.password);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/auth/change-password", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const parsed = ChangePasswordInputSchema.parse(req.body ?? {});
      const result = changePassword(req.user!.id, parsed.current_password, parsed.new_password);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/auth/me", requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  // Profile
  router.get("/profile", requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  router.patch("/profile", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const parsed = ProfileUpdateSchema.parse(req.body ?? {});
      const user = updateUserProfile(req.user!.id, parsed);
      res.json({ user });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Restaurants & Menus
  router.get("/restaurants", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const num = (v: unknown) => (v !== undefined && v !== "" ? Number(v) : undefined);
      const bool = (v: unknown) => (v === "true" || v === "1" ? true : undefined);
      const result = searchRestaurants(req.user!, {
        query: typeof req.query.query === "string" ? req.query.query : undefined,
        cuisine: typeof req.query.cuisine === "string" ? req.query.cuisine : undefined,
        city: typeof req.query.city === "string" ? req.query.city : undefined,
        veg_only: bool(req.query.veg_only),
        jain_only: bool(req.query.jain_only),
        max_price: num(req.query.max_price),
        min_rating: num(req.query.min_rating),
        max_eta_minutes: num(req.query.max_eta_minutes),
        min_spice: num(req.query.min_spice),
        max_spice: num(req.query.max_spice),
        open_only: bool(req.query.open_only),
        limit: num(req.query.limit),
      });
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/restaurants/:id/menu", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const includeUnsafe = req.query.include_unsafe === "true";
      const result = getMenu(req.user!, req.params.id, {
        include_unsafe: includeUnsafe,
        max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
        veg_only: req.query.veg_only === "true",
        jain_only: req.query.jain_only === "true",
        query: typeof req.query.query === "string" ? req.query.query : undefined,
      });
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Cart
  router.get("/cart", requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(getCart(req.user!));
  });

  router.post("/cart/items", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50).optional(),
        mode: z.enum(["add", "set"]).optional(),
        replace_cart: z.boolean().optional(),
      });
      const parsed = schema.parse(req.body ?? {});
      res.json(addToCart(req.user!, parsed));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.patch("/cart/items/:dishId", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({ quantity: z.number().int().min(0).max(50) });
      const parsed = schema.parse(req.body ?? {});
      res.json(updateCartItemQuantity(req.user!, req.params.dishId, parsed.quantity));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.delete("/cart", requireAuth, (req: AuthenticatedRequest, res) => {
    clearCart(req.user!.id);
    res.json(getCart(req.user!));
  });

  router.post("/cart/preview", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(previewOrder(req.user!));
    } catch (err) {
      handleError(res, err);
    }
  });

  // Orders
  router.get("/orders", requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ orders: listOrders(req.user!.id) });
  });

  router.post("/orders", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        confirmation_id: z.string().min(1),
        confirm_high_value: z.boolean().optional(),
      });
      const parsed = schema.parse(req.body ?? {});
      const order = placeOrder(req.user!, parsed);
      res.status(201).json(order);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/orders/:id", requireAuth, (req: AuthenticatedRequest, res) => {
    const order = getOrderById(req.user!.id, req.params.id);
    if (!order) {
      res.status(404).json({ error: "ORDER_NOT_FOUND", message: "Order not found." });
      return;
    }
    res.json(order);
  });

  router.post("/orders/:id/cancel", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const reason = typeof req.body?.reason === "string" ? req.body.reason : undefined;
      res.json(cancelOrder(req.user!, req.params.id, reason));
    } catch (err) {
      handleError(res, err);
    }
  });

  // Demo helper to advance an order immediately
  router.post("/orders/:id/advance", requireAuth, (req: AuthenticatedRequest, res) => {
    const order = advanceOrderStatus(req.params.id, req.user!.id);
    if (!order) {
      res.status(404).json({ error: "ORDER_NOT_FOUND", message: "Order not found." });
      return;
    }
    res.json(order);
  });

  // G3: Live order status SSE stream (per user, optionally filtered by orderId)
  router.get("/events/orders", requireAuth, (req: AuthenticatedRequest, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const userId = req.user!.id;
    const filterOrderId = typeof req.query.orderId === "string" ? req.query.orderId : null;

    const sendEvent = (data: unknown) => {
      res.write(`event: order_update\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const handler = (payload: { userId: string; orderId: string; order: unknown }) => {
      if (payload.userId !== userId) return;
      if (filterOrderId && payload.orderId !== filterOrderId) return;
      sendEvent(payload.order);
    };

    orderEvents.on("update", handler);
    const keepAlive = setInterval(() => {
      res.write(": ping\n\n");
    }, 15000);

    req.on("close", () => {
      clearInterval(keepAlive);
      orderEvents.off("update", handler);
    });
  });

  // G2 + Bonus: Preference memory & time-of-day/weather suggestions
  router.get("/suggestions", requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(getUserPreferencesAndSuggestions(req.user!));
  });

  // Security audit log (per user)
  router.get("/security/logs", requireAuth, (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        "SELECT id, event_type, detail, created_at FROM security_audit_log WHERE user_id = ? ORDER BY id DESC LIMIT 25"
      )
      .all(req.user!.id);
    res.json({ logs: rows });
  });

  // G1 + M4: Streaming Genie chat endpoint (SSE) backed by real /mcp tools
  router.post("/chat", requireAuth, async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      message: z.string().min(1).max(1000),
      sessionId: z.string().optional(),
      stream: z.boolean().optional().default(true),
    });
    let parsed: z.infer<typeof schema>;
    try {
      parsed = schema.parse(req.body ?? {});
    } catch (err) {
      handleError(res, err);
      return;
    }

    const mcpUrl = `${getBaseUrl()}/mcp`;

    if (!parsed.stream) {
      try {
        const result = await runGenieTurn({
          user: req.user!,
          bearerToken: req.authToken!,
          mcpUrl,
          message: parsed.message,
          sessionId: parsed.sessionId,
        });
        res.json(result);
      } catch (err) {
        handleError(res, err);
      }
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const writeSse = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const result = await runGenieTurn({
        user: req.user!,
        bearerToken: req.authToken!,
        mcpUrl,
        message: parsed.message,
        sessionId: parsed.sessionId,
        callbacks: {
          onToolCall: (tc) => writeSse("tool_call", tc),
          onToken: (chunk) => writeSse("token", { text: chunk }),
        },
      });
      writeSse("done", result);
    } catch (err) {
      writeSse("error", { message: err instanceof Error ? err.message : "Agent error" });
    } finally {
      res.end();
    }
  });

  router.get("/chat/:sessionId", requireAuth, (req: AuthenticatedRequest, res) => {
    const history = getChatMessages(req.user!.id, req.params.sessionId);
    if (!history) {
      res.status(404).json({ error: "SESSION_NOT_FOUND", message: "Chat session not found." });
      return;
    }
    res.json(history);
  });

  // Bonus: Group orders via shareable link
  router.post("/group-orders", requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        title: z.string().max(100).optional().default("Team Lunch"),
        restaurant_id: z.string().optional(),
      });
      const parsed = schema.parse(req.body ?? {});
      const grp = createGroupOrder(req.user!, parsed.title, parsed.restaurant_id);
      res.status(201).json(grp);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Public read & friend-add endpoints by share code
  router.get("/group-orders/:code", (req, res) => {
    try {
      res.json(getGroupOrderByCode(req.params.code));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/group-orders/:code/items", (req, res) => {
    try {
      const schema = z.object({
        participant_name: z.string().min(1).max(60),
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(20).optional().default(1),
      });
      const parsed = schema.parse(req.body ?? {});
      res.json(addGroupOrderItem(req.params.code, parsed.participant_name, parsed.dish_id, parsed.quantity));
    } catch (err) {
      handleError(res, err);
    }
  });

  return router;
}
