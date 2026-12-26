import path from "node:path";
import crypto from "node:crypto";

export const CITY_CENTERS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: {
    lat: 12.968,
    lng: 77.5871,
    defaultAddress: "42, 12th Main Rd, Indiranagar, Bengaluru 560038",
  },
  Chennai: {
    lat: 13.0689,
    lng: 80.2747,
    defaultAddress: "18, Khader Nawaz Khan Rd, Nungambakkam, Chennai 600006",
  },
  Delhi: {
    lat: 28.6225,
    lng: 77.2146,
    defaultAddress: "24, Connaught Place, Outer Circle, New Delhi 110001",
  },
  Hyderabad: {
    lat: 17.3892,
    lng: 78.4804,
    defaultAddress: "9, Road No. 36, Jubilee Hills, Hyderabad 500033",
  },
  Mumbai: {
    lat: 19.059,
    lng: 72.8782,
    defaultAddress: "14, Pali Hill Rd, Bandra West, Mumbai 400050",
  },
  Pune: {
    lat: 18.5116,
    lng: 73.8745,
    defaultAddress: "7, Lane 6, Koregaon Park, Pune 411001",
  },
};

export const SUPPORTED_CITIES = Object.keys(CITY_CENTERS);

const ephemeralSecret = crypto.randomBytes(32).toString("hex");

export const config = {
  port: Number(process.env.PORT ?? 3000),
  isVercel: Boolean(process.env.VERCEL),
  databasePath: path.resolve(
    process.env.DATABASE_PATH ?? (process.env.VERCEL ? "/tmp/twiggy.db" : "./data/twiggy.db")
  ),
  datasetDir: path.resolve(process.env.DATASET_DIR ?? "./data/twiggy_genie_v1"),
  jwtSecret: process.env.JWT_SECRET ?? ephemeralSecret,
  orderSimIntervalMs: Number(process.env.ORDER_SIM_INTERVAL_MS ?? (process.env.VERCEL ? 0 : 4000)),
  confirmationTtlSeconds: Number(process.env.CONFIRMATION_TTL_SECONDS ?? 600),
  highValueThreshold: Number(process.env.HIGH_VALUE_THRESHOLD ?? 2000),
  deliveryFeeFlat: 35,
  freeDeliveryAbove: 499,
  gstRate: 0.05,
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || "",
  geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-2.0-flash",
  groqApiKey: process.env.GROQ_API_KEY?.trim() || "",
  groqModel: process.env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile",
  openrouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || "",
  openrouterModel: process.env.OPENROUTER_MODEL?.trim() || "google/gemini-2.0-flash-001",
};

export function resolveCity(rawCity?: string): { city: string; lat: number; lng: number; defaultAddress: string } {
  const normalized = (rawCity ?? "").trim().toLowerCase();
  for (const [city, info] of Object.entries(CITY_CENTERS)) {
    if (city.toLowerCase() === normalized) {
      return { city, ...info };
    }
  }
  if (normalized === "bangalore") return { city: "Bengaluru", ...CITY_CENTERS.Bengaluru };
  if (normalized === "bombay") return { city: "Mumbai", ...CITY_CENTERS.Mumbai };
  if (normalized === "madras") return { city: "Chennai", ...CITY_CENTERS.Chennai };
  if (normalized === "new delhi") return { city: "Delhi", ...CITY_CENTERS.Delhi };
  return { city: "Bengaluru", ...CITY_CENTERS.Bengaluru };
}
