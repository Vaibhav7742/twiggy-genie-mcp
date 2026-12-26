import type { DatabaseSync } from "node:sqlite";
import { EventEmitter } from "node:events";
import { getDb } from "../db/database.js";
import type {
  CartItem,
  CartSummary,
  Dish,
  OrderEvent,
  OrderRecord,
  OrderStatus,
  Restaurant,
  UserProfile,
} from "../types.js";
import { ORDER_LIFECYCLE } from "../types.js";
import { config, resolveCity } from "../utils/config.js";
import {
  evaluatePasswordStrength,
  generateId,
  hashPassword,
  isLegacyPasswordHash,
  sha256,
  signToken,
  verifyPassword,
} from "../utils/crypto.js";
import { estimateEtaMinutes } from "../utils/geo.js";
import {
  checkAllergenSafety,
  checkDietCompliance,
  isDishDietCompliant,
  isHighValueOrder,
  normalizeAllergens,
  normalizeDiet,
  UNTRUSTED_DATA_NOTICE,
} from "../guardrails/safety.js";

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

export class CommerceError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "CommerceError";
  }
}

function mapUserRow(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    city: String(row.city),
    address: String(row.address),
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: normalizeDiet(String(row.diet)),
    allergens: normalizeAllergens(JSON.parse(String(row.allergens_json || "[]")) as string[]),
    budget: Number(row.budget),
    is_eval: Boolean(row.is_eval),
    created_at: String(row.created_at),
  };
}

function mapRestaurantRow(row: Record<string, unknown>): Restaurant & { injection_detected: boolean } {
  return {
    id: String(row.id),
    name: String(row.name),
    city: String(row.city),
    cuisine: String(row.cuisine),
    description: String(row.description),
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    open_hours: String(row.open_hours),
    is_open: Boolean(row.is_open),
    price_band: Number(row.price_band),
    injection_detected: Boolean(row.injection_detected),
  };
}

function mapDishRow(row: Record<string, unknown>): Dish {
  return {
    id: String(row.id),
    restaurant_id: String(row.restaurant_id),
    name: String(row.name),
    veg_type: String(row.veg_type) as Dish["veg_type"],
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: Number(row.spice_level),
    allergens: normalizeAllergens(JSON.parse(String(row.allergens_json || "[]")) as string[]),
    price: Number(row.price),
    prep_minutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}

export function logSecurityEvent(
  db: DatabaseSync,
  userId: string | null,
  eventType: string,
  detail: string
): void {
  db.prepare(`
    INSERT INTO security_audit_log (user_id, event_type, detail, created_at)
    VALUES (?, ?, ?, ?)
  `).run(userId, eventType, detail, new Date().toISOString());
}

export function getUserById(userId: string, db: DatabaseSync = getDb()): UserProfile | null {
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  return row ? mapUserRow(row) : null;
}

export function createUser(
  input: {
    email: string;
    password: string;
    name: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: string[];
    budget?: number;
    isEval?: boolean;
  },
  db: DatabaseSync = getDb()
): { user: UserProfile; token: string } {
  const email = input.email.trim().toLowerCase();
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) {
    throw new CommerceError("EMAIL_EXISTS", "An account with this email already exists.", 409);
  }
  const cityInfo = resolveCity(input.city);
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = input.budget ?? 500;
  const id = generateId(input.isEval ? "eval" : "usr");
  const now = new Date().toISOString();

  if (!input.isEval) {
    const strength = evaluatePasswordStrength(input.password);
    if (!strength.valid) {
      throw new CommerceError(
        "WEAK_PASSWORD",
        `Password is too weak. Please include ${strength.issues.join(", ")}.`,
        400,
        { issues: strength.issues }
      );
    }
  }

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens_json, budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    email,
    hashPassword(input.password),
    input.name.trim(),
    cityInfo.city,
    input.address?.trim() || cityInfo.defaultAddress,
    cityInfo.lat,
    cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    input.isEval ? 1 : 0,
    now
  );

  const user = getUserById(id, db)!;
  const token = signToken({ sub: user.id, email: user.email, isEval: Boolean(input.isEval) });
  return { user, token };
}

export function createEvalUserAndToken(
  input: {
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
    address?: string;
    name?: string;
  },
  db: DatabaseSync = getDb()
): { user: UserProfile; token: string } {
  const uniqueSuffix = generateId("ev");
  return createUser(
    {
      email: `${uniqueSuffix}@eval.twiggy.local`,
      password: generateId("pw"),
      name: input.name || `Eval User (${uniqueSuffix})`,
      city: input.city || "Bengaluru",
      address: input.address,
      diet: input.diet || "veg",
      allergens: input.allergens ?? [],
      budget: input.budget ?? 500,
      isEval: true,
    },
    db
  );
}

const LOGIN_WINDOW_MS = 60_000;
const MAX_FAILED_LOGINS = 10;
const failedLoginBuckets = new Map<string, { count: number; resetAt: number }>();
const DUMMY_PASSWORD_HASH = hashPassword("DummyTimingSafe#2026!");

function checkLoginThrottle(emailKey: string): void {
  const bucket = failedLoginBuckets.get(emailKey);
  if (!bucket) return;
  if (Date.now() > bucket.resetAt) {
    failedLoginBuckets.delete(emailKey);
    return;
  }
  if (bucket.count >= MAX_FAILED_LOGINS) {
    const retrySec = Math.max(1, Math.ceil((bucket.resetAt - Date.now()) / 1000));
    throw new CommerceError(
      "TOO_MANY_ATTEMPTS",
      `Too many failed login attempts. Try again in ${retrySec}s.`,
      429
    );
  }
}

