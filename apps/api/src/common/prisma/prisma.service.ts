import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Prisma client bound to the application's least-privileged role.
 *
 * In production `APP_DATABASE_URL` points at `facemark_app`, which holds no UPDATE or
 * DELETE on `audit_logs` (ADR-0008). Migrations run separately as the schema owner.
 * If the two ever collapse into one connection string, the append-only guarantee
 * quietly drops to "the application promises not to" — so the distinction is enforced
 * here rather than left to deployment config.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      datasourceUrl: process.env.APP_DATABASE_URL ?? process.env.DATABASE_URL,
      log: [{ emit: 'event', level: 'warn' }, { emit: 'event', level: 'error' }],
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    if (!process.env.APP_DATABASE_URL && process.env.NODE_ENV === 'production') {
      // Loud, because the failure is invisible: everything works, and the audit log
      // is writable by the application.
      this.logger.error(
        'APP_DATABASE_URL is unset in production — the API is connected as the schema ' +
          'owner, which can bypass the audit-log grants. See ADR-0008.',
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
