import { Body, Controller, Delete, Get, Param, Post, Query, Req } from '@nestjs/common';
import { Role, TemplateSource } from '@prisma/client';
import {
  IsBase64,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

import type { AuthenticatedRequest } from '../../common/auth/roles.guard';
import { Roles } from '../../common/auth/roles.guard';
import { ConsentService } from '../consent/consent.service';
import { GalleryService } from './gallery.service';

class CreateTemplateDto {
  @IsBase64()
  vector!: string;

  @IsString()
  modelVersion!: string;

  @IsInt()
  @Min(1)
  @Max(4096)
  dim!: number;

  @IsIn(['float32', 'float16', 'int8'])
  dtype!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  qualityScore?: number;
}

@Controller({ path: '', version: '1' })
export class GalleryController {
  constructor(
    private readonly gallery: GalleryService,
    private readonly consent: ConsentService,
  ) {}

  /**
   * Record biometric consent.
   *
   * Deliberately a separate, explicit action rather than something the seed does or
   * enrollment implies. CLAUDE.md rule 3 is only real if there is a moment where the
   * answer is "no" — try to enroll before calling this and the template is refused.
   */
  @Roles(Role.INSTITUTION_ADMIN, Role.SUPER_ADMIN)
  @Post('students/:studentId/consent')
  grantConsent(@Param('studentId') studentId: string, @Req() req: AuthenticatedRequest) {
    return this.consent.grant(
      studentId,
      { type: 'BIOMETRIC', grantedBy: 'demo-operator', version: 'demo-1.0' },
      req.user?.sub ?? 'unknown',
    );
  }

  @Roles(Role.INSTITUTION_ADMIN, Role.SUPER_ADMIN)
  @Post('students/:studentId/templates')
  createTemplate(
    @Param('studentId') studentId: string,
    @Body() dto: CreateTemplateDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.gallery.createTemplate(
      {
        studentId,
        vector: Buffer.from(dto.vector, 'base64'),
        modelVersion: dto.modelVersion,
        dim: dto.dim,
        dtype: dto.dtype,
        qualityScore: dto.qualityScore,
        source: TemplateSource.ENROLLMENT,
      },
      req.user?.sub ?? 'unknown',
    );
  }

  /** Consent revocation. Deletes biometrics; the student keeps their attendance history. */
  @Roles(Role.INSTITUTION_ADMIN, Role.SUPER_ADMIN)
  @Delete('students/:studentId/biometrics')
  revoke(@Param('studentId') studentId: string, @Req() req: AuthenticatedRequest) {
    return this.gallery.revokeStudentBiometrics(studentId, req.user?.sub ?? 'unknown');
  }

  /**
   * The section gallery for one model version.
   *
   * `modelVersion` is required, not defaulted. A default here would be a silent
   * cross-version match the first time the model is upgraded (ADR-0005).
   */
  @Roles(Role.TEACHER, Role.INSTITUTION_ADMIN, Role.SUPER_ADMIN)
  @Get('sections/:sectionId/gallery')
  getGallery(@Param('sectionId') sectionId: string, @Query('modelVersion') modelVersion: string) {
    return this.gallery.getGallery(sectionId, modelVersion);
  }
}
