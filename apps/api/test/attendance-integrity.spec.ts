import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { owner, resetData } from './helpers';

/**
 * The CHECK constraints that make an attendance record auditable.
 *
 * These are the constraints a future refactor is most likely to trip over, and the
 * failure they prevent — a record that claims a machine decided but carries no score,
 * or an absence with no human behind it — is invisible until someone disputes it.
 */
describe('attendance record integrity', () => {
  let sessionId: string;
  let studentId: string;
  let otherStudentId: string;

  beforeEach(async () => {
    await resetData();

    const institution = await owner.institution.create({ data: { name: 'Integrity Institute' } });
    const teacher = await owner.user.create({
      data: {
        institutionId: institution.id,
        role: 'TEACHER',
        email: `t-${randomUUID()}@example.test`,
        passwordHash: 'x',
      },
    });
    const device = await owner.device.create({
      data: { userId: teacher.id, platform: 'android' },
    });
    const course = await owner.course.create({
      data: { institutionId: institution.id, code: 'INT-101', title: 'Integrity' },
    });
    const section = await owner.section.create({ data: { courseId: course.id, term: '2026-A' } });

    const student = await owner.student.create({
      data: { institutionId: institution.id, externalId: 's1', name: 'Amina' },
    });
    const other = await owner.student.create({
      data: { institutionId: institution.id, externalId: 's2', name: 'Bilal' },
    });
    studentId = student.id;
    otherStudentId = other.id;

    const session = await owner.classSession.create({
      data: {
        sectionId: section.id,
        teacherId: teacher.id,
        deviceId: device.id,
        scheduledSlot: new Date(),
        openedAt: new Date(),
        captureMode: 'GROUP',
        deviceMonotonicMs: 1_000n,
        serverOffsetMs: 0n,
        offsetAgeMs: 0n,
        rosterSnapshot: [student.id, other.id],
      },
    });
    sessionId = session.id;
  });

  const record = (over: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    sessionId,
    studentId,
    status: 'PRESENT' as const,
    decisionSource: 'AUTO_MATCH' as const,
    confidence: 0.91,
    createdAt: new Date(),
    ...over,
  });

  it('accepts an automatic match carrying its confidence', async () => {
    const created = await owner.attendanceRecord.create({ data: record() });
    expect(created.decisionSource).toBe('AUTO_MATCH');
  });

  it('rejects an automatic match with no confidence', async () => {
    // A record claiming the machine decided, with no score to audit, cannot be defended
    // when disputed.
    await expect(
      owner.attendanceRecord.create({ data: record({ confidence: null }) }),
    ).rejects.toThrow(/attendance_confidence_ck/);
  });

  it('rejects a human decision that carries a confidence', async () => {
    // A confidence on a teacher-made record invites reading it as if the machine decided.
    await expect(
      owner.attendanceRecord.create({
        data: record({ decisionSource: 'TEACHER_OVERRIDE', confidence: 0.8 }),
      }),
    ).rejects.toThrow(/attendance_confidence_ck/);
  });

  it('rejects an absence produced by the matching pipeline', async () => {
    // ADR-0009: absence is always a human decision. If this ever passes, something is
    // writing absences from the pipeline.
    await expect(
      owner.attendanceRecord.create({
        data: record({ status: 'ABSENT', decisionSource: 'AUTO_MATCH', confidence: 0.2 }),
      }),
    ).rejects.toThrow(/attendance_absent_is_human_ck/);
  });

  it('accepts a teacher-confirmed absence', async () => {
    const created = await owner.attendanceRecord.create({
      data: record({
        status: 'ABSENT',
        decisionSource: 'TEACHER_CONFIRMED_ABSENT',
        confidence: null,
      }),
    });
    expect(created.status).toBe('ABSENT');
  });

  it('rejects a confidence outside [-1, 1]', async () => {
    await expect(
      owner.attendanceRecord.create({ data: record({ confidence: 1.5 }) }),
    ).rejects.toThrow(/attendance_confidence_range_ck/);
  });

  describe('idempotency (ADR-0004)', () => {
    it('is idempotent on the client-generated UUID', async () => {
      const row = record();
      await owner.attendanceRecord.create({ data: row });

      // A retry of the same outbox item must be a no-op, not a duplicate.
      const again = await owner.attendanceRecord.upsert({
        where: { id: row.id },
        create: row,
        update: {},
      });

      expect(again.id).toBe(row.id);
      expect(await owner.attendanceRecord.count({ where: { sessionId } })).toBe(1);
    });

    it('refuses a second record for the same student in the same session', async () => {
      // The UUID alone does not cover this: a reinstalled app or a second device
      // generates a *different* UUID for the same real-world fact.
      await owner.attendanceRecord.create({ data: record() });
      await expect(
        owner.attendanceRecord.create({ data: record({ id: randomUUID() }) }),
      ).rejects.toThrow(/attendance_records_session_id_student_id_key|Unique constraint/i);
    });

    it('still allows a different student in the same session', async () => {
      await owner.attendanceRecord.create({ data: record() });
      const second = await owner.attendanceRecord.create({
        data: record({ id: randomUUID(), studentId: otherStudentId }),
      });
      expect(second.studentId).toBe(otherStudentId);
    });
  });
});

