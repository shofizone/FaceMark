import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { AttendanceStatus, CaptureMode, DecisionSource, Role } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

import type { AuthenticatedRequest } from '../../common/auth/roles.guard';
import { Roles } from '../../common/auth/roles.guard';
import { SessionsService } from './sessions.service';

class ClockDto {
  @IsInt()
  @Min(0)
  deviceMonotonicMs!: number;

  @IsInt()
  serverOffsetMs!: number;

  @IsInt()
  @Min(0)
  offsetAgeMs!: number;
}

class OpenSessionDto {
  @IsUUID()
  sectionId!: string;

  @IsUUID()
  deviceId!: string;

  @IsEnum(CaptureMode)
  captureMode!: CaptureMode;

  @ValidateNested()
  @Type(() => ClockDto)
  clock!: ClockDto;
}

class ResolvedFaceDto {
  @IsUUID()
  recordId!: string;

  @IsUUID()
  studentId!: string;

  @IsEnum(AttendanceStatus)
  status!: AttendanceStatus;

  @IsEnum(DecisionSource)
  decisionSource!: DecisionSource;

  @IsOptional()
  @IsNumber()
  @Min(-1)
  @Max(1)
  confidence?: number | null;
}

class ConfirmDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ResolvedFaceDto)
  resolved!: ResolvedFaceDto[];
}

@Controller({ path: 'sessions', version: '1' })
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Roles(Role.TEACHER, Role.INSTITUTION_ADMIN, Role.SUPER_ADMIN)
  @Post()
  open(@Body() dto: OpenSessionDto, @Req() req: AuthenticatedRequest) {
    return this.sessions.open({
      sectionId: dto.sectionId,
      teacherId: req.user?.sub ?? 'unknown',
      deviceId: dto.deviceId,
      captureMode: dto.captureMode,
      clock: dto.clock,
    });
  }

  /**
   * The only endpoint that creates attendance records.
   *
   * CLAUDE.md rule 4: the system proposes, the teacher disposes. There is deliberately
   * no route that writes an attendance record from a match result alone.
   */
  @Roles(Role.TEACHER, Role.INSTITUTION_ADMIN, Role.SUPER_ADMIN)
  @Post(':sessionId/confirm')
  confirm(
    @Param('sessionId') sessionId: string,
    @Body() dto: ConfirmDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.confirm(sessionId, dto.resolved, req.user?.sub ?? 'unknown');
  }

  @Roles(Role.TEACHER, Role.INSTITUTION_ADMIN, Role.SUPER_ADMIN)
  @Get(':sessionId')
  get(@Param('sessionId') sessionId: string) {
    return this.sessions.get(sessionId);
  }
}
