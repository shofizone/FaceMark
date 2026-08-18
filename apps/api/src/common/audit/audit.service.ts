import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';

/** Actions that must leave an audit trail. ADR-0008 lists the covered event classes. */
export type AuditAction =
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.refresh'
  | 'auth.refresh_reuse_detected'
  | 'auth.logout'
  | 'device.registered'
  | 'device.revoked'
  | 'student.created'
  | 'student.updated'
  | 'consent.granted'
  | 'consent.revoked'
  | 'template.created'
  | 'template.deactivated'
  | 'template.erased'
  | 'session.opened'
  | 'session.closed'
  | 'attendance.recorded'
  | 'attendance.overridden'
  | 'report.exported'
  | 'role.changed';

export interface AuditEntry {
  action: AuditAction;
  entity: string;
  entityId?: string | null;
  actorId?: string | null;
  deviceId?: string | null;
  requestId?: string | null;
  before?: Prisma.InputJsonValue | null;
  after?: Prisma.InputJsonValue | null;
}

/**
 * Writes to the append-only audit log.
 *
 * There is no update or delete method here, and there never will be — the table denies
 * both at the grant level and again by trigger (ADR-0008). A correction is a new,
 * compensating entry.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Record an audited action **inside the transaction that performs it**.
   *
   * Always pass the transaction client when one exists. An audited action whose log
   * write happens in a separate transaction can succeed while its log write fails,
   * producing exactly the silent gap the audit log exists to make impossible.
   */
  async record(entry: AuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditLog.create({
      data: {
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        actorId: entry.actorId ?? null,
        deviceId: entry.deviceId ?? null,
        requestId: entry.requestId ?? null,
        before: entry.before ?? Prisma.DbNull,
        after: entry.after ?? Prisma.DbNull,
      },
    });
  }

  /**
   * Strip anything that must never reach the audit log.
   *
   * CLAUDE.md rule 2: no embeddings, face crops, or photos in logs — and the audit log
   * is a log. Templates carry a `vector` blob, so any before/after snapshot of one is
   * scrubbed here rather than trusted not to include it.
   */
  static scrub<T extends Record<string, unknown>>(value: T): Record<string, unknown> {
    const forbidden = new Set(['vector', 'embedding', 'embeddings', 'photo', 'image', 'crop']);
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        forbidden.has(key) ? '[redacted]' : v,
      ]),
    );
  }
}
