import { Router } from 'express';
import { z } from 'zod';
import * as authService from '../services/auth.service';
import { authenticate, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { authLimiter, strictAuthLimiter } from '../middleware/rateLimiter';
import passport from '../middleware/passport';
import { config as appConfig } from '../config';
import { anyObjectionable } from '../lib/contentFilter';

const router = Router();

const registerSchema = z.object({
  email: z.string().email(),
  handle: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/),
  displayName: z.string().min(1).max(100),
  password: z.string().min(8),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/register', authLimiter, asyncHandler(async (req, res) => {
  const data = registerSchema.parse(req.body);
  if (anyObjectionable([data.handle, data.displayName])) {
    return res.status(422).json({ error: 'That name isn\'t allowed on Stub.', code: 'CONTENT_REJECTED' });
  }
  res.status(201).json(await authService.register(data));
}));

router.post('/login', strictAuthLimiter, asyncHandler(async (req, res) => {
  const data = loginSchema.parse(req.body);
  res.json(await authService.login(data));
}));

router.post('/refresh', authLimiter, asyncHandler(async (req, res) => {
  const { refreshToken } = req.body;
  if (!refreshToken) {
    return res.status(400).json({ error: 'Refresh token required' });
  }
  res.json(await authService.refreshAccessToken(refreshToken));
}));

router.get('/me', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  res.json(await authService.getUserById(req.userId!));
}));

// Exchange a single-use OAuth code (from the callback redirect) for tokens.
router.post('/exchange', authLimiter, asyncHandler(async (req, res) => {
  const { code } = req.body;
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Code required' });
  }
  res.json(await authService.exchangeOAuthCode(code));
}));

// Revoke the server-side refresh token so it can't be reused after logout.
router.post('/logout', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  await authService.logout(req.userId!);
  res.json({ success: true });
}));

// Google OAuth. The iOS app opens this in the system browser with ?platform=ios
// (Google blocks sign-in inside embedded web views) and gets the code back through
// its custom URL scheme.
router.get('/google', (req, res, next) => {
  const state = req.query.platform === 'ios' ? 'ios' : undefined;
  passport.authenticate('google', { scope: ['profile', 'email'], state, session: false } as any)(req, res, next);
});
router.get(
  '/google/callback',
  passport.authenticate('google', { session: false, failureRedirect: '/login' }),
  asyncHandler(async (req, res) => {
    const user = req.user as any;
    // Hand the client a single-use code instead of tokens-in-URL.
    const code = await authService.createOAuthCode(user.id);
    if (req.query.state === 'ios') {
      return res.redirect(`${appConfig.iosUrlScheme}://oauth?code=${code}`);
    }
    res.redirect(`${appConfig.clientUrl}/stub/oauth?code=${code}`);
  }),
);

// Native Sign in with Apple (iOS app). Requires APPLE_BUNDLE_ID (or APPLE_CLIENT_ID).
const appleSchema = z.object({
  identityToken: z.string().min(1),
  givenName: z.string().max(100).optional().nullable().transform((v) => v ?? undefined),
  familyName: z.string().max(100).optional().nullable().transform((v) => v ?? undefined),
});

router.post('/apple', authLimiter, asyncHandler(async (req, res) => {
  const data = appleSchema.parse(req.body);
  res.json(await authService.signInWithApple(data));
}));

export default router;