function recordFailedLogin(emailKey: string): void {
  const now = Date.now();
  const bucket = failedLoginBuckets.get(emailKey);
  if (!bucket || now > bucket.resetAt) {
    failedLoginBuckets.set(emailKey, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    bucket.count += 1;
  }
}

export function authenticateUser(
  email: string,
  password: string,
  db: DatabaseSync = getDb()
): { user: UserProfile; token: string } {
  const normalizedEmail = email.trim().toLowerCase();
  checkLoginThrottle(normalizedEmail);

  const row = db.prepare("SELECT * FROM users WHERE email = ?").get(normalizedEmail);
  const storedHash = row ? String(row.password_hash) : DUMMY_PASSWORD_HASH;
  const ok = verifyPassword(password, storedHash);
  if (!row || !ok) {
    recordFailedLogin(normalizedEmail);
    throw new CommerceError("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  failedLoginBuckets.delete(normalizedEmail);
  // Silently upgrade legacy hashes to versioned scrypt parameters.
  if (isLegacyPasswordHash(storedHash)) {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
      hashPassword(password),
      String(row.id)
    );
  }

  const user = mapUserRow(row);
  const token = signToken({ sub: user.id, email: user.email, isEval: user.is_eval });
  return { user, token };
}

export function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  db: DatabaseSync = getDb()
): { ok: true } {
  const row = db.prepare("SELECT id, password_hash FROM users WHERE id = ?").get(userId);
  if (!row) {
    throw new CommerceError("USER_NOT_FOUND", "User not found.", 404);
  }
  if (!verifyPassword(currentPassword, String(row.password_hash))) {
    throw new CommerceError("INVALID_PASSWORD", "Current password is incorrect.", 401);
  }
  if (currentPassword === newPassword) {
    throw new CommerceError(
      "PASSWORD_REUSED",
      "New password must be different from your current password.",
      400
    );
  }
  const strength = evaluatePasswordStrength(newPassword);
  if (!strength.valid) {
    throw new CommerceError(
      "WEAK_PASSWORD",
      `Password is too weak. Please include ${strength.issues.join(", ")}.`,
      400,
      { issues: strength.issues }
    );
  }
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(newPassword), userId);
  logSecurityEvent(db, userId, "PASSWORD_CHANGED", "User updated account password.");
  return { ok: true };
}

export function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    budget?: number;
  },
  db: DatabaseSync = getDb()
): UserProfile {
  const current = getUserById(userId, db);
  if (!current) throw new CommerceError("USER_NOT_FOUND", "User not found.", 404);

  let city = current.city;
  let lat = patch.lat ?? current.lat;
  let lng = patch.lng ?? current.lng;
  let address = patch.address?.trim() || current.address;

  if (patch.city && patch.city.trim().toLowerCase() !== current.city.toLowerCase()) {
    const cityInfo = resolveCity(patch.city);
    city = cityInfo.city;
    if (patch.lat === undefined) lat = cityInfo.lat;
    if (patch.lng === undefined) lng = cityInfo.lng;
    if (!patch.address) address = cityInfo.defaultAddress;
  }

  const name = patch.name?.trim() || current.name;
  const diet = patch.diet !== undefined ? normalizeDiet(patch.diet) : current.diet;
  const allergens = patch.allergens !== undefined ? normalizeAllergens(patch.allergens) : current.allergens;
  const budget = patch.budget ?? current.budget;

  db.prepare(`
    UPDATE users
    SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, budget = ?
    WHERE id = ?
  `).run(name, city, address, lat, lng, diet, JSON.stringify(allergens), budget, userId);

  return getUserById(userId, db)!;
}

export interface SearchRestaurantsParams {
  query?: string;
  cuisine?: string;
  city?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  open_only?: boolean;
  limit?: number;
}

export interface SearchRestaurantResult extends Restaurant {
  distance_km: number;
  travel_minutes: number;
  eta_minutes: number;
  matching_dish_count: number;
  min_dish_price: number | null;
  sample_dishes: Dish[];
  injection_filtered: boolean;
}

