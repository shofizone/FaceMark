import { config } from 'dotenv';

// Tests run against the local docker-compose Postgres. They are integration tests by
// design: the guarantees under test — grants, CHECK constraints, triggers — live in the
// database, and a mocked Prisma client would assert nothing about any of them.
config({ path: '.env', quiet: true });

process.env.JWT_ACCESS_SECRET ??= 'test-access-secret';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret';
process.env.JWT_ACCESS_TTL ??= '15m';
process.env.JWT_REFRESH_TTL ??= '30d';
