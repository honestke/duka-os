import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  PipeTransform,
  SetMetadata,
  createParamDecorator,
  type ExecutionContext,
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { z } from "zod";
import type { Role } from "../db/schema.js";
import { logger } from "./logger.js";

/** Who is calling, taken from a verified access token. */
export interface AuthContext {
  userId: string;
  businessId: string;
  role: Role;
}

export type AuthedRequest = Request & { auth?: AuthContext; requestId?: string };

export const IS_PUBLIC = "duka:isPublic";
export const ROLES = "duka:roles";

/** Skips the access-token check. Use only for sign-in, sign-up and callbacks. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Limits a route to the listed roles. Owners may always act as managers. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.auth) throw new Error("Auth context missing: route is not protected");
  return req.auth;
});

export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext): string | undefined => {
  return ctx.switchToHttp().getRequest<Request>().ip;
});

/** Validates and narrows a request part with a zod schema. */
@Injectable()
export class ZodPipe<S extends z.ZodType> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException({
        message: "Validation failed",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    return parsed.data;
  }
}

/**
 * Turns every error into a consistent JSON body. Unexpected errors are logged
 * with the request id and reported to the client without internal detail.
 */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<AuthedRequest>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload = typeof body === "string" ? { message: body } : (body as Record<string, unknown>);
      res.status(status).json({ statusCode: status, ...payload, requestId: req.requestId });
      return;
    }

    logger.error({ err: exception, requestId: req.requestId, path: req.path }, "unhandled error");
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: 500,
      message: "Something went wrong. Quote the request id if you contact support.",
      requestId: req.requestId,
    });
  }
}