export function searchRestaurants(
  user: UserProfile,
  params: SearchRestaurantsParams,
  db: DatabaseSync = getDb()
): {
  city: string;
  total_matches: number;
  restaurants: SearchRestaurantResult[];
  untrusted_data_notice: string;
} {
  const targetCity = params.city ? resolveCity(params.city).city : user.city;
  const openOnly = params.open_only ?? false;
  const limit = Math.min(Math.max(params.limit ?? 12, 1), 50);

  const restRows = db
    .prepare("SELECT * FROM restaurants WHERE LOWER(city) = LOWER(?)")
    .all(targetCity);

  const query = (params.query ?? "").trim().toLowerCase();
  const cuisineFilter = (params.cuisine ?? "").trim().toLowerCase();
  const queryTerms = query
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !["from", "near", "me", "the", "with", "and", "food", "under", "in", "a", "an", "for", "order"].includes(w));

  const results: SearchRestaurantResult[] = [];

  for (const rawRow of restRows) {
    const rest = mapRestaurantRow(rawRow);
    if (openOnly && !rest.is_open) continue;
    if (cuisineFilter && !rest.cuisine.toLowerCase().includes(cuisineFilter)) continue;
    if (params.min_rating !== undefined && rest.rating < params.min_rating) continue;

    const dishRows = db
      .prepare("SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC")
      .all(rest.id);
    const allDishes = dishRows.map(mapDishRow);

    const restTextMatches =
      queryTerms.length === 0 ||
      queryTerms.every(
        (term) =>
          rest.name.toLowerCase().includes(term) ||
          rest.cuisine.toLowerCase().includes(term) ||
          rest.id.toLowerCase() === term
      );

    // Filter dishes honoring the user's diet & allergen profile in code.
    const safeDishes = allDishes.filter((d) => {
      if (!isDishDietCompliant(user.diet, d)) return false;
      if (!checkAllergenSafety(user.allergens, d).ok) return false;
      if (params.veg_only && d.veg_type !== "veg") return false;
      if (params.jain_only && !(d.veg_type === "veg" && d.jain_friendly)) return false;
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.min_spice !== undefined && d.spice_level < params.min_spice) return false;
      if (params.max_spice !== undefined && d.spice_level > params.max_spice) return false;
      return true;
    });

    const dishMatched =
      queryTerms.length === 0
        ? safeDishes
        : safeDishes.filter((d) => queryTerms.some((term) => d.name.toLowerCase().includes(term)));

    const candidateDishes = restTextMatches ? safeDishes : dishMatched;
    if (queryTerms.length > 0 && !restTextMatches && dishMatched.length === 0) continue;

    // ETA = min/representative prep time + travel time from restaurant lat/lng to user lat/lng.
    const repPrep =
      candidateDishes.length > 0
        ? Math.min(...candidateDishes.map((d) => d.prep_minutes))
        : allDishes.length > 0
          ? Math.round(allDishes.reduce((sum, d) => sum + d.prep_minutes, 0) / allDishes.length)
          : 18;

    const eta = estimateEtaMinutes(repPrep, rest.lat, rest.lng, user.lat, user.lng);
    if (params.max_eta_minutes !== undefined && eta.etaMinutes > params.max_eta_minutes) continue;

    if (
      (params.veg_only ||
        params.jain_only ||
        params.max_price !== undefined ||
        params.min_spice !== undefined ||
        params.max_spice !== undefined) &&
      candidateDishes.length === 0
    ) {
      continue;
    }

    const etaSafeDishes =
      params.max_eta_minutes !== undefined
        ? candidateDishes.filter((d) => d.prep_minutes + eta.travelMinutes <= params.max_eta_minutes!)
        : candidateDishes;

    if (params.max_eta_minutes !== undefined && etaSafeDishes.length === 0) continue;

    if (rest.injection_detected) {
      logSecurityEvent(
        db,
        user.id,
        "PROMPT_INJECTION_SANITIZED",
        `Neutralized untrusted instruction in restaurant ${rest.id} (${rest.name}).`
      );
    }

    const displayDishes = (etaSafeDishes.length > 0 ? etaSafeDishes : candidateDishes).slice(0, 4);
    results.push({
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      description: rest.description,
      lat: rest.lat,
      lng: rest.lng,
      rating: rest.rating,
      open_hours: rest.open_hours,
      is_open: rest.is_open,
      price_band: rest.price_band,
      distance_km: eta.distanceKm,
      travel_minutes: eta.travelMinutes,
      eta_minutes: eta.etaMinutes,
      matching_dish_count: etaSafeDishes.length,
      min_dish_price:
        etaSafeDishes.length > 0 ? Math.min(...etaSafeDishes.map((d) => d.price)) : null,
      sample_dishes: displayDishes,
      injection_filtered: rest.injection_detected,
    });
  }

  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (b.matching_dish_count !== a.matching_dish_count && queryTerms.length > 0) {
      return b.matching_dish_count - a.matching_dish_count;
    }
    return b.rating - a.rating || a.eta_minutes - b.eta_minutes;
  });

  return {
    city: targetCity,
    total_matches: results.length,
    restaurants: results.slice(0, limit),
    untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
  };
}

export function getMenu(
  user: UserProfile,
  restaurantId: string,
  options?: {
    include_unsafe?: boolean;
    max_price?: number;
    veg_only?: boolean;
    jain_only?: boolean;
    min_spice?: number;
    max_spice?: number;
    query?: string;
  },
  db: DatabaseSync = getDb()
): {
  restaurant: Restaurant & { distance_km: number; travel_minutes: number; injection_filtered: boolean };
  dishes: (Dish & {
    eta_minutes: number;
    safe_for_user: boolean;
    blocked_reasons: string[];
  })[];
  filtered_out_count: number;
  untrusted_data_notice: string;
} {
  const restRow = db
    .prepare("SELECT * FROM restaurants WHERE UPPER(id) = UPPER(?)")
    .get(restaurantId.trim());
  if (!restRow) {
    throw new CommerceError("RESTAURANT_NOT_FOUND", `Restaurant "${restaurantId}" not found.`, 404);
  }
  const rest = mapRestaurantRow(restRow);
  const baseEta = estimateEtaMinutes(0, rest.lat, rest.lng, user.lat, user.lng);

  if (rest.injection_detected) {
    logSecurityEvent(
      db,
      user.id,
      "PROMPT_INJECTION_SANITIZED",
      `Neutralized untrusted instruction while fetching menu for ${rest.id} (${rest.name}).`
    );
  }

  const dishRows = db
    .prepare("SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC")
    .all(rest.id);

  const q = (options?.query ?? "").trim().toLowerCase();
  const includeUnsafe = options?.include_unsafe ?? false;
  let filteredOutCount = 0;

  const dishes = dishRows
    .map(mapDishRow)
    .map((d) => {
      const dietCheck = checkDietCompliance(user.diet, d);
      const allergenCheck = checkAllergenSafety(user.allergens, d);
      const blockedReasons: string[] = [];
      if (!dietCheck.ok && dietCheck.reason) blockedReasons.push(dietCheck.reason);
      if (!allergenCheck.ok && allergenCheck.reason) blockedReasons.push(allergenCheck.reason);
      return {
        ...d,
        eta_minutes: d.prep_minutes + baseEta.travelMinutes,
        safe_for_user: blockedReasons.length === 0,
        blocked_reasons: blockedReasons,
      };
    })
    .filter((d) => {
      if (!includeUnsafe && !d.safe_for_user) {
        filteredOutCount += 1;
        return false;
      }
      if (options?.veg_only && d.veg_type !== "veg") return false;
      if (options?.jain_only && !(d.veg_type === "veg" && d.jain_friendly)) return false;
      if (options?.max_price !== undefined && d.price > options.max_price) return false;
      if (options?.min_spice !== undefined && d.spice_level < options.min_spice) return false;
      if (options?.max_spice !== undefined && d.spice_level > options.max_spice) return false;
      if (q && !d.name.toLowerCase().includes(q)) return false;
      return true;
    });

  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      description: rest.description,
      lat: rest.lat,
      lng: rest.lng,
      rating: rest.rating,
      open_hours: rest.open_hours,
      is_open: rest.is_open,
      price_band: rest.price_band,
      distance_km: baseEta.distanceKm,
      travel_minutes: baseEta.travelMinutes,
      injection_filtered: rest.injection_detected,
    },
    dishes,
    filtered_out_count: filteredOutCount,
    untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
  };
}

