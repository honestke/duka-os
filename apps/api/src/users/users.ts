import { Body, Controller, ForbiddenException, Get, Injectable, Post, ConflictException } from "@nestjs/common";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../audit/audit.service.js";
import { hashPassword } from "../auth/crypto.js";
import { isUniqueViolation, password } from "../auth/auth.service.js";
import { Auth, ClientIp, Roles, ZodPipe, type AuthContext } from "../common/http.js";
import { Database } from "../db/database.js";
import { users } from "../db/schema.js";

export const createUserSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(254),
  password,
  role: z.enum(["manager", "cashier"]),
});
type CreateUser = z.infer<typeof createUserSchema>;

const publicFields = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  active: users.active,
  createdAt: users.createdAt,
};

@Injectable()
export class UsersService {
  constructor(
    private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  list(auth: AuthContext) {
    return this.db.withTenant(auth.businessId, (tx) =>
      tx.select(publicFields).from(users).where(eq(users.businessId, auth.businessId)).orderBy(asc(users.createdAt)),
    );
  }

  /** Owners add managers and cashiers; managers add cashiers only. */
  async create(auth: AuthContext, input: CreateUser, ip?: string) {
    if (auth.role === "manager" && input.role !== "cashier") {
      throw new ForbiddenException("Managers can only add cashiers");
    }
    const passwordHash = await hashPassword(input.password);
    try {
      return await this.db.withTenant(auth.businessId, async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({ businessId: auth.businessId, name: input.name, email: input.email, role: input.role, passwordHash })
          .returning(publicFields);
        await this.audit.record(tx, {
          businessId: auth.businessId,
          actorUserId: auth.userId,
          action: "user.created",
          entity: "user",
          entityId: user!.id,
          details: { role: input.role },
          ip,
        });
        return user!;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("An account with this e-mail already exists");
      throw err;
    }
  }
}

@Controller("v1/users")
@Roles("manager")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.users.list(auth);
  }

  @Post()
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(createUserSchema)) body: CreateUser, @ClientIp() ip?: string) {
    return this.users.create(auth, body, ip);
  }
}
