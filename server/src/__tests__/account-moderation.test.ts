import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { containsObjectionable } from '../lib/contentFilter';

const app = createApp();

let tokenA: string, tokenB: string, userBId: string;

async function resetDb() {
  await prisma.report.deleteMany();
  await prisma.block.deleteMany();
  await prisma.collectionStub.deleteMany();
  await prisma.collection.deleteMany();
  await prisma.reaction.deleteMany();
  await prisma.stub.deleteMany();
  await prisma.corroboration.deleteMany();
  await prisma.event.deleteMany();
  await prisma.follow.deleteMany();
  await prisma.user.deleteMany();
}

beforeEach(async () => {
  await resetDb();
  const a = await request(app).post('/api/auth/register').send({
    email: 'moda@test.com', handle: 'moda', displayName: 'Mod A', password: 'password123',
  });
  tokenA = a.body.accessToken;
  const b = await request(app).post('/api/auth/register').send({
    email: 'modb@test.com', handle: 'modb', displayName: 'Mod B', password: 'password123',
  });
  tokenB = b.body.accessToken;
  userBId = b.body.user.id;
});

async function createStub(token: string, title: string) {
  const res = await request(app).post('/api/stubs').set('Authorization', `Bearer ${token}`).send({
    type: 'concert', title, eventDate: '2024-05-01T00:00:00Z',
  });
  return res.body.stub.id as string;
}

describe('DELETE /api/users/me', () => {
  it('requires confirmation', async () => {
    const res = await request(app).delete('/api/users/me').set('Authorization', `Bearer ${tokenB}`).send({});
    expect(res.status).toBe(400);
  });

  it('deletes the account and everything it owns', async () => {
    const stubB = await createStub(tokenB, 'Delete Me Show');
    const stubA = await createStub(tokenA, 'Keep Me Show');
    await request(app).post('/api/social/follow').set('Authorization', `Bearer ${tokenA}`).send({ handle: 'modb' });
    await request(app).post('/api/social/follow').set('Authorization', `Bearer ${tokenB}`).send({ handle: 'moda' });
    await request(app).post(`/api/stubs/${stubB}/reactions`).set('Authorization', `Bearer ${tokenA}`).send({ type: 'jealous' });
    await request(app).post(`/api/stubs/${stubA}/reactions`).set('Authorization', `Bearer ${tokenB}`).send({ type: 'jealous' });
    await request(app).post('/api/collections').set('Authorization', `Bearer ${tokenB}`).send({ title: 'Mine' });

    const res = await request(app)
      .delete('/api/users/me')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ confirm: 'DELETE' });
    expect(res.status).toBe(200);

    expect(await prisma.user.findUnique({ where: { id: userBId } })).toBeNull();
    expect(await prisma.stub.count({ where: { userId: userBId } })).toBe(0);
    expect(await prisma.follow.count({ where: { OR: [{ followerId: userBId }, { followingId: userBId }] } })).toBe(0);
    expect(await prisma.reaction.count({ where: { OR: [{ userId: userBId }, { stubId: stubB }] } })).toBe(0);
    expect(await prisma.collection.count({ where: { userId: userBId } })).toBe(0);
    // The other user's data is untouched.
    expect(await prisma.stub.count({ where: { id: stubA } })).toBe(1);

    // The deleted user's old token no longer works for their profile.
    const profile = await request(app).get('/api/users/modb/stubs');
    expect(profile.status).toBe(404);
  });
});

describe('blocking', () => {
  it('hides a blocked user\'s profile from the blocker and vice versa', async () => {
    await createStub(tokenB, 'Blocked Show');
    const block = await request(app).post('/api/moderation/blocks').set('Authorization', `Bearer ${tokenA}`).send({ handle: 'modb' });
    expect(block.status).toBe(201);

    const asA = await request(app).get('/api/users/modb/stubs').set('Authorization', `Bearer ${tokenA}`);
    expect(asA.status).toBe(404);
    const asB = await request(app).get('/api/users/moda/stubs').set('Authorization', `Bearer ${tokenB}`);
    expect(asB.status).toBe(404);
    // Signed-out visitors still see the profile.
    const anon = await request(app).get('/api/users/modb/stubs');
    expect(anon.status).toBe(200);

    const list = await request(app).get('/api/moderation/blocks').set('Authorization', `Bearer ${tokenA}`);
    expect(list.body.map((b: any) => b.handle)).toEqual(['modb']);

    await request(app).delete('/api/moderation/blocks/modb').set('Authorization', `Bearer ${tokenA}`);
    const after = await request(app).get('/api/users/modb/stubs').set('Authorization', `Bearer ${tokenA}`);
    expect(after.status).toBe(200);
  });

  it('removes follows in both directions', async () => {
    await request(app).post('/api/social/follow').set('Authorization', `Bearer ${tokenA}`).send({ handle: 'modb' });
    await request(app).post('/api/moderation/blocks').set('Authorization', `Bearer ${tokenB}`).send({ handle: 'moda' });
    expect(await prisma.follow.count()).toBe(0);
  });

  it('rejects blocking yourself', async () => {
    const res = await request(app).post('/api/moderation/blocks').set('Authorization', `Bearer ${tokenA}`).send({ handle: 'moda' });
    expect(res.status).toBe(400);
  });
});

describe('reports', () => {
  it('files a report on a stub', async () => {
    const stubB = await createStub(tokenB, 'Reported Show');
    const res = await request(app).post('/api/moderation/reports').set('Authorization', `Bearer ${tokenA}`).send({
      targetType: 'stub', targetId: stubB, reason: 'spam',
    });
    expect(res.status).toBe(201);
    expect(await prisma.report.count({ where: { targetId: stubB, status: 'open' } })).toBe(1);
  });

  it('keeps the admin queue closed to non-admins', async () => {
    const res = await request(app).get('/api/moderation/reports').set('Authorization', `Bearer ${tokenA}`);
    expect(res.status).toBe(403);
  });
});

describe('content filter', () => {
  it('rejects stubs with blocked language', async () => {
    const res = await request(app).post('/api/stubs').set('Authorization', `Bearer ${tokenA}`).send({
      type: 'concert', title: 'kill yourself tour', eventDate: '2024-05-01T00:00:00Z',
    });
    expect(res.status).toBe(422);
  });

  it('does not flag ordinary words that contain a blocked term', () => {
    expect(containsObjectionable('Spicy tacos after the show')).toBe(false);
    expect(containsObjectionable('Taylor Swift | Eras Tour')).toBe(false);
  });
});