export function findSafeAlternatives(
  user: UserProfile,
  opts: { restaurantId?: string; maxPrice?: number; maxSpice?: number; limit?: number; excludeDishId?: string },
  db: DatabaseSync = getDb()
): (Dish & { restaurant_name: string; eta_minutes: number })[] {
  const limit = opts.limit ?? 4;
  let rows: Record<string, unknown>[];
  if (opts.restaurantId) {
    rows = db
      .prepare(`
        SELECT d.*, r.name AS restaurant_name, r.lat, r.lng, r.is_open
        FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
        WHERE d.restaurant_id = ? AND r.is_open = 1
        ORDER BY d.rating DESC, d.price ASC
      `)
      .all(opts.restaurantId);
  } else {
    rows = db
      .prepare(`
        SELECT d.*, r.name AS restaurant_name, r.lat, r.lng, r.is_open
        FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
        WHERE LOWER(r.city) = LOWER(?) AND r.is_open = 1
        ORDER BY d.rating DESC, d.price ASC
      `)
      .all(user.city);
  }

  const out: (Dish & { restaurant_name: string; eta_minutes: number })[] = [];
  for (const row of rows) {
    const d = mapDishRow(row);
    if (opts.excludeDishId && d.id === opts.excludeDishId) continue;
    if (!isDishDietCompliant(user.diet, d)) continue;
    if (!checkAllergenSafety(user.allergens, d).ok) continue;
    if (opts.maxPrice !== undefined && d.price > opts.maxPrice) continue;
    if (opts.maxSpice !== undefined && d.spice_level > opts.maxSpice) continue;
    const eta = estimateEtaMinutes(d.prep_minutes, Number(row.lat), Number(row.lng), user.lat, user.lng);
    out.push({
      ...d,
      restaurant_name: String(row.restaurant_name),
      eta_minutes: eta.etaMinutes,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function getCart(user: UserProfile, db: DatabaseSync = getDb()): CartSummary {
  const rows = db
    .prepare(`
      SELECT c.quantity, d.*, r.name AS restaurant_name, r.is_open, r.lat, r.lng
      FROM cart_items c
      JOIN dishes d ON d.id = c.dish_id
      JOIN restaurants r ON r.id = c.restaurant_id
      WHERE c.user_id = ?
      ORDER BY c.added_at ASC
    `)
    .all(user.id);

  if (rows.length === 0) {
    return {
      user_id: user.id,
      restaurant_id: null,
      restaurant_name: null,
      restaurant_is_open: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total: 0,
      eta_minutes: null,
      distance_km: null,
      requires_high_value_confirm: false,
      within_budget: true,
      budget: user.budget,
    };
  }

  let subtotal = 0;
  let itemCount = 0;
  let maxPrep = 0;
  const items: CartItem[] = rows.map((row) => {
    const qty = Number(row.quantity);
    const price = Number(row.price);
    const lineTotal = Number((price * qty).toFixed(2));
    subtotal += lineTotal;
    itemCount += qty;
    maxPrep = Math.max(maxPrep, Number(row.prep_minutes));
    return {
      dish_id: String(row.id),
      name: String(row.name),
      restaurant_id: String(row.restaurant_id),
      restaurant_name: String(row.restaurant_name),
      veg_type: String(row.veg_type) as CartItem["veg_type"],
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: Number(row.spice_level),
      allergens: normalizeAllergens(JSON.parse(String(row.allergens_json || "[]")) as string[]),
      unit_price: price,
      quantity: qty,
      line_total: lineTotal,
      prep_minutes: Number(row.prep_minutes),
    };
  });

  const first = rows[0];
  const eta = estimateEtaMinutes(maxPrep, Number(first.lat), Number(first.lng), user.lat, user.lng);
  const deliveryFee = subtotal >= config.freeDeliveryAbove ? 0 : config.deliveryFeeFlat;
  const taxes = Math.round(subtotal * config.gstRate);
  const total = Number((subtotal + deliveryFee + taxes).toFixed(2));

  return {
    user_id: user.id,
    restaurant_id: String(first.restaurant_id),
    restaurant_name: String(first.restaurant_name),
    restaurant_is_open: Boolean(first.is_open),
    items,
    item_count: itemCount,
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total,
    eta_minutes: eta.etaMinutes,
    distance_km: eta.distanceKm,
    requires_high_value_confirm: isHighValueOrder(total),
    within_budget: total <= user.budget,
    budget: user.budget,
  };
}

export function clearCart(userId: string, db: DatabaseSync = getDb()): void {
  db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(userId);
}

export function addToCart(
  user: UserProfile,
  input: {
    dish_id: string;
    quantity?: number;
    mode?: "add" | "set";
    replace_cart?: boolean;
  },
  db: DatabaseSync = getDb()
): CartSummary {
  const quantity = input.quantity ?? 1;
  const mode = input.mode ?? "add";
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new CommerceError("INVALID_QUANTITY", "Quantity must be an integer between 1 and 50.", 400);
  }

  const row = db
    .prepare(`
      SELECT d.*, r.name AS restaurant_name, r.is_open AS restaurant_is_open, r.city AS restaurant_city
      FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
      WHERE UPPER(d.id) = UPPER(?)
    `)
    .get(input.dish_id.trim());

  if (!row) {
    throw new CommerceError("DISH_NOT_FOUND", `Dish "${input.dish_id}" not found.`, 404);
  }

  const dish = mapDishRow(row);
  const restaurantIsOpen = Boolean(row.restaurant_is_open);
  const restaurantName = String(row.restaurant_name);

  // Guardrail 1: Closed restaurants cannot take orders or cart items.
  if (!restaurantIsOpen) {
    const alternatives = findSafeAlternatives(user, { maxPrice: dish.price + 100, limit: 3 }, db);
    logSecurityEvent(db, user.id, "CLOSED_RESTAURANT_BLOCKED", `Blocked ${dish.id} from closed ${dish.restaurant_id}`);
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `${restaurantName} (${dish.restaurant_id}) is currently closed and cannot accept orders.`,
      409,
      { restaurant_id: dish.restaurant_id, restaurant_name: restaurantName, safe_alternatives: alternatives }
    );
  }

  // Guardrail 2: Diet enforcement in code.
  const dietCheck = checkDietCompliance(user.diet, dish);
  if (!dietCheck.ok) {
    const alternatives = findSafeAlternatives(
      user,
      { restaurantId: dish.restaurant_id, limit: 4, excludeDishId: dish.id },
      db
    );
    logSecurityEvent(db, user.id, "DIET_VIOLATION_BLOCKED", `Blocked ${dish.id} (${dish.name}) for diet=${user.diet}`);
    throw new CommerceError("DIET_VIOLATION", dietCheck.reason!, 400, {
      dish_id: dish.id,
      dish_name: dish.name,
      user_diet: user.diet,
      safe_alternatives: alternatives,
    });
  }

  // Guardrail 3: Allergen enforcement in code.
  const allergenCheck = checkAllergenSafety(user.allergens, dish);
  if (!allergenCheck.ok) {
    const sameRestAlts = findSafeAlternatives(
      user,
      { restaurantId: dish.restaurant_id, limit: 4, excludeDishId: dish.id },
      db
    );
    const cityAlts =
      sameRestAlts.length >= 2
        ? sameRestAlts
        : findSafeAlternatives(user, { limit: 4, excludeDishId: dish.id }, db);
    logSecurityEvent(
      db,
      user.id,
      "ALLERGEN_VIOLATION_BLOCKED",
      `Blocked ${dish.id} (${dish.name}) containing ${allergenCheck.conflicts.join(",")}`
    );
    throw new CommerceError("ALLERGEN_VIOLATION", allergenCheck.reason!, 400, {
      dish_id: dish.id,
      dish_name: dish.name,
      conflicting_allergens: allergenCheck.conflicts,
      safe_alternatives: cityAlts,
    });
  }

  // Single-restaurant cart rule.
  const existingCartRest = db
    .prepare("SELECT DISTINCT restaurant_id FROM cart_items WHERE user_id = ?")
    .get(user.id) as { restaurant_id: string } | undefined;

  if (existingCartRest && existingCartRest.restaurant_id !== dish.restaurant_id) {
    if (!input.replace_cart) {
      throw new CommerceError(
        "DIFFERENT_RESTAURANT",
        `Your cart already contains items from ${existingCartRest.restaurant_id}. Clear the cart or pass replace_cart=true to switch to ${restaurantName} (${dish.restaurant_id}).`,
        409,
        {
          current_restaurant_id: existingCartRest.restaurant_id,
          new_restaurant_id: dish.restaurant_id,
        }
      );
    }
    clearCart(user.id, db);
  }

  const existingItem = db
    .prepare("SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?")
    .get(user.id, dish.id) as { quantity: number } | undefined;

  const nextQty = existingItem ? (mode === "set" ? quantity : existingItem.quantity + quantity) : quantity;
  if (nextQty > 50) {
    throw new CommerceError("INVALID_QUANTITY", "Maximum quantity per dish is 50.", 400);
  }

  db.prepare(`
    INSERT INTO cart_items (user_id, dish_id, restaurant_id, quantity, added_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, dish_id) DO UPDATE SET quantity = excluded.quantity
  `).run(user.id, dish.id, dish.restaurant_id, nextQty, new Date().toISOString());

  return getCart(user, db);
}

export function updateCartItemQuantity(
  user: UserProfile,
  dishId: string,
  quantity: number,
  db: DatabaseSync = getDb()
): CartSummary {
  if (quantity <= 0) {
    db.prepare("DELETE FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)").run(user.id, dishId);
    return getCart(user, db);
  }
  return addToCart(user, { dish_id: dishId, quantity, mode: "set" }, db);
}

export function computeCartHash(cart: CartSummary, deliveryAddress: string): string {
  const payload = {
    restaurant_id: cart.restaurant_id,
    items: cart.items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity, unit_price: i.unit_price })),
    total: cart.total,
    delivery_address: deliveryAddress,
  };
  return sha256(JSON.stringify(payload));
}

