import "dotenv/config";
import express from "express";
import cors from "cors";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import { config } from "./utils/config.js";
import { getDb } from "./db/database.js";
import { seedDatabase } from "./db/seed.js";
import { startOrderSimulator } from "./commerce/simulator.js";
import { handleMcpRequest } from "./mcp/server.js";
import { createApiRouter } from "./routes/api.js";

let seededOnce = false;
export function ensureDatabaseSeeded(): void {
  if (seededOnce) return;
  const db = getDb();
  const restCount = Number(
    (db.prepare("SELECT COUNT(*) AS c FROM restaurants").get() as { c: number }).c
  );
  if (restCount < 120) {
    const seeded = seedDatabase(db);
    console.log("Auto-seeded database:", seeded);
  }
  seededOnce = true;
}

export function createApp(options?: {
  portGetter?: () => number;
  baseUrlGetter?: () => string;
  skipStatic?: boolean;
}) {
  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: "1mb" }));

  let lastRequestBaseUrl = "";
  app.use((req, _res, next) => {
    const host = (req.headers["x-forwarded-host"] as string | undefined) || req.headers.host;
    const proto = (req.headers["x-forwarded-proto"] as string | undefined) || "http";
    if (host) {
      lastRequestBaseUrl = `${proto.split(",")[0].trim()}://${host.split(",")[0].trim()}`;
    }
    ensureDatabaseSeeded();
    next();
  });

  const getBaseUrl = () => {
    if (options?.baseUrlGetter) return options.baseUrlGetter();
    if (config.isVercel && lastRequestBaseUrl) return lastRequestBaseUrl;
    const p = options?.portGetter ? options.portGetter() : config.port;
    return `http://127.0.0.1:${p}`;
  };

  app.get("/health", (_req, res) => {
    const db = getDb();
    const restCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM restaurants").get() as { c: number }).c
    );
    const dishCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM dishes").get() as { c: number }).c
    );
    res.json({
      status: "ok",
      service: "twiggy-genie-mcp",
      runtime: config.isVercel ? "vercel-serverless" : "node",
      restaurants: restCount,
      dishes: dishCount,
      timestamp: new Date().toISOString(),
    });
  });

  // Remote Streamable HTTP MCP endpoint (/mcp) with per-user bearer auth
  app.all("/mcp", (req, res) => {
    void handleMcpRequest(req, res);
  });

  // Commerce API + Eval token + Genie chat SSE + Group orders
  app.use("/api", createApiRouter(getBaseUrl));

  // Serve built React frontend in production if present (Vercel CDN serves public/ directly)
  if (!options?.skipStatic) {
    const publicDir = path.resolve("./public");
    const webDist = fs.existsSync(publicDir) ? publicDir : path.resolve("./web/dist");
    if (fs.existsSync(webDist)) {
      app.use(express.static(webDist));
      app.get(/^\/(?!api|mcp|health).*/, (_req, res) => {
        res.sendFile(path.join(webDist, "index.html"));
      });
    }
  }

  return app;
}

export function startServer(port = config.port): Promise<Server> {
  ensureDatabaseSeeded();
  startOrderSimulator();

  let actualPort = port;
  const app = createApp({ portGetter: () => actualPort });

  return new Promise((resolve) => {
    const server = app.listen(port, "0.0.0.0", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") actualPort = addr.port;
      console.log(`Twiggy server listening on http://localhost:${actualPort}`);
      console.log(`MCP Streamable HTTP endpoint: http://localhost:${actualPort}/mcp`);
      resolve(server);
    });
  });
}

const app = createApp({ skipStatic: config.isVercel });

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isMain && !config.isVercel) {
  void startServer(config.port);
}

export default app;
