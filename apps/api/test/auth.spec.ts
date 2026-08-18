import { randomUUID } from 'node:crypto';

import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../src/common/audit/audit.service';
import { AuthService, hashToken, parseDuration } from '../src/modules/auth/auth.service';
import { owner, resetData } from './helpers';

const PASSWORD = 'correct-horse-battery';

function buildService(): AuthService {
  const prisma = owner as never;
  const config = new ConfigService({
    JWT_ACCESS_SECRET: 'test-access-secret',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL: '30d',
  });
  return new AuthService(prisma, new JwtService({}), config, new AuditService(prisma));
}

describe('AuthService', () => {
  let auth: AuthService;
  let email: string;
  let userId: string;
  let institutionId: string;

  beforeEach(async () => {
    await resetData();
    auth = buildService();

    const institution = await owner.institution.create({ data: { name: 'Auth Institute' } });
    institutionId = institution.id;
    email = `teacher-${randomUUID()}@example.test`;

    const user = await owner.user.create({
      data: {
        institutionId,
        role: 'TEACHER',
        email,
        passwordHash: await argon2.hash(PASSWORD),
      },
    });
    userId = user.id;
  });

  describe('login', () => {
    it('issues a token pair for valid credentials', async () => {
      const tokens = await auth.login(email, PASSWORD);
      expect(tokens.accessToken).toMatch(/^ey/);
      expect(tokens.refreshToken).toHaveLength(64);
    });

    it('rejects a wrong password', async () => {
      await expect(auth.login(email, 'wrong-password')).rejects.toThrow(/Invalid credentials/);
    });

    it('rejects an unknown email with the same message', async () => {
      // Same error, so the response does not disclose which emails are registered.
      await expect(auth.login('nobody@example.test', PASSWORD)).rejects.toThrow(
        /Invalid credentials/,
      );
    });

    it('rejects a suspended account', async () => {
      await owner.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
      await expect(auth.login(email, PASSWORD)).rejects.toThrow(/Invalid credentials/);
    });

    it('stores the refresh token hashed, never in the clear', async () => {
      const { refreshToken } = await auth.login(email, PASSWORD);
      const stored = await owner.refreshToken.findMany({ where: { userId } });

      expect(stored).toHaveLength(1);
      expect(stored[0]?.tokenHash).toBe(hashToken(refreshToken));
      expect(stored[0]?.tokenHash).not.toBe(refreshToken);
    });

    it('writes an audit entry', async () => {
      await auth.login(email, PASSWORD);
      const entries = await owner.auditLog.findMany({
        where: { actorId: userId, action: 'auth.login' },
      });
      expect(entries).toHaveLength(1);
    });

    it('audits a failed attempt too', async () => {
      await expect(auth.login(email, 'wrong-password')).rejects.toThrow();
      const entries = await owner.auditLog.findMany({
        where: { entityId: userId, action: 'auth.login_failed' },
      });
      expect(entries).toHaveLength(1);
    });
  });

  describe('device binding', () => {
    it('rejects a device registered to a different user', async () => {
      const other = await owner.user.create({
        data: {
          institutionId,
          role: 'TEACHER',
          email: `other-${randomUUID()}@example.test`,
          passwordHash: 'x',
        },
      });
      const theirDevice = await owner.device.create({
        data: { userId: other.id, platform: 'android' },
      });

      await expect(auth.login(email, PASSWORD, theirDevice.id)).rejects.toThrow(
        /not registered to this user/,
      );
    });

    it('rejects a revoked device', async () => {
      const device = await owner.device.create({
        data: { userId, platform: 'android', status: 'REVOKED' },
      });
      await expect(auth.login(email, PASSWORD, device.id)).rejects.toThrow(/revoked/);
    });

    it('accepts the user’s own active device', async () => {
      const device = await owner.device.create({ data: { userId, platform: 'android' } });
      const tokens = await auth.login(email, PASSWORD, device.id);
      expect(tokens.accessToken).toBeTruthy();
    });
  });

  describe('refresh rotation', () => {
    it('returns a new pair and invalidates the old token', async () => {
      const first = await auth.login(email, PASSWORD);
      const second = await auth.refresh(first.refreshToken);

      expect(second.refreshToken).not.toBe(first.refreshToken);

      const old = await owner.refreshToken.findUnique({
        where: { tokenHash: hashToken(first.refreshToken) },
      });
      expect(old?.rotatedTo).not.toBeNull();
      expect(old?.revokedAt).not.toBeNull();
    });

    it('detects reuse of an already-rotated token and revokes the whole family', async () => {
      // The core anti-hijacking property. A token presented twice means either the
      // client replayed it or an attacker holds a copy — and we cannot tell which, so
      // we assume the worse case.
      const first = await auth.login(email, PASSWORD);
      const second = await auth.refresh(first.refreshToken);

      await expect(auth.refresh(first.refreshToken)).rejects.toThrow(/reuse detected/);

      // The token the attacker did *not* have must also stop working.
      await expect(auth.refresh(second.refreshToken)).rejects.toThrow(/reuse detected/);

      const live = await owner.refreshToken.count({ where: { userId, revokedAt: null } });
      expect(live).toBe(0);
    });

    it('audits a reuse detection', async () => {
      const first = await auth.login(email, PASSWORD);
      await auth.refresh(first.refreshToken);
      await expect(auth.refresh(first.refreshToken)).rejects.toThrow();

      const entries = await owner.auditLog.findMany({
        where: { entityId: userId, action: 'auth.refresh_reuse_detected' },
      });
      expect(entries.length).toBeGreaterThanOrEqual(1);
    });

    it('rejects an expired token', async () => {
      const { refreshToken } = await auth.login(email, PASSWORD);
      await owner.refreshToken.update({
        where: { tokenHash: hashToken(refreshToken) },
        data: { expiresAt: new Date(Date.now() - 1_000) },
      });
      await expect(auth.refresh(refreshToken)).rejects.toThrow(/expired/);
    });

    it('rejects an unknown token', async () => {
      await expect(auth.refresh('not-a-real-token')).rejects.toThrow(/Invalid refresh token/);
    });

    it('rejects refresh for an account suspended since login', async () => {
      const { refreshToken } = await auth.login(email, PASSWORD);
      await owner.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
      await expect(auth.refresh(refreshToken)).rejects.toThrow(/not active/);
    });
  });

  describe('logout', () => {
    it('revokes the token', async () => {
      const { refreshToken } = await auth.login(email, PASSWORD);
      await auth.logout(refreshToken);

      await expect(auth.refresh(refreshToken)).rejects.toThrow(/reuse detected/);
    });

    it('is silent for an unknown token', async () => {
      await expect(auth.logout('not-a-real-token')).resolves.toBeUndefined();
    });
  });
});

describe('parseDuration', () => {
  it.each([
    ['30s', 30_000],
    ['15m', 900_000],
    ['2h', 7_200_000],
    ['30d', 2_592_000_000],
  ])('parses %s', (input, expected) => {
    expect(parseDuration(input)).toBe(expected);
  });

  it.each(['', '15', 'm', '15x', '-5m', '1.5h'])('rejects %s', (input) => {
    expect(() => parseDuration(input)).toThrow(/Invalid duration/);
  });
});