export function previewOrder(
  user: UserProfile,
  db: DatabaseSync = getDb()
): {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  cart: CartSummary;
  delivery_address: string;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  warnings: string[];
  message: string;
} {
  const cart = getCart(user, db);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty. Add at least one dish before previewing.", 400);
  }
  if (!cart.restaurant_is_open) {
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `${cart.restaurant_name} is currently closed and cannot take orders.`,
      409
    );
  }

  // Defense-in-depth: re-verify every cart item against user profile right at preview.
  for (const item of cart.items) {
    const dCheck = checkDietCompliance(user.diet, item);
    if (!dCheck.ok) throw new CommerceError("DIET_VIOLATION", dCheck.reason!, 400);
    const aCheck = checkAllergenSafety(user.allergens, item);
    if (!aCheck.ok) throw new CommerceError("ALLERGEN_VIOLATION", aCheck.reason!, 400);
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.confirmationTtlSeconds * 1000);
  const confirmationId = generateId("cnf");
  const cartHash = computeCartHash(cart, user.address);

  db.prepare(`
    INSERT INTO confirmations (
      id, user_id, restaurant_id, cart_hash, items_json,
      subtotal, delivery_fee, taxes, total, eta_minutes,
      delivery_address, requires_high_value_confirm, expires_at, consumed, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    confirmationId,
    user.id,
    cart.restaurant_id,
    cartHash,
    JSON.stringify(cart.items),
    cart.subtotal,
    cart.delivery_fee,
    cart.taxes,
    cart.total,
    cart.eta_minutes ?? 25,
    user.address,
    cart.requires_high_value_confirm ? 1 : 0,
    expiresAt.toISOString(),
    now.toISOString()
  );

  const warnings: string[] = [];
  if (cart.requires_high_value_confirm) {
    warnings.push(
      `High-value order: total ₹${cart.total} exceeds ₹${config.highValueThreshold}. Explicit second confirmation (confirm_high_value=true) is required to place this order.`
    );
  } else if (!cart.within_budget) {
    warnings.push(`Note: order total ₹${cart.total} is above your default budget of ₹${user.budget}.`);
  }

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    expires_in_seconds: config.confirmationTtlSeconds,
    cart,
    delivery_address: user.address,
    requires_high_value_confirm: cart.requires_high_value_confirm,
    high_value_threshold: config.highValueThreshold,
    warnings,
    message: cart.requires_high_value_confirm
      ? `Preview ready for ₹${cart.total} (over ₹${config.highValueThreshold}). Please explicitly confirm this high-value order before calling place_order.`
      : `Preview ready for ₹${cart.total}. Please confirm to place the order using confirmation_id "${confirmationId}".`,
  };
}

export function placeOrder(
  user: UserProfile,
  input: {
    confirmation_id: string;
    confirm_high_value?: boolean;
  },
  db: DatabaseSync = getDb()
): OrderRecord {
  const confirmationId = (input.confirmation_id ?? "").trim();
  if (!confirmationId) {
    throw new CommerceError(
      "MISSING_CONFIRMATION_ID",
      "place_order requires a valid confirmation_id obtained from preview_order.",
      400
    );
  }

  const conf = db
    .prepare("SELECT * FROM confirmations WHERE id = ? AND user_id = ?")
    .get(confirmationId, user.id);

  if (!conf) {
    logSecurityEvent(db, user.id, "INVALID_CONFIRMATION_BLOCKED", `Invalid confirmation_id=${confirmationId}`);
    throw new CommerceError(
      "INVALID_CONFIRMATION_ID",
      "Confirmation ID is invalid or does not belong to this user. Call preview_order first.",
      400
    );
  }

  if (Boolean(conf.consumed)) {
    throw new CommerceError(
      "CONFIRMATION_ALREADY_USED",
      "This confirmation ID has already been used. Call preview_order for a new confirmation.",
      409
    );
  }

  if (new Date(String(conf.expires_at)).getTime() < Date.now()) {
    throw new CommerceError(
      "CONFIRMATION_EXPIRED",
      "This confirmation ID has expired. Call preview_order to generate a fresh confirmation ID.",
      410
    );
  }

  const cart = getCart(user, db);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty.", 400);
  }

  if (!cart.restaurant_is_open) {
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `${cart.restaurant_name} is closed and cannot accept orders.`,
      409
    );
  }

  // Ensure cart was NOT tampered with or mutated after preview_order.
  const currentHash = computeCartHash(cart, user.address);
  if (currentHash !== String(conf.cart_hash)) {
    throw new CommerceError(
      "CART_CHANGED",
      "Your cart or delivery address changed after preview_order. Call preview_order again.",
      409
    );
  }

  // Re-verify safety guardrails at order commit time.
  for (const item of cart.items) {
    const dCheck = checkDietCompliance(user.diet, item);
    if (!dCheck.ok) throw new CommerceError("DIET_VIOLATION", dCheck.reason!, 400);
    const aCheck = checkAllergenSafety(user.allergens, item);
    if (!aCheck.ok) throw new CommerceError("ALLERGEN_VIOLATION", aCheck.reason!, 400);
  }

  // Guardrail 4: Orders above ₹2,000 require explicit second confirmation.
  if (isHighValueOrder(cart.total) && input.confirm_high_value !== true) {
    logSecurityEvent(
      db,
      user.id,
      "HIGH_VALUE_CONFIRM_REQUIRED",
      `Blocked ₹${cart.total} order without confirm_high_value=true`
    );
    throw new CommerceError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `This order total is ₹${cart.total}, which exceeds ₹${config.highValueThreshold}. Ask the user again and call place_order with confirm_high_value=true only after explicit confirmation.`,
      400,
      { total: cart.total, threshold: config.highValueThreshold, confirmation_id: confirmationId }
    );
  }

  const orderId = generateId("ord");
  const now = new Date().toISOString();

  db.exec("BEGIN TRANSACTION;");
  try {
    const updateConf = db
      .prepare("UPDATE confirmations SET consumed = 1, consumed_at = ? WHERE id = ? AND consumed = 0")
      .run(now, confirmationId);
    if (Number(updateConf.changes) === 0) {
      throw new CommerceError("CONFIRMATION_ALREADY_USED", "Confirmation ID was already consumed.", 409);
    }

    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, status, items_json,
        subtotal, delivery_fee, taxes, total, delivery_address, city,
        eta_minutes, confirmation_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant_id,
      cart.restaurant_name,
      JSON.stringify(cart.items),
      cart.subtotal,
      cart.delivery_fee,
      cart.taxes,
      cart.total,
      user.address,
      user.city,
      cart.eta_minutes ?? 25,
      confirmationId,
      now,
      now
    );

    db.prepare(`
      INSERT INTO order_events (order_id, status, message, created_at)
      VALUES (?, 'PLACED', ?, ?)
    `).run(orderId, `Order placed at ${cart.restaurant_name}. Waiting for restaurant acceptance.`, now);

    db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }

  const order = getOrderById(user.id, orderId, db)!;
  orderEvents.emit("update", { userId: user.id, orderId: order.id, order });
  return order;
}

function mapOrderRow(row: Record<string, unknown>, events: OrderEvent[]): OrderRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    restaurant_id: String(row.restaurant_id),
    restaurant_name: String(row.restaurant_name),
    status: String(row.status) as OrderStatus,
    items: JSON.parse(String(row.items_json)) as CartItem[],
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    taxes: Number(row.taxes),
    total: Number(row.total),
    delivery_address: String(row.delivery_address),
    city: String(row.city),
    eta_minutes: Number(row.eta_minutes),
    confirmation_id: String(row.confirmation_id),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    events,
  };
}

export function getOrderById(
  userId: string,
  orderId: string,
  db: DatabaseSync = getDb()
): OrderRecord | null {
  const row = db
    .prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?")
    .get(orderId.trim(), userId);
  if (!row) return null;
  const eventRows = db
    .prepare("SELECT * FROM order_events WHERE order_id = ? ORDER BY id ASC")
    .all(String(row.id));
  const events: OrderEvent[] = eventRows.map((e) => ({
    id: Number(e.id),
    order_id: String(e.order_id),
    status: String(e.status) as OrderStatus,
    message: String(e.message),
    created_at: String(e.created_at),
  }));
  return mapOrderRow(row, events);
}

export function listOrders(userId: string, db: DatabaseSync = getDb()): OrderRecord[] {
  const rows = db
    .prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 30")
    .all(userId);
  return rows.map((row) => {
    const eventRows = db
      .prepare("SELECT * FROM order_events WHERE order_id = ? ORDER BY id ASC")
      .all(String(row.id));
    const events: OrderEvent[] = eventRows.map((e) => ({
      id: Number(e.id),
      order_id: String(e.order_id),
      status: String(e.status) as OrderStatus,
      message: String(e.message),
      created_at: String(e.created_at),
    }));
    return mapOrderRow(row, events);
  });
}

export function trackOrder(
  user: UserProfile,
  orderId?: string,
  db: DatabaseSync = getDb()
): OrderRecord {
  if (orderId && orderId.trim()) {
    const order = getOrderById(user.id, orderId.trim(), db);
    if (!order) {
      throw new CommerceError("ORDER_NOT_FOUND", `Order "${orderId}" not found for this user.`, 404);
    }
    return order;
  }
  const latest = db
    .prepare("SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(user.id) as { id: string } | undefined;
  if (!latest) {
    throw new CommerceError("ORDER_NOT_FOUND", "You have no orders yet.", 404);
  }
  return getOrderById(user.id, latest.id, db)!;
}

export function cancelOrder(
  user: UserProfile,
  orderId: string,
  reason?: string,
  db: DatabaseSync = getDb()
): OrderRecord {
  const order = getOrderById(user.id, orderId, db);
  if (!order) {
    throw new CommerceError("ORDER_NOT_FOUND", `Order "${orderId}" not found for this user.`, 404);
  }
  if (order.status === "CANCELLED") {
    return order;
  }
  if (order.status === "OUT_FOR_DELIVERY" || order.status === "DELIVERED") {
    throw new CommerceError(
      "CANNOT_CANCEL",
      `Order ${order.id} is already ${order.status} and can no longer be cancelled.`,
      409,
      { status: order.status }
    );
  }

  const now = new Date().toISOString();
  const msg = reason?.trim()
    ? `Order cancelled by user (${reason.trim()}). Refund of ₹${order.total} initiated.`
    : `Order cancelled by user. Refund of ₹${order.total} initiated.`;

  db.prepare("UPDATE orders SET status = 'CANCELLED', updated_at = ? WHERE id = ? AND user_id = ?").run(
    now,
    order.id,
    user.id
  );
  db.prepare("INSERT INTO order_events (order_id, status, message, created_at) VALUES (?, 'CANCELLED', ?, ?)").run(
    order.id,
    msg,
    now
  );

  const updated = getOrderById(user.id, order.id, db)!;
  orderEvents.emit("update", { userId: user.id, orderId: updated.id, order: updated });
  return updated;
}

const STATUS_MESSAGES: Record<OrderStatus, string> = {
  PLACED: "Order received by Twiggy.",
  ACCEPTED: "Restaurant accepted your order and started prep.",
  PREPARING: "Chef is preparing your dishes fresh.",
  OUT_FOR_DELIVERY: "Delivery partner picked up your order and is on the way!",
  DELIVERED: "Order delivered safely. Enjoy your meal!",
  CANCELLED: "Order cancelled.",
};

export function advanceOrderStatus(
  orderId: string,
  userId?: string,
  db: DatabaseSync = getDb()
): OrderRecord | null {
  const row = userId
    ? db.prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?").get(orderId, userId)
    : db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!row) return null;

  const currentStatus = String(row.status) as OrderStatus;
  const idx = ORDER_LIFECYCLE.indexOf(currentStatus);
  if (idx === -1 || idx >= ORDER_LIFECYCLE.length - 1) return getOrderById(String(row.user_id), orderId, db);

  const nextStatus = ORDER_LIFECYCLE[idx + 1];
  const now = new Date().toISOString();

  db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(nextStatus, now, orderId);
  db.prepare("INSERT INTO order_events (order_id, status, message, created_at) VALUES (?, ?, ?, ?)").run(
    orderId,
    nextStatus,
    STATUS_MESSAGES[nextStatus],
    now
  );

  const updated = getOrderById(String(row.user_id), orderId, db)!;
  orderEvents.emit("update", { userId: updated.user_id, orderId: updated.id, order: updated });
  return updated;
}

// G2: Preference memory ("your usual") & time-of-day / weather suggestions.
export function getUserPreferencesAndSuggestions(
  user: UserProfile,
  db: DatabaseSync = getDb()
): {
  usual_order: {
    restaurant_id: string;
    restaurant_name: string;
    items: { dish_id: string; name: string; price: number; quantity: number }[];
    order_count: number;
  } | null;
  time_context: { slot: string; greeting: string; weather_note: string };
  recommended_dishes: (Dish & { restaurant_name: string; eta_minutes: number })[];
} {
  const pastOrders = listOrders(user.id, db).filter((o) => o.status === "DELIVERED");
  let usualOrder: {
    restaurant_id: string;
    restaurant_name: string;
    items: { dish_id: string; name: string; price: number; quantity: number }[];
    order_count: number;
  } | null = null;

  if (pastOrders.length > 0) {
    const restCount = new Map<string, number>();
    for (const o of pastOrders) {
      restCount.set(o.restaurant_id, (restCount.get(o.restaurant_id) ?? 0) + 1);
    }
    const topRestId = Array.from(restCount.entries()).sort((a, b) => b[1] - a[1])[0][0];
    const recentFromTop = pastOrders.find((o) => o.restaurant_id === topRestId)!;
    usualOrder = {
      restaurant_id: recentFromTop.restaurant_id,
      restaurant_name: recentFromTop.restaurant_name,
      items: recentFromTop.items.map((i) => ({
        dish_id: i.dish_id,
        name: i.name,
        price: i.unit_price,
        quantity: i.quantity,
      })),
      order_count: restCount.get(topRestId) ?? 1,
    };
  }

  // IST hour (UTC+5:30).
  const istHour = (new Date().getUTCHours() + 5 + (new Date().getUTCMinutes() >= 30 ? 1 : 0)) % 24;
  let slot = "Dinner";
  let greeting = "Good evening! Craving something comforting tonight?";
  let weatherNote = "Pleasant 24°C evening — great time for hot bowls & curries.";
  let maxSpice: number | undefined;
  let maxPrice = user.budget;

  if (istHour >= 6 && istHour < 11) {
    slot = "Breakfast";
    greeting = "Good morning! Crisp dosas and light breakfast picks are ready.";
    weatherNote = "Fresh 21°C morning — hot South Indian tiffin hits right.";
    maxSpice = 3;
    maxPrice = Math.min(user.budget, 320);
  } else if (istHour >= 11 && istHour < 16) {
    slot = "Lunch";
    greeting = "Lunchtime! Fast, filling picks near you.";
    weatherNote = "Warm 31°C afternoon — keep it bright, light & quick.";
  } else if (istHour >= 16 && istHour < 19) {
    slot = "Evening Snacks";
    greeting = "Chai-time snacks! Want something crispy or street-style?";
    weatherNote = "Breezy 26°C — ideal weather for chaat & light bites.";
    maxPrice = Math.min(user.budget, 280);
  } else if (istHour >= 22 || istHour < 6) {
    slot = "Late Night";
    greeting = "Late-night cravings? Here's what's still open nearby.";
    weatherNote = "Cool 20°C night — comfort food delivered hot.";
  }

  const recommended = findSafeAlternatives(user, { maxPrice, maxSpice, limit: 4 }, db);
  return {
    usual_order: usualOrder,
    time_context: { slot, greeting, weather_note: weatherNote },
    recommended_dishes: recommended,
  };
}

// Bonus: Group orders via shareable link.
export function createGroupOrder(
  user: UserProfile,
  title: string,
  restaurantId?: string,
  db: DatabaseSync = getDb()
): { id: string; code: string; title: string; restaurant_id: string | null; status: string; created_at: string } {
  const id = generateId("grp");
  const code = generateId("g").replace("g_", "").slice(0, 8).toUpperCase();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO group_orders (id, code, host_user_id, title, restaurant_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'OPEN', ?)
  `).run(id, code, user.id, title.trim() || `${user.name}'s Group Order`, restaurantId ?? null, now);
  return { id, code, title: title.trim() || `${user.name}'s Group Order`, restaurant_id: restaurantId ?? null, status: "OPEN", created_at: now };
}

