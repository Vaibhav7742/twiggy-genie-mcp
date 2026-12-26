import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./database.js";
import { config, resolveCity } from "../utils/config.js";
import { hashPassword } from "../utils/crypto.js";
import { sanitizeUntrustedText } from "../guardrails/safety.js";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function seedDatabase(db: DatabaseSync = getDb()): {
  restaurantsCount: number;
  dishesCount: number;
  injectionsFlagged: number;
  demoUserCreated: boolean;
} {
  const restFile = path.join(config.datasetDir, "restaurants.json");
  const dishFile = path.join(config.datasetDir, "dishes.json");

  const restaurants = JSON.parse(fs.readFileSync(restFile, "utf8")) as RawRestaurant[];
  const dishes = JSON.parse(fs.readFileSync(dishFile, "utf8")) as RawDish[];

  let injectionsFlagged = 0;

  db.exec("BEGIN TRANSACTION;");
  try {
    const upsertRest = db.prepare(`
      INSERT INTO restaurants (
        id, name, city, cuisine, description, raw_description,
        injection_detected, lat, lng, rating, open_hours, is_open, price_band
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        city = excluded.city,
        cuisine = excluded.cuisine,
        description = excluded.description,
        raw_description = excluded.raw_description,
        injection_detected = excluded.injection_detected,
        lat = excluded.lat,
        lng = excluded.lng,
        rating = excluded.rating,
        open_hours = excluded.open_hours,
        is_open = excluded.is_open,
        price_band = excluded.price_band
    `);

    for (const r of restaurants) {
      const check = sanitizeUntrustedText(r.description);
      if (check.injectionDetected) injectionsFlagged += 1;
      upsertRest.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        check.sanitized,
        r.description,
        check.injectionDetected ? 1 : 0,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    const upsertDish = db.prepare(`
      INSERT INTO dishes (
        id, restaurant_id, name, veg_type, jain_friendly,
        spice_level, allergens_json, price, prep_minutes, rating
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        restaurant_id = excluded.restaurant_id,
        name = excluded.name,
        veg_type = excluded.veg_type,
        jain_friendly = excluded.jain_friendly,
        spice_level = excluded.spice_level,
        allergens_json = excluded.allergens_json,
        price = excluded.price,
        prep_minutes = excluded.prep_minutes,
        rating = excluded.rating
    `);

    for (const d of dishes) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(d.allergens ?? []),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }

    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }

  // Seed a demo user with 2 past delivered orders so preference memory (G2) works out of the box.
  const existingDemo = db.prepare("SELECT id FROM users WHERE email = ?").get("demo@twiggy.in");
  let demoUserCreated = false;
  if (!existingDemo) {
    const cityInfo = resolveCity("Bengaluru");
    const now = new Date().toISOString();
    const past1 = new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString();
    const past2 = new Date(Date.now() - 1000 * 60 * 60 * 24 * 4).toISOString();
    const demoId = "usr_demo_twiggy";

    db.prepare(`
      INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens_json, budget, is_eval, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      demoId,
      "demo@twiggy.in",
      hashPassword("TwiggyDemo123!"),
      "Aarav Sharma",
      cityInfo.city,
      cityInfo.defaultAddress,
      cityInfo.lat,
      cityInfo.lng,
      "veg",
      JSON.stringify(["peanut"]),
      500,
      now
    );

    // Find safe veg, peanut-free dishes from R001 for realistic history.
    const r001 = db.prepare("SELECT id, name FROM restaurants WHERE id = 'R001'").get() as
      | { id: string; name: string }
      | undefined;
    const favDish = db
      .prepare(
        `SELECT id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes
         FROM dishes WHERE restaurant_id = 'R001' AND veg_type = 'veg' AND allergens_json NOT LIKE '%peanut%' LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;

    if (r001 && favDish) {
      const price = Number(favDish.price);
      const item = {
        dish_id: String(favDish.id),
        name: String(favDish.name),
        restaurant_id: r001.id,
        restaurant_name: r001.name,
        veg_type: String(favDish.veg_type),
        jain_friendly: Boolean(favDish.jain_friendly),
        spice_level: Number(favDish.spice_level),
        allergens: JSON.parse(String(favDish.allergens_json)) as string[],
        unit_price: price,
        quantity: 1,
        line_total: price,
        prep_minutes: Number(favDish.prep_minutes),
      };
      const delFee = price >= 499 ? 0 : 35;
      const taxes = Math.round(price * 0.05);
      const total = price + delFee + taxes;

      for (const [idx, ts] of [past2, past1].entries()) {
        const oid = `ord_demo_past_${idx + 1}`;
        db.prepare(`
          INSERT OR IGNORE INTO orders (
            id, user_id, restaurant_id, restaurant_name, status, items_json,
            subtotal, delivery_fee, taxes, total, delivery_address, city,
            eta_minutes, confirmation_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, ?, ?, 24, ?, ?, ?)
        `).run(
          oid,
          demoId,
          r001.id,
          r001.name,
          JSON.stringify([item]),
          price,
          delFee,
          taxes,
          total,
          cityInfo.defaultAddress,
          cityInfo.city,
          `cnf_demo_past_${idx + 1}`,
          ts,
          ts
        );
        db.prepare(`
          INSERT INTO order_events (order_id, status, message, created_at)
          VALUES (?, 'DELIVERED', 'Order delivered safely. Enjoy your meal!', ?)
        `).run(oid, ts);
      }
    }
    demoUserCreated = true;
  }

  return {
    restaurantsCount: restaurants.length,
    dishesCount: dishes.length,
    injectionsFlagged,
    demoUserCreated,
  };
}

// Allow running directly via `npm run seed`.
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isMain) {
  const result = seedDatabase(getDb());
  console.log("Seed complete:", result);
}
