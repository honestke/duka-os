import { ConflictException, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AuditService } from "../audit/audit.service.js";
import { CONFIG, type Config } from "../config.js";
import { Database, type Tx } from "../db/database.js";
import { businesses, refreshTokens, users, type Role } from "../db/schema.js";
import { AccessTokens, dummyPasswordHash, hashPassword, randomSecret, sha256, verifyPassword } from "./crypto.js";

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;

const email = z.string().trim().toLowerCase().email().max(254);
export const password = z
  .string()
  .min(10, "must be at least 10 characters")
  .max(128)
  .refine((p) => /[a-zA-Z]/.test(p) && /\d/.test(p), "must contain letters and numbers");

export const registerSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(80),
  email,
  password,
});
export const loginSchema = z.object({ email, password: z.string().min(1).max(128) });
export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: { id: string; name: string; email: string; role: Role; businessId: string };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID = "Incorrect e-mail or password";

@Injectable()
export class AuthService {
  readonly tokens: AccessTokens;

  constructor(
    private readonly db: Database,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {
    this.tokens = new AccessTokens(config.JWT_SECRET, config.ACCESS_TOKEN_TTL_SECONDS);
  }

  /** Creates a business with its owner account and signs the owner in. */
  async register(input: RegisterInput, ip?: string): Promise<Session> {
    const passwordHash = await hashPassword(input.password);
    const businessId = randomUUID();
    try {
      return await this.db.withTenant(businessId, async (tx) => {
        await tx.insert(businesses).values({ id: businessId, name: input.businessName });
        const [owner] = await tx
          .insert(users)
          .values({ businessId, email: input.email, name: input.name, passwordHash, role: "owner" })
          .returning();
        await this.audit.record(tx, {
          businessId,
          actorUserId: owner!.id,
          action: "business.registered",
          entity: "business",
          entityId: businessId,
          ip,
        });
        return this.issueSession(tx, owner!, randomUUID());
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("An account with this e-mail already exists");
      throw err;
    }
  }

  async login(input: LoginInput, ip?: string): Promise<Session> {
    const outcome = await this.db.withAuthEmail(input.email, async (tx, scopeTo) => {
      const [user] = await tx.select().from(users).where(eq(users.email, input.email)).for("update");
      if (!user) {
        await verifyPassword(await dummyPasswordHash(), input.password);
        return { ok: false as const };
      }
      await scopeTo(user.businessId);

      const now = new Date();
      if (!user.active) return { ok: false as const };
      if (user.lockedUntil && user.lockedUntil > now) {
        await this.audit.record(tx, {
          ...actor(user),
          action: "auth.login_blocked_locked",
          entity: "user",
          entityId: user.id,
          ip,
        });
        return { ok: false as const, locked: true };
      }

      if (!(await verifyPassword(user.passwordHash, input.password))) {
        const failed = user.failedLogins + 1;
        const lock = failed >= MAX_FAILED_LOGINS;
        await tx
          .update(users)
          .set({
            failedLogins: lock ? 0 : failed,
            lockedUntil: lock ? new Date(now.getTime() + LOCKOUT_MINUTES * 60_000) : user.lockedUntil,
          })
          .where(eq(users.id, user.id));
        await this.audit.record(tx, {
          ...actor(user),
          action: lock ? "auth.account_locked" : "auth.login_failed",
          entity: "user",
          entityId: user.id,
          ip,
        });
        return { ok: false as const };
      }

      await tx.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, user.id));
      await this.audit.record(tx, { ...actor(user), action: "auth.login", entity: "user", entityId: user.id, ip });
      return { ok: true as const, session: await this.issueSession(tx, user, randomUUID()) };
    });

    if (outcome.ok) return outcome.session;
    // Same message whether the e-mail is unknown, the password is wrong or the
    // account is locked, so sign-in cannot be used to discover accounts.
    throw new UnauthorizedException(INVALID);
  }

  /**
   * Rotates a refresh token. Each token works once: presenting a used token
   * means it was stolen, so every token in its family is revoked.
   */
  async refresh(token: string): Promise<Session> {
    const businessId = token.split(".")[0] ?? "";
    if (!UUID.test(businessId)) throw new UnauthorizedException("Session expired");

    const result = await this.db.withTenant(businessId, async (tx) => {
      const [row] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, sha256(token)))
        .for("update");
      if (!row) return null;
      if (row.revokedAt) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
        await this.audit.record(tx, {
          businessId,
          actorUserId: row.userId,
          action: "auth.refresh_token_reuse",
          entity: "user",
          entityId: row.userId,
        });
        return { reused: true as const };
      }
      if (row.expiresAt <= new Date()) return null;

      const [user] = await tx.select().from(users).where(eq(users.id, row.userId));
      if (!user?.active) return null;
      await tx.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.id, row.id));
      return { session: await this.issueSession(tx, user, row.familyId) };
    });

    if (!result || "reused" in result) throw new UnauthorizedException("Session expired");
    return result.session;
  }

  async logout(token: string): Promise<void> {
    const businessId = token.split(".")[0] ?? "";
    if (!UUID.test(businessId)) return;
    await this.db.withTenant(businessId, async (tx) => {
      const [row] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, sha256(token)));
      if (!row) return;
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
    });
  }

  private async issueSession(tx: Tx, user: typeof users.$inferSelect, familyId: string): Promise<Session> {
    const refreshToken = `${user.businessId}.${randomSecret()}`;
    await tx.insert(refreshTokens).values({
      businessId: user.businessId,
      userId: user.id,
      familyId,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + this.config.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
    });
    return {
      accessToken: await this.tokens.sign({ userId: user.id, businessId: user.businessId, role: user.role }),
      refreshToken,
      expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, businessId: user.businessId },
    };
  }
}

function actor(user: typeof users.$inferSelect) {
  return { businessId: user.businessId, actorUserId: user.id };
}

export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "23505") return true;
  }
  return false;
}
