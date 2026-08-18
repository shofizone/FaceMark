import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConsentType, Prisma } from '@prisma/client';

import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';

/**
 * Thrown when biometric processing is attempted without a live consent record.
 *
 * A distinct type rather than a bare ForbiddenException, because the caller's correct
 * response is specific: route the student to the non-biometric fallback, not show an
 * error. CLAUDE.md rule 3.
 */
export class ConsentMissingError extends ForbiddenException {
  constructor(readonly studentId: string) {
    super('No live biometric consent for this student — use the non-biometric fallback');
  }
}

@Injectable()
export class ConsentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The gate in front of every biometric operation.
   *
   * Call this *before* a photo is embedded, never after. There is exactly one place
   * that decides whether biometric processing is permitted, and this is it — a second
   * implementation somewhere else is how a code path ends up embedding without a check.
   */
  async assertBiometricConsent(
    studentId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (!(await this.hasLiveConsent(studentId, ConsentType.BIOMETRIC, tx))) {
      throw new ConsentMissingError(studentId);
    }
  }

  async hasLiveConsent(
    studentId: string,
    type: ConsentType = ConsentType.BIOMETRIC,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const live = await client.consent.findFirst({
      where: { studentId, type, revokedAt: null },
      select: { id: true },
    });
    return live !== null;
  }

  async grant(
    studentId: string,
    input: { type: ConsentType; grantedBy: string; documentRef?: string; version: string },
    actorId: string,
  ) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student) throw new NotFoundException('Student not found');

    return this.prisma.$transaction(async (tx) => {
      const consent = await tx.consent.create({
        data: {
          studentId,
          type: input.type,
          grantedBy: input.grantedBy,
          grantedAt: new Date(),
          documentRef: input.documentRef ?? null,
          version: input.version,
        },
      });

      await this.audit.record(
        {
          action: 'consent.granted',
          entity: 'consent',
          entityId: consent.id,
          actorId,
          after: {
            studentId,
            type: input.type,
            grantedBy: input.grantedBy,
            version: input.version,
          },
        },
        tx,
      );

      return consent;
    });
  }
}