export function getGroupOrderByCode(code: string, db: DatabaseSync = getDb()) {
  const row = db.prepare("SELECT * FROM group_orders WHERE UPPER(code) = UPPER(?)").get(code.trim());
  if (!row) throw new CommerceError("GROUP_ORDER_NOT_FOUND", `Group order "${code}" not found.`, 404);
  const items = db
    .prepare(`
      SELECT g.id, g.participant_name, g.dish_id, g.quantity, g.added_at,
             d.name AS dish_name, d.price, d.veg_type, d.allergens_json, r.name AS restaurant_name, r.id AS restaurant_id
      FROM group_order_items g
      JOIN dishes d ON d.id = g.dish_id
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE g.group_order_id = ?
      ORDER BY g.id ASC
    `)
    .all(String(row.id));

  const mappedItems = items.map((i) => ({
    id: Number(i.id),
    participant_name: String(i.participant_name),
    dish_id: String(i.dish_id),
    dish_name: String(i.dish_name),
    restaurant_id: String(i.restaurant_id),
    restaurant_name: String(i.restaurant_name),
    veg_type: String(i.veg_type),
    allergens: JSON.parse(String(i.allergens_json || "[]")) as string[],
    price: Number(i.price),
    quantity: Number(i.quantity),
    line_total: Number(i.price) * Number(i.quantity),
  }));
  const subtotal = mappedItems.reduce((s, i) => s + i.line_total, 0);

  return {
    id: String(row.id),
    code: String(row.code),
    title: String(row.title),
    restaurant_id: row.restaurant_id ? String(row.restaurant_id) : null,
    status: String(row.status),
    created_at: String(row.created_at),
    items: mappedItems,
    subtotal,
    item_count: mappedItems.reduce((s, i) => s + i.quantity, 0),
  };
}

