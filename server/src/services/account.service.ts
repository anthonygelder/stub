import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { storage } from '../lib/storage';
import { logger } from '../lib/logger';

/**
 * Permanently deletes a user's account and everything they created
 * (App Review Guideline 5.1.1(v): account deletion must be offered in the app).
 *
 * Shared events stay in the catalog; their stub counts are decremented.
 * Reports the user filed are kept (reporter set to null) so moderation history survives.
 */
export async function deleteAccount(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AccountError('User not found', 404, 'USER_NOT_FOUND');

  const stubs = await prisma.stub.findMany({
    where: { userId },
    select: { id: true, eventId: true, isDraft: true, photoUrl: true, proofUrl: true, generatedImageUrl: true },
  });
  const stubIds = stubs.map((s) => s.id);

  // Published stubs counted toward their event's stubCount; drafts did not.
  const countByEvent = new Map<string, number>();
  for (const s of stubs) {
    if (s.isDraft) continue;
    countByEvent.set(s.eventId, (countByEvent.get(s.eventId) || 0) + 1);
  }

  const corroborations = await prisma.corroboration.findMany({
    where: { userIds: { has: userId } },
    select: { id: true, userIds: true },
  });

  await prisma.$transaction([
    // Reactions by this user, and reactions others left on this user's stubs.
    prisma.reaction.deleteMany({ where: { OR: [{ userId }, { stubId: { in: stubIds } }] } }),
    // CollectionStub rows cascade when collections or stubs are deleted.
    prisma.collection.deleteMany({ where: { userId } }),
    prisma.follow.deleteMany({ where: { OR: [{ followerId: userId }, { followingId: userId }] } }),
    prisma.stub.deleteMany({ where: { userId } }),
    ...[...countByEvent.entries()].map(([eventId, n]) =>
      prisma.event.update({ where: { id: eventId }, data: { stubCount: { decrement: n } } }),
    ),
    ...corroborations.map((c) =>
      prisma.corroboration.update({
        where: { id: c.id },
        data: { userIds: c.userIds.filter((id) => id !== userId) },
      }),
    ),
    // Blocks cascade; reports filed by the user are kept with reporter set to null.
    prisma.user.delete({ where: { id: userId } }),
  ]);

  // Best-effort cleanup outside the transaction: media files and the cached feed.
  const urls = [
    user.avatar,
    ...stubs.flatMap((s) => [s.photoUrl, s.proofUrl, s.generatedImageUrl]),
  ].filter((u): u is string => !!u);
  for (const s of stubs) urls.push(storage.publicUrl(`images/${s.id}.png`));

  const keys = [...new Set(urls.map((u) => storage.keyFromUrl(u)).filter((k): k is string => !!k))];
  await Promise.all(
    keys.map((key) =>
      storage.delete(key).catch((err) => logger.warn('account delete: media cleanup failed', { key, message: (err as Error).message })),
    ),
  );
  await redis.del(`feed:${userId}`).catch(() => {});

  return { deleted: true };
}

export class AccountError extends Error {
  constructor(message: string, public statusCode: number, public code: string) {
    super(message);
  }
}
