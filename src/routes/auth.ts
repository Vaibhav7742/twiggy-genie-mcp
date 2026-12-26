import type { Request, Response, NextFunction } from "express";
import { verifyToken } from "../utils/crypto.js";
import { getUserById } from "../commerce/service.js";
import type { UserProfile } from "../types.js";

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  authToken?: string;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  // Support query token for EventSource (SSE) where custom headers aren't available in browsers.
  const qToken = req.query.token;
  if (typeof qToken === "string" && qToken.trim()) {
    return qToken.trim();
  }
  return null;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Missing Authorization: Bearer <token> header.",
    });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({
      error: "INVALID_TOKEN",
      message: "Bearer token is invalid or expired.",
    });
    return;
  }
  const user = getUserById(payload.sub);
  if (!user) {
    res.status(401).json({
      error: "USER_NOT_FOUND",
      message: "User associated with this token no longer exists.",
    });
    return;
  }
  req.user = user;
  req.authToken = token;
  next();
}