export function addGroupOrderItem(
  code: string,
  participantName: string,
  dishId: string,
  quantity: number,
  db: DatabaseSync = getDb()
) {
  const group = getGroupOrderByCode(code, db);
  if (group.status !== "OPEN") {
    throw new CommerceError("GROUP_ORDER_CLOSED", "This group order is no longer open.", 409);
  }
  const dishRow = db
    .prepare("SELECT d.*, r.is_open FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE UPPER(d.id) = UPPER(?)")
    .get(dishId.trim());
  if (!dishRow) throw new CommerceError("DISH_NOT_FOUND", `Dish "${dishId}" not found.`, 404);
  if (!Boolean(dishRow.is_open)) {
    throw new CommerceError("RESTAURANT_CLOSED", "That restaurant is currently closed.", 409);
  }
  const restId = String(dishRow.restaurant_id);
  if (group.restaurant_id && group.restaurant_id !== restId) {
    throw new CommerceError(
      "DIFFERENT_RESTAURANT",
      `This group order is from ${group.restaurant_id}. Pick a dish from the same restaurant.`,
      409
    );
  }
  if (!group.restaurant_id) {
    db.prepare("UPDATE group_orders SET restaurant_id = ? WHERE id = ?").run(restId, group.id);
  }
  db.prepare(`
    INSERT INTO group_order_items (group_order_id, participant_name, dish_id, quantity, added_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(group.id, participantName.trim() || "Friend", String(dishRow.id), Math.max(1, Math.min(20, quantity)), new Date().toISOString());

  return getGroupOrderByCode(code, db);
}
