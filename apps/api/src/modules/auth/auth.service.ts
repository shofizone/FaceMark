import { createHash, randomBytes } from 'node:crypto';

import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, Role } from '@prisma/client';
import * as argon2 from 'argon2';

import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';

export interface AccessTokenPayload {
  sub: string;
  role: Role;
  institutionId: string | null;
  deviceId: string | null;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async login(email: string, password: string, deviceId?: string): Promise<TokenPair> {
    const user = await this.prisma.user.findUnique({ where: { email } });

    // Verify against a dummy hash when the user does not exist, so the response time
    // does not reveal which emails are registered.
    const ok = user
      ? await argon2.verify(user.passwordHash, password).catch(() => false)
      : await this.burnTime(password);

    if (!user || !ok || user.status !== 'ACTIVE') {
      await this.audit.record({
        action: 'auth.login_failed',
        entity: 'user',
        entityId: user?.id ?? null,
        after: { email },
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    if (deviceId) {
      await this.assertDeviceBelongsTo(user.id, deviceId);
    }

    const tokens = await this.issue(user.id, user.role, user.institutionId, deviceId ?? null);
    await this.audit.record({
      action: 'auth.login',
      entity: 'user',
      entityId: user.id,
      actorId: user.id,
      deviceId: deviceId ?? null,
    });
    return tokens;
  }

  /**
   * Exchange a refresh token, rotating it.
   *
   * Rotation makes stolen tokens detectable: a token that has already been exchanged
   * should never be presented again, so if one is, either the client replayed it or an
   * attacker holds a copy. We cannot tell which, and guessing in the attacker's favour
   * is how session hijacking persists — so the entire token family is revoked and the
   * user re-authenticates.
   */
  async refresh(presentedToken: string): Promise<TokenPair> {
    const tokenHash = hashToken(presentedToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!existing) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (existing.rotatedTo !== null || existing.revokedAt !== null) {
      await this.revokeAllForUser(existing.userId, 'auth.refresh_reuse_detected');
      throw new UnauthorizedException('Refresh token reuse detected — all sessions revoked');
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    if (existing.user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Account is not active');
    }

    if (existing.deviceId) {
      await this.assertDeviceBelongsTo(existing.userId, existing.deviceId);
    }

    return this.prisma.$transaction(async (tx) => {
      const next = await this.issue(
        existing.userId,
        existing.user.role,
        existing.user.institutionId,
        existing.deviceId,
        tx,
      );
      await tx.refreshToken.update({
        where: { id: existing.id },
        data: { rotatedTo: next.refreshTokenId, revokedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'auth.refresh',
          entity: 'user',
          entityId: existing.userId,
          actorId: existing.userId,
          deviceId: existing.deviceId,
        },
        tx,
      );
      return { accessToken: next.accessToken, refreshToken: next.refreshToken };
    });
  }

  async logout(presentedToken: string): Promise<void> {
    const tokenHash = hashToken(presentedToken);
    const existing = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (!existing || existing.revokedAt) return;

    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'auth.logout',
          entity: 'user',
          entityId: existing.userId,
          actorId: existing.userId,
          deviceId: existing.deviceId,
        },
        tx,
      );
    });
  }

  /** Revoke every live refresh token for a user. Used on reuse detection and device loss. */
  async revokeAllForUser(userId: string, reason: 'auth.refresh_reuse_detected' | 'device.revoked') {
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        { action: reason, entity: 'user', entityId: userId, actorId: userId },
        tx,
      );
    });
  }

  private async issue(
    userId: string,
    role: Role,
    institutionId: string | null,
    deviceId: string | null,
    tx?: Prisma.TransactionClient,
  ): Promise<TokenPair & { refreshTokenId: string }> {
    const client = tx ?? this.prisma;

    const payload: AccessTokenPayload = { sub: userId, role, institutionId, deviceId };
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: this.config.get<string>('JWT_ACCESS_TTL') ?? '15m',
    });

    // Opaque random string, not a JWT: a refresh token needs to be revocable, and a
    // self-contained token is not revocable without a lookup anyway.
    const refreshToken = randomBytes(48).toString('base64url');
    const created = await client.refreshToken.create({
      data: {
        userId,
        deviceId,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + parseDuration(this.config.get('JWT_REFRESH_TTL') ?? '30d')),
      },
    });

    return { accessToken, refreshToken, refreshTokenId: created.id };
  }

  private async assertDeviceBelongsTo(userId: string, deviceId: string): Promise<void> {
    const device = await this.prisma.device.findUnique({ where: { id: deviceId } });
    if (!device || device.userId !== userId || device.status !== 'ACTIVE') {
      throw new UnauthorizedException('Device is not registered to this user or has been revoked');
    }
  }

  /** Constant-ish work factor for unknown emails, to keep login timing uninformative. */
  private async burnTime(password: string): Promise<false> {
    await argon2.hash(password).catch(() => undefined);
    return false;
  }
}

/**
 * Refresh tokens are stored hashed. SHA-256 rather than argon2 is deliberate: the token
 * is 48 bytes of CSPRNG output, so there is no low-entropy secret to protect against
 * brute force, and every refresh would otherwise pay an argon2 verification.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function parseDuration(input: string): number {
  const match = /^(\d+)([smhd])$/.exec(input.trim());
  if (!match?.[1] || !match[2]) {
    throw new Error(`Invalid duration: ${input}`);
  }
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2]];
  return Number(match[1]) * (unit ?? 0);
}
