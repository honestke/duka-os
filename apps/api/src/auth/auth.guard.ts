import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Role } from "../db/schema.js";
import { IS_PUBLIC, ROLES, type AuthedRequest } from "../common/http.js";
import { AuthService } from "./auth.service.js";

const RANK: Record<Role, number> = { cashier: 1, manager: 2, owner: 3 };

/**
 * Global guard: every route needs a valid access token unless marked
 * @Public(). @Roles() sets the lowest role allowed, so an owner passes a
 * manager-only route.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.header("authorization") ?? "";
    const match = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(header);
    const claims = match ? await this.auth.tokens.verify(match[1]!) : null;
    if (!claims) throw new UnauthorizedException("Sign in to continue");
    req.auth = claims;

    const allowed = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets);
    if (allowed?.length) {
      const needed = Math.min(...allowed.map((r) => RANK[r]));
      if (RANK[claims.role] < needed) throw new ForbiddenException("Your role cannot do this");
    }
    return true;
  }
}
