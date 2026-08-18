import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../src/common/audit/audit.service';
import { ConsentMissingError, ConsentService } from '../src/modules/consent/consent.service';
import { GalleryService } from '../src/modules/gallery/gallery.service';
import { SessionsService } from '../src/modules/sessions/sessions.service';
import { owner, resetData } from './helpers';

const MODEL = 'w600k_mbf';
const DIM = 8;

function vector(seed: number): Buffer {
  const f = new Float32Array(DIM);
  for (let i = 0; i < DIM; i++) f[i] = Math.sin(seed + i);
  return Buffer.from(f.buffer);
}

describe('gallery and sessions', () => {
  const prisma = owner as never;
  const audit = new AuditService(prisma);
  const consent = new ConsentService(prisma, audit);
  const gallery = new GalleryService(prisma, consent, audit);
  const sessions = new SessionsService(prisma, audit);

  let sectionId: string;
  let teacherId: string;
  let deviceId: string;
  let amina: string;
  let bilal: string;

  beforeEach(async () => {
    await resetData();

    const institution = await owner.institution.create({ data: { name: 'Demo' } });
    const teacher = await owner.user.create({
      data: {
        institutionId: institution.id,
        role: 'TEACHER',
        email: `t-${randomUUID()}@x.test`,
        passwordHash: 'x',
      },
    });
    teacherId = teacher.id;
    deviceId = (await owner.device.create({ data: { userId: teacher.id, platform: 'web' } })).id;

    const course = await owner.course.create({
      data: { institutionId: institution.id, code: 'C1', title: 'Course' },
    });
    sectionId = (
      await owner.section.create({ data: { courseId: course.id, teacherId, term: 'T1' } })
    ).id;

    for (const name of ['Amina', 'Bilal']) {
      const student = await owner.student.create({
        data: { institutionId: institution.id, externalId: name, name },
      });
      await owner.sectionEnrollment.create({ data: { sectionId, studentId: student.id } });
      if (name === 'Amina') amina = student.id;
      else bilal = student.id;
    }
  });

  const grantConsent = (studentId: string) =>
    consent.grant(
      studentId,
      { type: 'BIOMETRIC', grantedBy: 'self', version: '1.0' },
      teacherId,
    );

  describe('consent gate (CLAUDE.md rule 3)', () => {
    it('refuses to store a template without consent', async () => {
      await expect(
        gallery.createTemplate(
          { studentId: amina, vector: vector(1), modelVersion: MODEL, dim: DIM, dtype: 'float32' },
          teacherId,
        ),
      ).rejects.toThrow(ConsentMissingError);

      expect(await owner.faceTemplate.count()).toBe(0);
    });

    it('stores it once consent exists', async () => {
      await grantConsent(amina);
      const created = await gallery.createTemplate(
        { studentId: amina, vector: vector(1), modelVersion: MODEL, dim: DIM, dtype: 'float32' },
        teacherId,
      );
      expect(created.id).toBeTruthy();
    });

    it('rejects a vector whose length disagrees with the declared dim', async () => {
      await grantConsent(amina);
      await expect(
        gallery.createTemplate(
          { studentId: amina, vector: Buffer.alloc(9), modelVersion: MODEL, dim: DIM, dtype: 'float32' },
          teacherId,
        ),
      ).rejects.toThrow(/vector is 9 bytes, expected 32 for 8-d float32/);
    });
  });

  describe('gallery reads', () => {
    beforeEach(async () => {
      await grantConsent(amina);
      await gallery.createTemplate(
        { studentId: amina, vector: vector(1), modelVersion: MODEL, dim: DIM, dtype: 'float32' },
        teacherId,
      );
    });

    it('returns dim and dtype rather than making the client assume them', async () => {
      const result = await gallery.getGallery(sectionId, MODEL);
      expect(result.dim).toBe(DIM);
      expect(result.dtype).toBe('float32');
      expect(result.modelVersionAvailable).toBe(true);
    });

    it('reports the model version as unavailable when nothing matches', async () => {
      // ADR-0005: the client must refuse to match, not degrade to another version.
      const result = await gallery.getGallery(sectionId, 'some-future-model-v2');
      expect(result.modelVersionAvailable).toBe(false);
      expect(result.templates).toHaveLength(0);
    });

    it('lists every enrolled student, including those with no templates', async () => {
      // Otherwise a student without templates cannot be marked present via fallback.
      const result = await gallery.getGallery(sectionId, MODEL);
      expect(result.students.map((s) => s.studentId).sort()).toEqual([amina, bilal].sort());
    });

    it('bumps the gallery version on every mutation', async () => {
      const before = await gallery.getGallery(sectionId, MODEL);
      await gallery.createTemplate(
        { studentId: amina, vector: vector(2), modelVersion: MODEL, dim: DIM, dtype: 'float32' },
        teacherId,
      );
      const after = await gallery.getGallery(sectionId, MODEL);
      expect(BigInt(after.galleryVersion)).toBeGreaterThan(BigInt(before.galleryVersion));
    });
  });

  describe('consent revocation propagation', () => {
    it('leaves a tombstone so an offline device can learn about the deletion', async () => {
      await grantConsent(amina);
      await gallery.createTemplate(
        { studentId: amina, vector: vector(1), modelVersion: MODEL, dim: DIM, dtype: 'float32' },
        teacherId,
      );

      const { erased } = await gallery.revokeStudentBiometrics(amina, teacherId);
      expect(erased).toBe(1);

      // The template is gone...
      expect(await owner.faceTemplate.count({ where: { studentId: amina } })).toBe(0);

      // ...but the record that it *was* deleted survives, which is the whole point.
      const tombstones = await owner.galleryMutation.findMany({
        where: { studentId: amina, op: 'DELETE' },
      });
      expect(tombstones).toHaveLength(1);
      expect(tombstones[0]?.modelVersion).toBe(MODEL);
    });

    it('revokes the consent record too, so re-enrollment is blocked', async () => {
      await grantConsent(amina);
      await gallery.createTemplate(
        { studentId: amina, vector: vector(1), modelVersion: MODEL, dim: DIM, dtype: 'float32' },
        teacherId,
      );
      await gallery.revokeStudentBiometrics(amina, teacherId);

      await expect(
        gallery.createTemplate(
          { studentId: amina, vector: vector(3), modelVersion: MODEL, dim: DIM, dtype: 'float32' },
          teacherId,
        ),
      ).rejects.toThrow(ConsentMissingError);
    });
  });

  describe('session lifecycle (ADR-0009)', () => {
    const clock = { deviceMonotonicMs: 1000, serverOffsetMs: 0, offsetAgeMs: 0 };

    it('snapshots the roster at open', async () => {
      const session = await sessions.open({
        sectionId,
        teacherId,
        deviceId,
        captureMode: 'GROUP',
        clock,
      });
      expect(session.rosterSnapshot.sort()).toEqual([amina, bilal].sort());
    });

    it('flags a session opened with a stale clock offset rather than rejecting it', async () => {
      // Rejecting would break the offline promise; flagging keeps it auditable.
      const session = await sessions.open({
        sectionId,
        teacherId,
        deviceId,
        captureMode: 'GROUP',
        clock: { ...clock, offsetAgeMs: 8 * 24 * 60 * 60 * 1000 },
      });
      expect(session.clockSuspect).toBe(true);
    });

    it('materialises an explicit absence for everyone not resolved', async () => {
      const session = await sessions.open({
        sectionId,
        teacherId,
        deviceId,
        captureMode: 'GROUP',
        clock,
      });

      const result = await sessions.confirm(
        session.id,
        [
          {
            recordId: randomUUID(),
            studentId: amina,
            status: 'PRESENT',
            decisionSource: 'AUTO_MATCH',
            confidence: 0.82,
          },
        ],
        teacherId,
      );

      expect(result).toEqual({ sessionId: session.id, present: 1, absent: 1 });

      const bilalRecord = await owner.attendanceRecord.findUnique({
        where: { sessionId_studentId: { sessionId: session.id, studentId: bilal } },
      });
      expect(bilalRecord?.status).toBe('ABSENT');
      // Attributed to the teacher who confirmed, never to the matching pipeline.
      expect(bilalRecord?.decisionSource).toBe('TEACHER_CONFIRMED_ABSENT');
      expect(bilalRecord?.confidence).toBeNull();
    });

    it('is idempotent on retry', async () => {
      const session = await sessions.open({
        sectionId,
        teacherId,
        deviceId,
        captureMode: 'GROUP',
        clock,
      });
      const resolved = [
        {
          recordId: randomUUID(),
          studentId: amina,
          status: 'PRESENT' as const,
          decisionSource: 'AUTO_MATCH' as const,
          confidence: 0.82,
        },
      ];

      await sessions.confirm(session.id, resolved, teacherId);
      // A second confirm is rejected outright rather than silently duplicating.
      await expect(sessions.confirm(session.id, resolved, teacherId)).rejects.toThrow(
        /already closed/,
      );
      expect(await owner.attendanceRecord.count({ where: { sessionId: session.id } })).toBe(2);
    });

    it('rejects a student who is not on the roster snapshot', async () => {
      const session = await sessions.open({
        sectionId,
        teacherId,
        deviceId,
        captureMode: 'GROUP',
        clock,
      });
      await expect(
        sessions.confirm(
          session.id,
          [
            {
              recordId: randomUUID(),
              studentId: randomUUID(),
              status: 'PRESENT',
              decisionSource: 'AUTO_MATCH',
              confidence: 0.9,
            },
          ],
          teacherId,
        ),
      ).rejects.toThrow(/roster snapshot/);
    });

    it('rejects an AUTO_MATCH with no confidence before it reaches the database', async () => {
      const session = await sessions.open({
        sectionId,
        teacherId,
        deviceId,
        captureMode: 'GROUP',
        clock,
      });
      await expect(
        sessions.confirm(
          session.id,
          [
            {
              recordId: randomUUID(),
              studentId: amina,
              status: 'PRESENT',
              decisionSource: 'AUTO_MATCH',
              confidence: null,
            },
          ],
          teacherId,
        ),
      ).rejects.toThrow(/must carry a confidence/);
    });

    it('leaves no records at all when a session is never confirmed', async () => {
      // A failed session and a class where everyone was absent must stay
      // distinguishable — that is why absence is written, not inferred.
      const session = await sessions.open({
        sectionId,
        teacherId,
        deviceId,
        captureMode: 'GROUP',
        clock,
      });
      expect(await owner.attendanceRecord.count({ where: { sessionId: session.id } })).toBe(0);
      expect((await owner.classSession.findUnique({ where: { id: session.id } }))?.closedAt).toBeNull();
    });
  });
});
