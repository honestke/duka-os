import { randomUUID } from "node:crypto";
import type { NextFunction, Response } from "express";
import { pino } from "pino";
import type { AuthedRequest } from "./http.js";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  redact: {
    paths: ["req.headers.authorization", "req.headers.cookie", "*.password", "*.refreshToken", "*.passwordHash"],
    censor: "[redacted]",
  },
});

/** Gives every request an id, echoes it back, and logs one line per request. */
export function requestLogger(req: AuthedRequest, res: Response, next: NextFunction) {
  const incoming = req.header("x-request-id");
  req.requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader("x-request-id", req.requestId);
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    logger.info(
      {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Number(process.hrtime.bigint() - started) / 1e6,
        businessId: req.auth?.businessId,
        userId: req.auth?.userId,
      },
      "request",
    );
  });
  next();
}
