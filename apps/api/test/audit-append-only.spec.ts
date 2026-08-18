import { beforeAll, describe, expect, it } from 'vitest';

import { asApp, owner } from './helpers';

/**
 * ADR-0008 claims the audit log is append-only "at the database-permission level, not
 * just by convention". Untested permissions are assumed permissions, so this file
 * checks every layer of that claim independently.
 */
describe('audit_logs is append-only', () => {
  let seededId: bigint;

  beforeAll(async () => {
    const row = await owner.auditLog.create({
      data: { action: 'test.seed', entity: 'probe' },
    });
    seededId = row.id;
  });

  it('lets the application role INSERT', async () => {
    const row = await asApp.auditLog.create({
      data: { action: 'test.insert', entity: 'probe' },
    });
    expect(row.id).toBeGreaterThan(0n);
  });

  it('lets the application role SELECT', async () => {
    const rows = await asApp.auditLog.findMany({ where: { entity: 'probe' } });
    expect(rows.length).toBeGreaterThan(0);
  });

  it('denies UPDATE to the application role', async () => {
    await expect(
      asApp.auditLog.update({ where: { id: seededId }, data: { action: 'tampered' } }),
    ).rejects.toThrow(/permission denied/i);
  });

  it('denies DELETE to the application role', async () => {
    await expect(asApp.auditLog.delete({ where: { id: seededId } })).rejects.toThrow(
      /permission denied/i,
    );
  });

  it('denies updateMany to the application role', async () => {
    await expect(
      asApp.auditLog.updateMany({ where: { entity: 'probe' }, data: { action: 'tampered' } }),
    ).rejects.toThrow(/permission denied/i);
  });

  // The grants are the primary control. These next two prove the trigger holds even
  // for a caller that has the privileges — which is what protects the log against a
  // future migration that carelessly re-grants UPDATE.
  it('denies UPDATE even to the schema owner, via trigger', async () => {
    await expect(
      owner.auditLog.update({ where: { id: seededId }, data: { action: 'tampered' } }),
    ).rejects.toThrow(/append-only/i);
  });

  it('denies DELETE even to the schema owner, via trigger', async () => {
    await expect(owner.auditLog.delete({ where: { id: seededId } })).rejects.toThrow(
      /append-only/i,
    );
  });

  it('denies TRUNCATE, which bypasses row-level triggers', async () => {
    await expect(owner.$executeRawUnsafe('TRUNCATE TABLE audit_logs')).rejects.toThrow(
      /append-only/i,
    );
  });

  it('keeps the seeded row unchanged after every attempt', async () => {
    const row = await owner.auditLog.findUnique({ where: { id: seededId } });
    expect(row?.action).toBe('test.seed');
  });
});

describe('gallery_mutations cannot be deleted by the application', () => {
  // Deleting a tombstone means an offline device never learns a template
  // was revoked, so consent revocation silently fails to propagate.
  it('denies DELETE to the application role', async () => {
    const institution = await owner.institution.create({ data: { name: 'G3 Institute' } });
    const course = await owner.course.create({
      data: { institutionId: institution.id, code: 'G3-101', title: 'Tombstones' },
    });
    const section = await owner.section.create({
      data: { courseId: course.id, term: '2026-A' },
    });
    const student = await owner.student.create({
      data: { institutionId: institution.id, externalId: 'g3-1', name: 'Probe' },
    });

    const mutation = await owner.galleryMutation.create({
      data: {
        sectionId: section.id,
        galleryVersion: 1n,
        op: 'DELETE',
        studentId: student.id,
        modelVersion: 'test-v1',
      },
    });

    await expect(asApp.galleryMutation.delete({ where: { id: mutation.id } })).rejects.toThrow(
      /permission denied/i,
    );
  });
});
