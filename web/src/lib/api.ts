export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  budget: number;
  is_eval: boolean;
}

export interface CartItem {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartSummary {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  distance_km: number | null;
  requires_high_value_confirm: boolean;
  within_budget: boolean;
  budget: number;
}

export interface OrderEvent {
  id: number;
  order_id: string;
  status: string;
  message: string;
  created_at: string;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  delivery_address: string;
  city: string;
  eta_minutes: number;
  confirmation_id: string;
  created_at: string;
  updated_at: string;
  events: OrderEvent[];
}

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  duration_ms: number;
  summary: string;
  raw?: unknown;
}

export interface RestaurantItem {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  eta_minutes: number;
  matching_dish_count: number;
  min_dish_price: number | null;
  injection_filtered: boolean;
  sample_dishes: DishItem[];
}

export interface DishItem {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes?: number;
  safe_for_user?: boolean;
  blocked_reasons?: string[];
}

export interface PendingConfirm {
  confirmationId: string;
  total: number;
  requiresHighValueConfirm: boolean;
  needsSecondConfirm: boolean;
}

const TOKEN_KEY = "twiggy_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  tokenOverride?: string | null
): Promise<T> {
  const token = tokenOverride !== undefined ? tokenOverride : getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(path, { ...options, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error((data as { message?: string }).message || `Request failed (${resp.status})`) as Error & {
      code?: string;
      status?: number;
      details?: unknown;
    };
    err.code = (data as { error?: string }).error;
    err.status = resp.status;
    err.details = (data as { details?: unknown }).details;
    throw err;
  }
  return data as T;
}

export async function streamChat(
  params: { message: string; sessionId?: string },
  handlers: {
    onToolCall: (tc: ToolCallRecord) => void;
    onToken: (text: string) => void;
    onDone: (res: {
      sessionId: string;
      reply: string;
      toolCalls: ToolCallRecord[];
      cart: CartSummary | null;
      activeOrder: OrderRecord | null;
      pendingConfirmation: PendingConfirm | null;
      provider: string;
      latencyMs: number;
      costUsd: number;
    }) => void;
    onError: (msg: string) => void;
  }
): Promise<void> {
  const token = getStoredToken();
  const resp = await fetch("/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ ...params, stream: true }),
  });

  if (!resp.ok || !resp.body) {
    const err = await resp.json().catch(() => ({}));
    handlers.onError((err as { message?: string }).message || `Chat failed (${resp.status})`);
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      let event = "message";
      let dataLine = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      try {
        const parsed = JSON.parse(dataLine);
        if (event === "tool_call") handlers.onToolCall(parsed);
        else if (event === "token") handlers.onToken(parsed.text);
        else if (event === "done") handlers.onDone(parsed);
        else if (event === "error") handlers.onError(parsed.message || "Error");
      } catch {
        // Ignore partial chunk
      }
    }
  }
}
