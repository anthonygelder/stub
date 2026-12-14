import { Router } from 'express';
import { authenticate, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { uploadLimiter } from '../middleware/rateLimiter';
import { prisma } from '../lib/prisma';
import { storage } from '../lib/storage';
import { decodeImage } from '../lib/image';

const router = Router();

router.post('/proof/:stubId', authenticate, uploadLimiter, asyncHandler(async (req: AuthRequest, res) => {
  const stubId = req.params.stubId;
  const stub = await prisma.stub.findFirst({ where: { id: stubId, userId: req.userId } });
  if (!stub) return res.status(404).json({ error: 'Stub not found' });

  const decoded = decodeImage(req.body?.image);
  const proofUrl = await storage.put(
    `uploads/proof-${stubId}-${Date.now()}.${decoded.ext}`,
    decoded.buffer,
    decoded.contentType,
  );

  await prisma.stub.update({
    where: { id: stubId },
    data: { proofUrl, verificationStatus: 'proof_uploaded' },
  });

  res.status(201).json({ proofUrl, verificationStatus: 'proof_uploaded' });
}));

router.post('/photo/:stubId', authenticate, uploadLimiter, asyncHandler(async (req: AuthRequest, res) => {
  const stubId = req.params.stubId;
  const stub = await prisma.stub.findFirst({ where: { id: stubId, userId: req.userId } });
  if (!stub) return res.status(404).json({ error: 'Stub not found' });

  const decoded = decodeImage(req.body?.image);
  const photoUrl = await storage.put(
    `uploads/photo-${stubId}-${Date.now()}.${decoded.ext}`,
    decoded.buffer,
    decoded.contentType,
  );

  await prisma.stub.update({ where: { id: stubId }, data: { photoUrl } });
  res.status(201).json({ photoUrl });
}));

// Public: says whether a stub has proof, never where the proof photo is.
router.get('/verify/:stubId', asyncHandler(async (req, res) => {
  const stub = await prisma.stub.findUnique({
    where: { id: req.params.stubId },
    select: { verificationStatus: true },
  });
  if (!stub) return res.status(404).json({ error: 'Stub not found' });
  res.json(stub);
}));

export default router;
