import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import * as moderation from '../services/moderation.service';

const router = Router();

const reportSchema = z.object({
  targetType: z.enum(['stub', 'user']),
  targetId: z.string().min(1),
  reason: z.enum(moderation.REPORT_REASONS),
  details: z.string().max(1000).optional(),
});

router.post('/reports', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  const data = reportSchema.parse(req.body);
  res.status(201).json(await moderation.reportContent(req.userId!, data));
}));

router.get('/blocks', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  res.json(await moderation.listBlocked(req.userId!));
}));

router.post('/blocks', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  const { handle } = z.object({ handle: z.string().min(1) }).parse(req.body);
  res.status(201).json(await moderation.blockUser(req.userId!, handle));
}));

router.delete('/blocks/:handle', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  res.json(await moderation.unblockUser(req.userId!, req.params.handle));
}));

// Admin review queue (admins listed in ADMIN_USER_IDS).
function requireAdmin(req: AuthRequest, res: any, next: any) {
  if (!moderation.isAdmin(req.userId)) return res.status(403).json({ error: 'Admins only' });
  next();
}

router.get('/reports', authenticate, requireAdmin, asyncHandler(async (req: AuthRequest, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'open';
  res.json(await moderation.listReports(status));
}));

router.post('/reports/:id/resolve', authenticate, requireAdmin, asyncHandler(async (req: AuthRequest, res) => {
  const { action } = z.object({ action: z.enum(['dismiss', 'remove']) }).parse(req.body);
  res.json(await moderation.resolveReport(req.params.id, action));
}));

export default router;
