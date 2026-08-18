import { PrismaClient } from '@prisma/client';

/** Owner-privileged client, for setup and teardown. */
export const owner = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });

/**
 * Client bound to the least-privileged application role.
 *
 * The distinction matters: tests that assert the application *cannot* do something must
 * connect as the application, not as the schema owner. Asserting it against the owner
 * would prove nothing and pass anyway.
 */
export const asApp = new PrismaClient({
  datasourceUrl:
    process.env.APP_DATABASE_URL ??
    'postgresql://facemark_app:facemark_app@localhost:5433/facemark?schema=public',
});

/**
 * Remove test data between specs.
 *
 * `audit_logs` is deliberately absent — it cannot be truncated, by design (ADR-0008),
 * and a test helper that could clear it would be a hole in the guarantee. Specs that
 * count audit rows must scope their count to their own actor or entity id.
 */
export async function resetData(): Promise<void> {
  await owner.$executeRawUnsafe(`
    TRUNCATE TABLE
      attendance_records, class_sessions, gallery_mutations, face_templates,
      section_enrollments, sections, courses, consents, students,
      refresh_tokens, devices, users, institutions, lookalike_flags
    RESTART IDENTITY CASCADE
  `);
}

export async function seedInstitution(name = 'Test Institute') {
  return owner.institution.create({ data: { name } });
}
