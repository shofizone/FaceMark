import { Injectable, NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NextFunction, Request, Response } from 'express';

import type { AccessTokenPayload } from '../../modules/auth/auth.service';

/**
 * Attaches the verified access-token payload to the request, or nothing.
 *
 * Deliberately does not reject: rejection is the guard's job, so that `@Public()`
 * routes still work while an invalid token on a protected route fails at the guard
 * with a consistent shape.
 */
@Injectable()
export class JwtMiddleware implements NestMiddleware {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async use(req: Request & { user?: AccessTokenPayload }, _res: Response, next: NextFunction) {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      const token = header.slice('Bearer '.length);
      try {
        req.user = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
          secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        });
      } catch {
        // Leave req.user unset. Never log the token.
      }
    }
    next();
  }
}