describe('other integrity constraints', () => {
  beforeEach(resetData);

  it('requires a non-super-admin to have an institution', async () => {
    await expect(
      owner.user.create({
        data: { role: 'TEACHER', email: `x-${randomUUID()}@example.test`, passwordHash: 'x' },
      }),
    ).rejects.toThrow(/users_institution_scope_ck/);
  });

  it('forbids a super admin from having one', async () => {
    const institution = await owner.institution.create({ data: { name: 'Scope Institute' } });
    await expect(
      owner.user.create({
        data: {
          institutionId: institution.id,
          role: 'SUPER_ADMIN',
          email: `sa-${randomUUID()}@example.test`,
          passwordHash: 'x',
        },
      }),
    ).rejects.toThrow(/users_institution_scope_ck/);
  });

  it('rejects a template whose blob length disagrees with its declared dim', async () => {
    // ADR-0005. A truncated vector would otherwise surface as a mysterious accuracy
    // problem rather than as an error at the point of the bug.
    const institution = await owner.institution.create({ data: { name: 'Vector Institute' } });
    const student = await owner.student.create({
      data: { institutionId: institution.id, externalId: 'v1', name: 'Probe' },
    });

    await expect(
      owner.faceTemplate.create({
        data: {
          studentId: student.id,
          vector: Buffer.alloc(100), // 100 bytes cannot be 512 float32s
          modelVersion: 'test-v1',
          dim: 512,
          dtype: 'float32',
          source: 'ENROLLMENT',
        },
      }),
    ).rejects.toThrow(/face_templates_vector_size_ck/);

    const ok = await owner.faceTemplate.create({
      data: {
        studentId: student.id,
        vector: Buffer.alloc(512 * 4),
        modelVersion: 'test-v1',
        dim: 512,
        dtype: 'float32',
        source: 'ENROLLMENT',
      },
    });
    expect(ok.dim).toBe(512);
  });

  it('stores a lookalike pair in one canonical order only', async () => {
    const a = '00000000-0000-4000-8000-000000000001';
    const b = '00000000-0000-4000-8000-000000000002';

    await owner.lookalikeFlag.create({ data: { studentA: a, studentB: b, similarity: 0.94 } });

    // Reversed order would let a lookup by (a,b) miss the flag entirely, silently
    // dropping the always_confirm policy for that pair.
    await expect(
      owner.lookalikeFlag.create({ data: { studentA: b, studentB: a, similarity: 0.94 } }),
    ).rejects.toThrow(/lookalike_ordered_pair_ck/);
  });
});
