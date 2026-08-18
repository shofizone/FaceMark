import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';

import type { AccessTokenPayload } from '../../modules/auth/auth.service';

export const ROLES_KEY = 'facemark:roles';
export const PUBLIC_KEY = 'facemark:public';

/** Mark a route as requiring one of the listed roles. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/** Opt a route out of authentication entirely. Use sparingly and deliberately. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

export interface AuthenticatedRequest {
  user?: AccessTokenPayload;
  params: Record<string, string>;
}

/**
 * Role check, applied globally.
 *
 * Deny-by-default: a route with no `@Roles()` and no `@Public()` still requires an
 * authenticated user. An endpoint that someone forgot to annotate fails closed rather
 * than becoming an unauthenticated hole.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException();
    }

    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required && required.length > 0 && !required.includes(user.role)) {
      throw new ForbiddenException('Insufficient role');
    }

    return true;
  }
}
