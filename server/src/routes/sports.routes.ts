import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { gameLookupLimiter } from '../middleware/rateLimiter';
import * as sports from '../services/sports.service';

const router = Router();

// Autocomplete from the bundled team list (no external call).
router.get('/teams', asyncHandler(async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 60) : '';
  res.json(sports.searchTeams(q));
}));

const gameQuery = z.object({
  league: z.string().min(1),
  team: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

// The game a team played on a date: { game } or { game: null }.
router.get('/game', authenticate, gameLookupLimiter, asyncHandler(async (req: AuthRequest, res) => {
  const { league, team, date } = gameQuery.parse(req.query);
  const known = sports.findTeam(league, team);
  if (!known) return res.status(400).json({ error: 'Pick a team from the list', code: 'UNKNOWN_TEAM' });
  try {
    res.json({ game: await sports.findTeamGame(known, date) });
  } catch (err) {
    if (err instanceof sports.SportsError) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    throw err;
  }
}));

const seasonQuery = z.object({
  league: z.string().min(1),
  team: z.string().min(1),
  year: z.coerce.number().int().min(sports.FIRST_SEASON).optional(),
});

// A team's games in one season (default: the current one), oldest first. `complete` is false on
// TheSportsDB's test key, which returns only a few games.
router.get('/season', authenticate, gameLookupLimiter, asyncHandler(async (req: AuthRequest, res) => {
  const { league, team, year: asked } = seasonQuery.parse(req.query);
  const known = sports.findTeam(league, team);
  if (!known) return res.status(400).json({ error: 'Pick a team from the list', code: 'UNKNOWN_TEAM' });
  const current = sports.currentSeason(league);
  const year = asked ?? current;
  if (year > current + 1) return res.status(400).json({ error: 'That season hasn’t been scheduled yet', code: 'BAD_SEASON' });
  try {
    res.json({ ...(await sports.teamSeason(known, year)), year, currentYear: current, firstYear: sports.FIRST_SEASON });
  } catch (err) {
    if (err instanceof sports.SportsError) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    throw err;
  }
}));

router.get('/favorites', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  res.json(await sports.getFavorites(req.userId!));
}));

const favoritesBody = z.object({
  teams: z.array(z.object({ league: z.string(), name: z.string() })).max(sports.MAX_FAVORITES),
});

router.put('/favorites', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  const { teams } = favoritesBody.parse(req.body);
  try {
    res.json(await sports.setFavorites(req.userId!, teams));
  } catch (err) {
    if (err instanceof sports.SportsError) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    throw err;
  }
}));

export default router;
