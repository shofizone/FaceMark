import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceStatus,
  CaptureMode,
  DecisionSource,
  Prisma,
} from '@prisma/client';

import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';

export interface OpenSessionInput {
  sectionId: string;
  teacherId: string;
  deviceId: string;
  captureMode: CaptureMode;
  scheduledSlot?: Date;
  /** The device clock is not evidence, so we record its provenance. */
  clock: { deviceMonotonicMs: number; serverOffsetMs: number; offsetAgeMs: number };
}

export interface ResolvedFace {
  studentId: string;
  status: AttendanceStatus;
  decisionSource: DecisionSource;
  confidence?: number | null;
  /** Client-generated UUIDv7. Makes the submission idempotent (ADR-0004). */
  recordId: string;
}

/** How stale a server-time offset may be before the session is flagged for review. */
const OFFSET_STALE_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Open a session, snapshotting the roster.
   *
   * The snapshot is what absences are resolved against at close (ADR-0009). Without it,
   * a student who drops between open and close silently vanishes from the record rather
   * than being marked against the roster the teacher actually saw.
   */
  async open(input: OpenSessionInput) {
    const section = await this.prisma.section.findUnique({
      where: { id: input.sectionId },
      include: { enrollments: { where: { droppedAt: null }, select: { studentId: true } } },
    });
    if (!section) throw new NotFoundException('Section not found');

    const roster = section.enrollments.map((e) => e.studentId);
    const clockSuspect = input.clock.offsetAgeMs > OFFSET_STALE_MS;

    return this.prisma.$transaction(async (tx) => {
      const session = await tx.classSession.create({
        data: {
          sectionId: input.sectionId,
          teacherId: input.teacherId,
          deviceId: input.deviceId,
          captureMode: input.captureMode,
          scheduledSlot: input.scheduledSlot ?? new Date(),
          openedAt: new Date(),
          deviceMonotonicMs: BigInt(Math.trunc(input.clock.deviceMonotonicMs)),
          serverOffsetMs: BigInt(Math.trunc(input.clock.serverOffsetMs)),
          offsetAgeMs: BigInt(Math.trunc(input.clock.offsetAgeMs)),
          rosterSnapshot: roster,
        },
      });

      await this.audit.record(
        {
          action: 'session.opened',
          entity: 'class_session',
          entityId: session.id,
          actorId: input.teacherId,
          deviceId: input.deviceId,
          after: { sectionId: input.sectionId, rosterSize: roster.length, clockSuspect },
        },
        tx,
      );

      return { id: session.id, rosterSnapshot: roster, clockSuspect };
    });
  }

  /**
   * Close a session, materialising one record per enrolled student.
   *
   * ADR-0009. The pipeline produces matched / uncertain / unknown — it never produces
   * an absence. Absences are written here, explicitly, against the roster snapshot,
   * and only because a human pressed confirm.
   *
   * A session with no records is therefore a *failed* session, not a class where
   * everyone was absent. Those two things being distinguishable is the entire point.
   */
  async confirm(sessionId: string, resolved: ResolvedFace[], actorId: string) {
    const session = await this.prisma.classSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('Session not found');
    if (session.closedAt) throw new ConflictException('Session is already closed');

    const roster = parseRoster(session.rosterSnapshot);
    const resolvedIds = new Set(resolved.map((r) => r.studentId));

    const strangers = [...resolvedIds].filter((id) => !roster.includes(id));
    if (strangers.length > 0) {
      throw new BadRequestException(
        `resolved students are not on this session's roster snapshot: ${strangers.join(', ')}`,
      );
    }

    for (const record of resolved) {
      const auto = record.decisionSource === DecisionSource.AUTO_MATCH;
      if (auto && (record.confidence === null || record.confidence === undefined)) {
        // Mirrors attendance_confidence_ck. Rejected here too so the caller gets a
        // useful message instead of a raw constraint violation.
        throw new BadRequestException('AUTO_MATCH records must carry a confidence');
      }
      if (!auto && record.confidence !== null && record.confidence !== undefined) {
        throw new BadRequestException('Only AUTO_MATCH records may carry a confidence');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const now = new Date();

      for (const record of resolved) {
        await tx.attendanceRecord.upsert({
          where: { id: record.recordId },
          create: {
            id: record.recordId,
            sessionId,
            studentId: record.studentId,
            status: record.status,
            decisionSource: record.decisionSource,
            confidence: record.confidence ?? null,
            createdAt: now,
          },
          update: {}, // idempotent retry — ADR-0004
        });
      }

      // Everyone on the snapshot the teacher did not resolve is explicitly absent,
      // attributed to the teacher who confirmed.
      const absentees = roster.filter((id) => !resolvedIds.has(id));
      for (const studentId of absentees) {
        await tx.attendanceRecord.upsert({
          where: { sessionId_studentId: { sessionId, studentId } },
          create: {
            id: crypto.randomUUID(),
            sessionId,
            studentId,
            status: AttendanceStatus.ABSENT,
            decisionSource: DecisionSource.TEACHER_CONFIRMED_ABSENT,
            confidence: null,
            createdAt: now,
          },
          update: {},
        });
      }

      await tx.classSession.update({
        where: { id: sessionId },
        data: { closedAt: now, serverAckAt: now },
      });

      await this.audit.record(
        {
          action: 'session.closed',
          entity: 'class_session',
          entityId: sessionId,
          actorId,
          after: {
            present: resolved.length,
            absent: absentees.length,
            rosterSize: roster.length,
          },
        },
        tx,
      );

      return { sessionId, present: resolved.length, absent: absentees.length };
    });
  }

  async get(sessionId: string) {
    const session = await this.prisma.classSession.findUnique({
      where: { id: sessionId },
      include: {
        records: { include: { student: { select: { id: true, name: true } } } },
      },
    });
    if (!session) throw new NotFoundException('Session not found');
    return session;
  }
}

function parseRoster(snapshot: Prisma.JsonValue): string[] {
  if (!Array.isArray(snapshot)) return [];
  return snapshot.filter((v): v is string => typeof v === 'string');
}
