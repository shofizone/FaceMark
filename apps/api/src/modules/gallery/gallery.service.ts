import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { GalleryOp, Prisma, TemplateSource } from '@prisma/client';

import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConsentService } from '../consent/consent.service';

export interface CreateTemplateInput {
  studentId: string;
  vector: Buffer;
  modelVersion: string;
  dim: number;
  dtype: string;
  qualityScore?: number;
  source?: TemplateSource;
}

export interface GalleryTemplateDto {
  id: string;
  studentId: string;
  /** base64 of the raw little-endian vector bytes. */
  vector: string;
  qualityScore: number | null;
}

export interface GalleryResponse {
  sectionId: string;
  galleryVersion: string;
  modelVersion: string;
  /** Read these; never assume 512/float32 (ADR-0005). */
  dim: number | null;
  dtype: string | null;
  /**
   * False when this section has no templates for the requested model version. The
   * client must then refuse to match and fall back — it must not degrade gracefully.
   */
  modelVersionAvailable: boolean;
  students: { studentId: string; name: string; alwaysConfirm: boolean }[];
  templates: GalleryTemplateDto[];
}

@Injectable()
export class GalleryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly consent: ConsentService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Store an enrollment template.
   *
   * The consent check happens *inside* the transaction, before the write. CLAUDE.md
   * rule 3: there is no code path that persists biometric data without a consent check
   * upstream, and putting the check in the same transaction is what makes "upstream"
   * mean something under concurrency — a revocation committing mid-enrollment cannot
   * slip between the check and the insert.
   */
  async createTemplate(input: CreateTemplateInput, actorId: string) {
    const expectedBytes = input.dim * bytesPerElement(input.dtype);
    if (input.vector.byteLength !== expectedBytes) {
      throw new BadRequestException(
        `vector is ${input.vector.byteLength} bytes, expected ${expectedBytes} for ${input.dim}-d ${input.dtype}`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await this.consent.assertBiometricConsent(input.studentId, tx);

      const template = await tx.faceTemplate.create({
        data: {
          studentId: input.studentId,
          vector: new Uint8Array(input.vector),
          modelVersion: input.modelVersion,
          dim: input.dim,
          dtype: input.dtype,
          qualityScore: input.qualityScore ?? null,
          source: input.source ?? TemplateSource.ENROLLMENT,
        },
      });

      await this.recordMutation(tx, {
        studentId: input.studentId,
        templateId: template.id,
        modelVersion: input.modelVersion,
        op: GalleryOp.UPSERT,
      });

      await this.audit.record(
        {
          action: 'template.created',
          entity: 'face_template',
          entityId: template.id,
          actorId,
          // Never the vector itself — CLAUDE.md rule 2. The audit log is a log.
          after: {
            studentId: input.studentId,
            modelVersion: input.modelVersion,
            dim: input.dim,
            qualityScore: input.qualityScore ?? null,
          },
        },
        tx,
      );

      return { id: template.id, createdAt: template.createdAt };
    });
  }

  /**
   * Revoke every template for a student and propagate the deletion to devices.
   *
   * Order matters: tombstones are written **before** the templates are deleted. A
   * device that was offline during the revocation learns about it from the tombstone,
   * and a tombstone written after the delete could be lost to a crash in between,
   * leaving the device matching a face it must no longer recognise.
   */
  async revokeStudentBiometrics(studentId: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const templates = await tx.faceTemplate.findMany({
        where: { studentId, active: true },
        select: { id: true, modelVersion: true },
      });

      for (const template of templates) {
        await this.recordMutation(tx, {
          studentId,
          templateId: template.id,
          modelVersion: template.modelVersion,
          op: GalleryOp.DELETE,
        });
      }

      await tx.consent.updateMany({
        where: { studentId, type: 'BIOMETRIC', revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.faceTemplate.deleteMany({ where: { studentId } });

      await this.audit.record(
        {
          action: 'template.erased',
          entity: 'student',
          entityId: studentId,
          actorId,
          after: { erasedTemplates: templates.length },
        },
        tx,
      );

      return { erased: templates.length };
    });
  }

  /**
   * Read a section's gallery for one model version.
   *
   * Scoped to the section, never institution-wide (ADR-0006), and filtered by model
   * version, never mixed (ADR-0005).
   */
  async getGallery(sectionId: string, modelVersion: string): Promise<GalleryResponse> {
    const section = await this.prisma.section.findUnique({
      where: { id: sectionId },
      include: {
        enrollments: {
          where: { droppedAt: null },
          include: { student: { select: { id: true, name: true } } },
        },
      },
    });
    if (!section) throw new NotFoundException('Section not found');

    const studentIds = section.enrollments.map((e) => e.studentId);
    const templates = await this.prisma.faceTemplate.findMany({
      where: { studentId: { in: studentIds }, modelVersion, active: true },
      select: { id: true, studentId: true, vector: true, qualityScore: true, dim: true, dtype: true },
    });

    const flags = await this.prisma.lookalikeFlag.findMany({
      where: { OR: [{ studentA: { in: studentIds } }, { studentB: { in: studentIds } }] },
    });
    const alwaysConfirm = new Set(flags.flatMap((f) => [f.studentA, f.studentB]));

    const first = templates[0];
    return {
      sectionId,
      galleryVersion: section.galleryVersion.toString(),
      modelVersion,
      dim: first?.dim ?? null,
      dtype: first?.dtype ?? null,
      modelVersionAvailable: templates.length > 0,
      students: section.enrollments.map((e) => ({
        studentId: e.studentId,
        name: e.student.name,
        alwaysConfirm: alwaysConfirm.has(e.studentId),
      })),
      templates: templates.map((t) => ({
        id: t.id,
        studentId: t.studentId,
        vector: Buffer.from(t.vector).toString('base64'),
        qualityScore: t.qualityScore ? Number(t.qualityScore) : null,
      })),
    };
  }

  /**
   * Write a tombstone for every section the student is enrolled in, bumping each
   * section's gallery version.
   *
   * Per-section because galleries are per-section: a student in three sections produces
   * three tombstones, and a device syncing any one of them learns about the change.
   */
  private async recordMutation(
    tx: Prisma.TransactionClient,
    input: { studentId: string; templateId: string; modelVersion: string; op: GalleryOp },
  ): Promise<void> {
    const enrollments = await tx.sectionEnrollment.findMany({
      where: { studentId: input.studentId, droppedAt: null },
      select: { sectionId: true },
    });

    for (const { sectionId } of enrollments) {
      const section = await tx.section.update({
        where: { id: sectionId },
        data: { galleryVersion: { increment: 1 } },
        select: { galleryVersion: true },
      });

      await tx.galleryMutation.create({
        data: {
          sectionId,
          galleryVersion: section.galleryVersion,
          op: input.op,
          studentId: input.studentId,
          templateId: input.templateId,
          modelVersion: input.modelVersion,
        },
      });
    }
  }
}

function bytesPerElement(dtype: string): number {
  switch (dtype) {
    case 'float32':
      return 4;
    case 'float16':
      return 2;
    case 'int8':
      return 1;
    default:
      throw new BadRequestException(`unsupported dtype: ${dtype}`);
  }
}
