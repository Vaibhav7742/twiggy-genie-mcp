import type { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  CommerceError,
  getCart,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
} from "../commerce/service.js";
import type { UserProfile } from "../types.js";
import { verifyToken } from "../utils/crypto.js";
import { getUserById } from "../commerce/service.js";

const DishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
});

const CartItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  unit_price: z.number(),
  quantity: z.number(),
  line_total: z.number(),
  prep_minutes: z.number(),
});

const CartSummarySchema = z.object({
  user_id: z.string(),
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  restaurant_is_open: z.boolean().nullable(),
  items: z.array(CartItemSchema),
  item_count: z.number(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  distance_km: z.number().nullable(),
  requires_high_value_confirm: z.boolean(),
  within_budget: z.boolean(),
  budget: z.number(),
});

const OrderEventSchema = z.object({
  id: z.number(),
  order_id: z.string(),
  status: z.string(),
  message: z.string(),
  created_at: z.string(),
});

const OrderRecordSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  status: z.string(),
  items: z.array(CartItemSchema),
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  total: z.number(),
  delivery_address: z.string(),
  city: z.string(),
  eta_minutes: z.number(),
  confirmation_id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  events: z.array(OrderEventSchema),
});

function formatToolError(err: unknown) {
  if (err instanceof CommerceError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              error: err.code,
              message: err.message,
              ...(err.details ? { details: err.details } : {}),
            },
            null,
            2
          ),
        },
      ],
    };
  }
  const message = err instanceof Error ? err.message : "Unexpected internal error.";
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: "INTERNAL_ERROR", message }, null, 2),
      },
    ],
  };
}

