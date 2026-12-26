import crypto from "node:crypto";
import { config } from "./config.js";

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

const COMMON_WEAK_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "password@123",
  "12345678",
  "123456789",
  "qwerty123",
  "admin123",
  "welcome123",
  "letmein123",
  "twiggy123",
]);

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto
    .scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
    .toString("hex");
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived}`;
}

export function isLegacyPasswordHash(storedHash: string): boolean {
  return !storedHash.startsWith("scrypt$");
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash) return false;
  try {
    if (storedHash.startsWith("scrypt$")) {
      const parts = storedHash.split("$");
      if (parts.length !== 6) return false;
      const [, nStr, rStr, pStr, salt, keyHex] = parts;
      const N = Number(nStr);
      const r = Number(rStr);
      const p = Number(pStr);
      if (!salt || !keyHex || !N || !r || !p) return false;
      const expected = Buffer.from(keyHex, "hex");
      const derived = crypto.scryptSync(password, salt, expected.length, { N, r, p });
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    }
    // Legacy <salt>:<hash> format support (upgraded automatically on login).
    const [salt, keyHex] = storedHash.split(":");
    if (!salt || !keyHex) return false;
    const expected = Buffer.from(keyHex, "hex");
    const derived = crypto.scryptSync(password, salt, expected.length);
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface PasswordStrengthResult {
  score: number; // 0..4
  label: "Weak" | "Fair" | "Good" | "Strong";
  valid: boolean;
  issues: string[];
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const issues: string[] = [];
  const hasMinLen = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  const isCommon = COMMON_WEAK_PASSWORDS.has(password.toLowerCase());

  if (!hasMinLen) issues.push("at least 8 characters");
  if (!hasUpper) issues.push("an uppercase letter");
  if (!hasLower) issues.push("a lowercase letter");
  if (!hasNumber) issues.push("a number");
  if (!hasSymbol) issues.push("a symbol");
  if (isCommon) issues.push("not a common password");

  let score = 0;
  if (hasMinLen) score += 1;
  if (hasUpper && hasLower) score += 1;
  if (hasNumber) score += 1;
  if (hasSymbol && !isCommon) score += 1;
  if (isCommon) score = Math.min(score, 1);

  const label: PasswordStrengthResult["label"] =
    score >= 4 ? "Strong" : score === 3 ? "Good" : score === 2 ? "Fair" : "Weak";

  return { score, label, valid: issues.length === 0, issues };
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

export function sha256(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function fromBase64url(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf8");
}

export interface TokenPayload {
  sub: string;
  email: string;
  isEval?: boolean;
  iat: number;
  exp: number;
}

export function signToken(payload: { sub: string; email: string; isEval?: boolean }, expiresInSec = 60 * 60 * 24 * 7): string {
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const bodyObj: TokenPayload = {
    sub: payload.sub,
    email: payload.email,
    isEval: payload.isEval,
    iat: now,
    exp: now + expiresInSec,
  };
  const body = base64url(JSON.stringify(bodyObj));
  const data = `${header}.${body}`;
  const sig = base64url(crypto.createHmac("sha256", config.jwtSecret).update(data).digest());
  return `${data}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const data = `${header}.${body}`;
    const expected = base64url(crypto.createHmac("sha256", config.jwtSecret).update(data).digest());
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const payload = JSON.parse(fromBase64url(body)) as TokenPayload;
    if (!payload.sub || typeof payload.exp !== "number") return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}
