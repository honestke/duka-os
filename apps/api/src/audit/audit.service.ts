import { Injectable } from "@nestjs/common";
import { desc, eq } from "drizzle-orm";
import { Database, type Tx } from "../db/database.js";
import { auditLog } from "../db/schema.js";

export interface AuditEntry {
  businessId: string;
  actorUserId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ip?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly db: Database) {}

  /** Records an entry in the caller's transaction, so it commits or rolls back with the change. */
  async record(tx: Tx, entry: AuditEntry): Promise<void> {
    await tx.insert(auditLog).values({
      businessId: entry.businessId,
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      details: entry.details ?? {},
      ip: entry.ip ?? null,
    });
  }

  list(businessId: string, limit = 100) {
    return this.db.withTenant(businessId, (tx) =>
      tx
        .select()
        .from(auditLog)
        .where(eq(auditLog.businessId, businessId))
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(limit),
    );
  }
}
