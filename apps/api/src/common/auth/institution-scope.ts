import { ForbiddenException } from '@nestjs/common';

import type { AccessTokenPayload } from '../../modules/auth/auth.service';

/**
 * Institution scoping, applied at every data access point.
 *
 * Every query that reads institution-owned data must be filtered by the caller's
 * institution, not merely checked afterwards — a post-hoc check still lets an attacker
 * learn that a record exists by comparing 403 against 404. `scopeFilter` returns the
 * `where` fragment; use it rather than remembering to compare ids by hand.
 */
export function scopeFilter(user: AccessTokenPayload): { institutionId?: string } {
  if (user.role === 'SUPER_ADMIN') return {};
  if (!user.institutionId) {
    // The users_institution_scope_ck constraint makes this unreachable via the database.
    // If it happens, a token was minted outside the normal path.
    throw new ForbiddenException('User has no institution scope');
  }
  return { institutionId: user.institutionId };
}

export function assertSameInstitution(user: AccessTokenPayload, resourceInstitutionId: string) {
  if (user.role === 'SUPER_ADMIN') return;
  if (user.institutionId !== resourceInstitutionId) {
    throw new ForbiddenException('Resource belongs to another institution');
  }
}
