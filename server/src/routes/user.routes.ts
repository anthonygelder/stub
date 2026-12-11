import { Router } from 'express';
import { authenticate, optionalAuth, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { getPublicStubsByHandle } from '../services/stub.service';
import { getPublicCollections } from '../services/collection.service';
import { deleteAccount } from '../services/account.service';
import { isHiddenBetween } from '../services/moderation.service';
import { prisma } from '../lib/prisma';
import { fillMissingScores } from '../services/score.service';
import { getProfileStats } from '../services/stats.service';

const router = Router();

// Permanently delete the signed-in user's account and data (App Review 5.1.1(v)).
// The client asks the user to type DELETE first; the server requires it too.
router.delete('/me', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  if (req.body?.confirm !== 'DELETE') {
    return res.status(400).json({ error: 'Confirmation required', code: 'CONFIRMATION_REQUIRED' });
  }
  res.json(await deleteAccount(req.userId!));
}));

// Profiles hidden by a block in either direction look like they don't exist.
async function assertVisible(viewerId: string | undefined, handle: string) {
  const owner = await prisma.user.findUnique({ where: { handle }, select: { id: true } });
  if (!owner || (await isHiddenBetween(viewerId, owner.id))) throw new Error('USER_NOT_FOUND');
}

router.get('/:handle/stubs', optionalAuth, asyncHandler(async (req: AuthRequest, res) => {
  await assertVisible(req.userId, req.params.handle);
  const stubs = await getPublicStubsByHandle(req.params.handle);
  await fillMissingScores(stubs);
  res.json(stubs.map((s: any) => ({
    id: s.id,
    userId: s.userId,
    personalData: s.personalData,
    visibility: s.visibility,
    generatedImageUrl: s.generatedImageUrl,
    photoUrl: s.photoUrl,
    createdAt: s.createdAt,
    event: s.event,
  })));
}));

// Venues, visit counts and other numbers for the profile's Stats tab.
router.get('/:handle/stats', optionalAuth, asyncHandler(async (req: AuthRequest, res) => {
  await assertVisible(req.userId, req.params.handle);
  res.json(await getProfileStats(req.params.handle, req.userId));
}));

router.get('/:handle/collections', optionalAuth, asyncHandler(async (req: AuthRequest, res) => {
  await assertVisible(req.userId, req.params.handle);
  res.json(await getPublicCollections(req.params.handle));
}));

export default router;
