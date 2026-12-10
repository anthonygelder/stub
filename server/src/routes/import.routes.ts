import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import * as importService from '../services/import.service';
import { scanPhotoPoints, venueAreas } from '../services/photo-scan.service';
import { photoScanLimiter } from '../middleware/rateLimiter';

const router = Router();

const importItemSchema = z.object({
  type: z.enum(['concert', 'flight', 'sports', 'comedy', 'theater', 'custom']),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  venueName: z.string().optional(),
  venueCity: z.string().optional(),
  venueCountry: z.string().optional(),
  eventDate: z.string().datetime(),
  eventTime: z.string().optional(),
  personalData: z.record(z.any()).optional(),
  externalSource: z.string().optional(),
  externalId: z.string().optional(),
  metadata: z.record(z.any()).optional(),
});

const batchSchema = z.object({
  source: z.enum(['wallet_apple', 'wallet_google', 'email', 'manual', 'photos']),
  items: z.array(importItemSchema).min(1).max(100),
});

router.post('/batch', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  const { source, items } = batchSchema.parse(req.body);
  res.status(201).json(await importService.importEvents(req.userId!, source, items));
}));

// Photo scan: the client extracts GPS + local time from photo EXIF on-device and
// sends only those points. Returns detected games for the user to confirm.
const photoScanSchema = z.object({
  points: z.array(z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    localTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  })).min(1).max(5000),
});

// Venue areas for on-device filtering. Public data, cacheable.
router.get('/photos/venues', authenticate, (_req, res) => {
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.json({ venues: venueAreas() });
});

router.post('/photos/scan', authenticate, photoScanLimiter, asyncHandler(async (req: AuthRequest, res) => {
  const { points } = photoScanSchema.parse(req.body);
  res.json(await scanPhotoPoints(points));
}));

router.get('/drafts', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  res.json(await importService.getDraftStubs(req.userId!));
}));

router.post('/:stubId/publish', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  res.json(await importService.publishStub(req.userId!, req.params.stubId));
}));

router.delete('/:stubId/reject', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  res.json(await importService.rejectStub(req.userId!, req.params.stubId));
}));

router.get('/stats', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  res.json(await importService.getImportStats(req.userId!));
}));

export default router;
