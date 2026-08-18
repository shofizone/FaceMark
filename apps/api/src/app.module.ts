import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';

import { JwtMiddleware } from './common/auth/jwt.middleware';
import { RolesGuard } from './common/auth/roles.guard';
import { AuditModule } from './common/audit/audit.module';
import { HealthController } from './common/health.controller';
import { PrismaModule } from './common/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { ConfigApiModule } from './modules/config/config-api.module';
import { ConsentModule } from './modules/consent/consent.module';
import { GalleryModule } from './modules/gallery/gallery.module';
import { SessionsModule } from './modules/sessions/sessions.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuditModule,
    ConsentModule,
    AuthModule,
    GalleryModule,
    SessionsModule,
    ConfigApiModule,
  ],
  controllers: [HealthController],
  providers: [
    // Global and deny-by-default: an unannotated route requires authentication rather
    // than silently becoming public.
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(JwtMiddleware).forRoutes('*');
  }
}