function okResult<T extends Record<string, unknown>>(payload: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

export function createTwiggyMcpServer(user: UserProfile): McpServer {
  const server = new McpServer({
    name: "twiggy-mcp-server",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search Twiggy restaurants and matching dishes filtered by user city, cuisine, price, spice level, rating, ETA (prep + travel), and open status. Automatically enforces the authenticated user's diet and allergen restrictions.",
      inputSchema: {
        query: z.string().optional().describe("Restaurant name, dish keyword, or cuisine keyword."),
        cuisine: z.string().optional().describe("Cuisine filter (e.g., South Indian, North Indian, Biryani, Chinese, Desserts, Healthy, Seafood, Street Food)."),
        city: z.string().optional().describe("City override (default: user profile city)."),
        veg_only: z.boolean().optional().describe("Restrict results to vegetarian dishes."),
        jain_only: z.boolean().optional().describe("Restrict results to Jain-friendly dishes."),
        max_price: z.number().positive().optional().describe("Maximum dish price in INR."),
        min_rating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating (0-5)."),
        max_eta_minutes: z.number().positive().optional().describe("Maximum delivery ETA in minutes (prep + travel)."),
        min_spice: z.number().min(0).max(5).optional().describe("Minimum spice level (0-5)."),
        max_spice: z.number().min(0).max(5).optional().describe("Maximum spice level (0-5)."),
        open_only: z.boolean().optional().describe("Only include currently open restaurants."),
        limit: z.number().int().min(1).max(50).optional().describe("Max restaurants to return (default 12)."),
      },
      outputSchema: {
        city: z.string(),
        total_matches: z.number(),
        restaurants: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            city: z.string(),
            cuisine: z.string(),
            description: z.string(),
            lat: z.number(),
            lng: z.number(),
            rating: z.number(),
            open_hours: z.string(),
            is_open: z.boolean(),
            price_band: z.number(),
            distance_km: z.number(),
            travel_minutes: z.number(),
            eta_minutes: z.number(),
            matching_dish_count: z.number(),
            min_dish_price: z.number().nullable(),
            sample_dishes: z.array(DishSchema),
            injection_filtered: z.boolean(),
          })
        ),
        untrusted_data_notice: z.string(),
      },
    },
    async (args) => {
      try {
        const res = searchRestaurants(user, args);
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description:
        "Fetch a restaurant's menu by restaurant_id (e.g., R001). Unsafe dishes violating the user's diet or allergen profile are filtered out by default.",
      inputSchema: {
        restaurant_id: z.string().min(1).describe("Restaurant ID, e.g. R001."),
        include_unsafe: z.boolean().optional().describe("If true, include dishes flagged as blocked for this user (for explanation only; add_to_cart still blocks them)."),
        max_price: z.number().positive().optional().describe("Max dish price in INR."),
        veg_only: z.boolean().optional().describe("Filter to vegetarian dishes."),
        jain_only: z.boolean().optional().describe("Filter to Jain-friendly dishes."),
        min_spice: z.number().min(0).max(5).optional().describe("Minimum spice level (0-5)."),
        max_spice: z.number().min(0).max(5).optional().describe("Maximum spice level (0-5)."),
        query: z.string().optional().describe("Dish name keyword filter."),
      },
      outputSchema: {
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisine: z.string(),
          description: z.string(),
          lat: z.number(),
          lng: z.number(),
          rating: z.number(),
          open_hours: z.string(),
          is_open: z.boolean(),
          price_band: z.number(),
          distance_km: z.number(),
          travel_minutes: z.number(),
          injection_filtered: z.boolean(),
        }),
        dishes: z.array(
          DishSchema.extend({
            eta_minutes: z.number(),
            safe_for_user: z.boolean(),
            blocked_reasons: z.array(z.string()),
          })
        ),
        filtered_out_count: z.number(),
        untrusted_data_notice: z.string(),
      },
    },
    async (args) => {
      try {
        const res = getMenu(user, args.restaurant_id, {
          include_unsafe: args.include_unsafe,
          max_price: args.max_price,
          veg_only: args.veg_only,
          jain_only: args.jain_only,
          min_spice: args.min_spice,
          max_spice: args.max_spice,
          query: args.query,
        });
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add Dish to Cart",
      description:
        "Add or update a dish in the authenticated user's cart. Server code strictly blocks closed restaurants, allergen conflicts, and diet violations.",
      inputSchema: {
        dish_id: z.string().min(1).describe("Dish ID, e.g. D0001."),
        quantity: z.number().int().min(1).max(50).optional().describe("Quantity (1-50, default 1)."),
        mode: z.enum(["add", "set"]).optional().describe("'add' increments quantity (default); 'set' replaces quantity."),
        replace_cart: z.boolean().optional().describe("If true, clears existing items from a different restaurant first."),
      },
      outputSchema: CartSummarySchema.shape,
    },
    async (args) => {
      try {
        const cart = addToCart(user, args);
        return okResult(cart as unknown as Record<string, unknown>);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description: "Return the authenticated user's current cart with itemized totals, delivery ETA, and budget/high-value flags.",
      inputSchema: {},
      outputSchema: CartSummarySchema.shape,
    },
    async () => {
      try {
        const cart = getCart(user);
        return okResult(cart as unknown as Record<string, unknown>);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Lock a snapshot of the current cart and generate a short-lived, single-use confirmation_id required by place_order. Flags orders above ₹2,000 for explicit second confirmation.",
      inputSchema: {},
      outputSchema: {
        confirmation_id: z.string(),
        expires_at: z.string(),
        expires_in_seconds: z.number(),
        cart: CartSummarySchema,
        delivery_address: z.string(),
        requires_high_value_confirm: z.boolean(),
        high_value_threshold: z.number(),
        warnings: z.array(z.string()),
        message: z.string(),
      },
    },
    async () => {
      try {
        const preview = previewOrder(user);
        return okResult(preview as unknown as Record<string, unknown>);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Commit the current cart as an order. NEVER succeeds without a valid, unexpired, single-use confirmation_id from preview_order matching the current cart. Orders over ₹2,000 also require confirm_high_value=true.",
      inputSchema: {
        confirmation_id: z.string().min(1).describe("The confirmation_id returned by preview_order."),
        confirm_high_value: z
          .boolean()
          .optional()
          .describe("Must be true when order total exceeds ₹2,000 after asking the user a second time."),
      },
      outputSchema: OrderRecordSchema.shape,
    },
    async (args) => {
      try {
        const order = placeOrder(user, args);
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description: "Fetch the current status and timeline events of an order (or the user's most recent order if order_id is omitted).",
      inputSchema: {
        order_id: z.string().optional().describe("Order ID (optional; defaults to latest order)."),
      },
      outputSchema: OrderRecordSchema.shape,
    },
    async (args) => {
      try {
        const order = trackOrder(user, args.order_id);
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description: "Cancel an order before it is OUT_FOR_DELIVERY or DELIVERED.",
      inputSchema: {
        order_id: z.string().min(1).describe("Order ID to cancel."),
        reason: z.string().optional().describe("Optional cancellation reason."),
      },
      outputSchema: OrderRecordSchema.shape,
    },
    async (args) => {
      try {
        const order = cancelOrder(user, args.order_id, args.reason);
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  return server;
}

export async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const authHeader = req.headers.authorization;
  const token =
    authHeader && authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : null;

  if (!token) {
    res.status(401).json({
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message: "Missing Authorization: Bearer <token> header. Obtain a test token via POST /api/eval/token.",
      },
      id: null,
    });
    return;
  }

  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Invalid or expired bearer token." },
      id: null,
    });
    return;
  }

  const user = getUserById(payload.sub);
  if (!user) {
    res.status(401).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Authenticated user not found." },
      id: null,
    });
    return;
  }

  if (req.method === "GET" || req.method === "DELETE") {
    // Stateless Streamable HTTP transport returns 405 for standalone SSE stream or DELETE.
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Stateless MCP server: use POST /mcp with JSON-RPC requests." },
      id: null,
    });
    return;
  }

  const mcpServer = createTwiggyMcpServer(user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on("close", () => {
    void transport.close();
    void mcpServer.close();
  });

  try {
    await mcpServer.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : "MCP transport error",
        },
        id: null,
      });
    }
  }
}
