import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "../utils/config.js";

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

export function getDb(overridePath?: string): DatabaseSync {
  const targetPath = overridePath ? path.resolve(overridePath) : config.databasePath;
  if (dbInstance && dbInstancePath === targetPath) {
    return dbInstance;
  }
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
  if (targetPath !== ":memory:") {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec("PRAGMA foreign_keys = ON;");
  if (targetPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  initSchema(db);
  dbInstance = db;
  dbInstancePath = targetPath;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    dbInstancePath = null;
  }
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      diet TEXT NOT NULL DEFAULT 'veg',
      allergens_json TEXT NOT NULL DEFAULT '[]',
      budget REAL NOT NULL DEFAULT 500,
      is_eval INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      description TEXT NOT NULL,
      raw_description TEXT NOT NULL,
      injection_detected INTEGER NOT NULL DEFAULT 0,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      rating REAL NOT NULL,
      open_hours TEXT NOT NULL,
      is_open INTEGER NOT NULL DEFAULT 1,
      price_band INTEGER NOT NULL DEFAULT 2
    );

    CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants(city);
    CREATE INDEX IF NOT EXISTS idx_restaurants_cuisine ON restaurants(cuisine);

    CREATE TABLE IF NOT EXISTS dishes (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      veg_type TEXT NOT NULL,
      jain_friendly INTEGER NOT NULL DEFAULT 0,
      spice_level INTEGER NOT NULL DEFAULT 2,
      allergens_json TEXT NOT NULL DEFAULT '[]',
      price REAL NOT NULL,
      prep_minutes INTEGER NOT NULL,
      rating REAL NOT NULL,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
    CREATE INDEX IF NOT EXISTS idx_dishes_veg ON dishes(veg_type);
    CREATE INDEX IF NOT EXISTS idx_dishes_price ON dishes(price);

    CREATE TABLE IF NOT EXISTS cart_items (
      user_id TEXT NOT NULL,
      dish_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      added_at TEXT NOT NULL,
      PRIMARY KEY (user_id, dish_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS confirmations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      cart_hash TEXT NOT NULL,
      items_json TEXT NOT NULL,
      subtotal REAL NOT NULL,
      delivery_fee REAL NOT NULL,
      taxes REAL NOT NULL,
      total REAL NOT NULL,
      eta_minutes INTEGER NOT NULL,
      delivery_address TEXT NOT NULL,
      requires_high_value_confirm INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      consumed INTEGER NOT NULL DEFAULT 0,
      consumed_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      restaurant_name TEXT NOT NULL,
      status TEXT NOT NULL,
      items_json TEXT NOT NULL,
      subtotal REAL NOT NULL,
      delivery_fee REAL NOT NULL,
      taxes REAL NOT NULL,
      total REAL NOT NULL,
      delivery_address TEXT NOT NULL,
      city TEXT NOT NULL,
      eta_minutes INTEGER NOT NULL,
      confirmation_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

    CREATE TABLE IF NOT EXISTS order_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      status TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id);

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      state_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      tool_calls_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_orders (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      host_user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      restaurant_id TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at TEXT NOT NULL,
      FOREIGN KEY (host_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_order_id TEXT NOT NULL,
      participant_name TEXT NOT NULL,
      dish_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      added_at TEXT NOT NULL,
      FOREIGN KEY (group_order_id) REFERENCES group_orders(id) ON DELETE CASCADE,
      FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS security_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      event_type TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}
