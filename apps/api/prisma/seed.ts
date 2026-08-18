/**
 * Development seed. Never run against anything but a local database.
 *
 * Contains no biometric data of any kind — templates come from the capture pipeline,
 * never from a fixture file.
 */
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });

const DEV_PASSWORD = 'devpassword123';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed a production database');
  }

  const institution = await prisma.institution.upsert({
    where: { id: '00000000-0000-4000-8000-000000000001' },
    update: {},
    create: { id: '00000000-0000-4000-8000-000000000001', name: 'Demo Institute' },
  });

  const passwordHash = await argon2.hash(DEV_PASSWORD);

  const superAdmin = await prisma.user.upsert({
    where: { email: 'super@facemark.test' },
    update: {},
    // A SUPER_ADMIN is global — institutionId must be null (users_institution_scope_ck).
    create: { role: 'SUPER_ADMIN', email: 'super@facemark.test', passwordHash },
  });

  const admin = await prisma.user.upsert({
    where: { email: 'admin@facemark.test' },
    update: {},
    create: {
      institutionId: institution.id,
      role: 'INSTITUTION_ADMIN',
      email: 'admin@facemark.test',
      passwordHash,
    },
  });

  const teacher = await prisma.user.upsert({
    where: { email: 'teacher@facemark.test' },
    update: {},
    create: {
      institutionId: institution.id,
      role: 'TEACHER',
      email: 'teacher@facemark.test',
      passwordHash,
    },
  });

  const device = await prisma.device.upsert({
    where: { id: '00000000-0000-4000-8000-000000000020' },
    update: {},
    create: {
      id: '00000000-0000-4000-8000-000000000020',
      userId: teacher.id,
      platform: 'web',
      model: 'demo-browser',
      modelVersion: 'w600k_mbf',
    },
  });

  const course = await prisma.course.upsert({
    where: { institutionId_code: { institutionId: institution.id, code: 'CSE-301' } },
    update: {},
    create: { institutionId: institution.id, code: 'CSE-301', title: 'Operating Systems' },
  });

  const section = await prisma.section.upsert({
    where: { id: '00000000-0000-4000-8000-000000000010' },
    update: {},
    create: {
      id: '00000000-0000-4000-8000-000000000010',
      courseId: course.id,
      teacherId: teacher.id,
      term: '2026-Autumn',
      schedule: { days: ['MON', 'WED'], start: '09:00', end: '10:30' },
    },
  });

  const names = [
    'Amina Rahman', 'Bilal Ahmed', 'Chandni Roy', 'Dipto Saha', 'Eshan Karim',
    'Farhana Islam', 'Gias Uddin', 'Hasina Begum', 'Imran Hossain', 'Jannat Ara',
  ];

  for (const [index, name] of names.entries()) {
    const externalId = `2026-${String(index + 1).padStart(4, '0')}`;
    const student = await prisma.student.upsert({
      where: { institutionId_externalId: { institutionId: institution.id, externalId } },
      update: {},
      create: { institutionId: institution.id, externalId, name },
    });

    await prisma.sectionEnrollment.upsert({
      where: { sectionId_studentId: { sectionId: section.id, studentId: student.id } },
      update: {},
      create: { sectionId: section.id, studentId: student.id },
    });
  }

  console.log('Seeded:');
  console.log(`  institution  ${institution.name}`);
  console.log(`  super admin  ${superAdmin.email}`);
  console.log(`  admin        ${admin.email}`);
  console.log(`  teacher      ${teacher.email}`);
  console.log(`  section      ${course.code} (${names.length} students, no templates)`);
  console.log(`  password     ${DEV_PASSWORD}`);
  console.log('');
  console.log('Put these in apps/admin/.env.local:');
  console.log(`  NEXT_PUBLIC_SECTION_ID=${section.id}`);
  console.log(`  NEXT_PUBLIC_DEVICE_ID=${device.id}`);
  console.log('');
  console.log('No consent records were seeded — that is deliberate. Enrollment will be');
  console.log('refused until you grant consent in the UI (CLAUDE.md rule 3).');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
