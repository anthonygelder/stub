import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';

export const REPORT_REASONS = ['spam', 'harassment', 'hate', 'sexual', 'violence', 'impersonation', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export class ModerationError extends Error {
  constructor(message: string, public statusCode: number, public code: string) {
    super(message);
  }
}

/** Admins are configured by user id: ADMIN_USER_IDS=uuid1,uuid2 */
export function isAdmin(userId: string | undefined): boolean {
  if (!userId) return false;
  const ids = (process.env.ADMIN_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return ids.includes(userId);
}

export async function reportContent(
  reporterId: string,
  input: { targetType: 'stub' | 'user'; targetId: string; reason: ReportReason; details?: string },
) {
  let targetId = input.targetId;
  if (input.targetType === 'stub') {
    const stub = await prisma.stub.findUnique({ where: { id: input.targetId }, select: { userId: true } });
    if (!stub) throw new Error('STUB_NOT_FOUND');
    if (stub.userId === reporterId) throw new ModerationError('You cannot report your own stub', 400, 'CANNOT_REPORT_SELF');
  } else {
    // Users can be reported by id or by handle (profiles only know the handle).
    const user = await prisma.user.findFirst({
      where: { OR: [{ id: input.targetId }, { handle: input.targetId }] },
      select: { id: true },
    });
    if (!user) throw new Error('USER_NOT_FOUND');
    targetId = user.id;
    if (user.id === reporterId) throw new ModerationError('You cannot report yourself', 400, 'CANNOT_REPORT_SELF');
  }

  const report = await prisma.report.create({
    data: {
      reporterId,
      targetType: input.targetType,
      targetId,
      reason: input.reason,
      details: input.details?.slice(0, 1000),
    },
  });

  // Surface in logs so new reports are noticed quickly (App Review expects timely responses).
  logger.warn('moderation: new report', { reportId: report.id, targetType: report.targetType, reason: report.reason });
  return { id: report.id, status: report.status };
}

export async function blockUser(blockerId: string, handle: string) {
  const target = await prisma.user.findUnique({ where: { handle }, select: { id: true } });
  if (!target) throw new Error('USER_NOT_FOUND');
  if (target.id === blockerId) throw new ModerationError('You cannot block yourself', 400, 'CANNOT_BLOCK_SELF');

  await prisma.$transaction([
    prisma.block.upsert({
      where: { blockerId_blockedId: { blockerId, blockedId: target.id } },
      create: { blockerId, blockedId: target.id },
      update: {},
    }),
    // Blocking also removes any follow relationship in both directions.
    prisma.follow.deleteMany({
      where: {
        OR: [
          { followerId: blockerId, followingId: target.id },
          { followerId: target.id, followingId: blockerId },
        ],
      },
    }),
  ]);
  return { blocked: true };
}

export async function unblockUser(blockerId: string, handle: string) {
  const target = await prisma.user.findUnique({ where: { handle }, select: { id: true } });
  if (!target) throw new Error('USER_NOT_FOUND');
  await prisma.block.deleteMany({ where: { blockerId, blockedId: target.id } });
  return { blocked: false };
}

export async function listBlocked(blockerId: string) {
  const blocks = await prisma.block.findMany({
    where: { blockerId },
    include: { blocked: { select: { handle: true, displayName: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return blocks.map((b) => ({ handle: b.blocked.handle, displayName: b.blocked.displayName, blockedAt: b.createdAt }));
}

/** User ids hidden from `userId`: people they blocked and people who blocked them. */
export async function getHiddenUserIds(userId: string | undefined): Promise<string[]> {
  if (!userId) return [];
  const rows = await prisma.block.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  return [...new Set(rows.map((r) => (r.blockerId === userId ? r.blockedId : r.blockerId)))];
}

export async function isHiddenBetween(viewerId: string | undefined, otherUserId: string): Promise<boolean> {
  if (!viewerId || viewerId === otherUserId) return false;
  const count = await prisma.block.count({
    where: {
      OR: [
        { blockerId: viewerId, blockedId: otherUserId },
        { blockerId: otherUserId, blockedId: viewerId },
      ],
    },
  });
  return count > 0;
}

export async function listReports(status = 'open') {
  return prisma.report.findMany({ where: { status }, orderBy: { createdAt: 'asc' }, take: 100 });
}

/** Admin action: dismiss a report, or remove the reported stub. */
export async function resolveReport(reportId: string, action: 'dismiss' | 'remove') {
  const report = await prisma.report.findUnique({ where: { id: reportId } });
  if (!report) throw new ModerationError('Report not found', 404, 'REPORT_NOT_FOUND');

  if (action === 'remove' && report.targetType === 'stub') {
    const stub = await prisma.stub.findUnique({ where: { id: report.targetId }, select: { id: true, eventId: true, isDraft: true } });
    if (stub) {
      await prisma.$transaction([
        prisma.reaction.deleteMany({ where: { stubId: stub.id } }),
        prisma.stub.delete({ where: { id: stub.id } }),
        ...(stub.isDraft ? [] : [prisma.event.update({ where: { id: stub.eventId }, data: { stubCount: { decrement: 1 } } })]),
      ]);
    }
  }

  return prisma.report.update({
    where: { id: reportId },
    data: { status: action === 'remove' ? 'removed' : 'dismissed', resolvedAt: new Date() },
  });
}
