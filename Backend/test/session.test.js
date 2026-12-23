import { test, mock, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { FakePool } from './helpers/fake-db.js';

process.env.SESSION_SECRET = 'secret-de-test';
process.env.FRONTEND_URL = 'https://app.test';
delete process.env.ADMIN_GROUP;
delete process.env.CLIENT_GROUP;

let pool;
let claims;            // identité renvoyée par le faux Authentik au callback
let app;
let base;

mock.module('../config/database.js', { namedExports: { getPool: () => pool } });
mock.module('../config/oidc.js', {
  namedExports: {
    REDIRECT_URI: 'https://app.test/api/auth/callback',
    getOidcConfig: async () => ({}),
    oidc: {
      authorizationCodeGrant: async () => ({ access_token: 'jeton-neuf', claims: () => claims }),
      randomPKCECodeVerifier: () => 'v',
      calculatePKCECodeChallenge: async () => 'c',
      randomState: () => 's',
      buildAuthorizationUrl: () => new URL('https://auth.test/authorize'),
    },
  },
});

const { requireAuth, requireAdmin, SESSION_COOKIE } = await import('../middleware/auth.js');
const { default: authRouter } = await import('../routes/auth.js');

const listen = (handler) => new Promise((resolve) => {
  const s = createServer(handler).listen(0, '127.0.0.1', () => resolve([s, `http://127.0.0.1:${s.address().port}`]));
});

before(async () => {
  const e = express();
  e.use(cookieParser());
  e.use('/api/auth', authRouter);
  e.get('/client', requireAuth, (req, res) => res.json(req.user));
  e.get('/admin', requireAdmin, (_req, res) => res.json({ ok: true }));
  [app, base] = await listen(e);
});
after(() => { app.close(); });

beforeEach(() => { pool = new FakePool(); });

const sign = (payload, options = { expiresIn: '1h' }) => jwt.sign(payload, process.env.SESSION_SECRET, options);
const session = (extra = {}) => ({ uid: 'u1', sub: 'sub-1', email: 'a@b.fr', name: 'A', admin: false, ...extra });
const get = (path, token) => {
  pool.queue([[{ id: 'u1' }]], [[]]);
  return fetch(base + path, { headers: { Cookie: `${SESSION_COOKIE}=${token}` } });
};
const ago = (s) => Math.floor(Date.now() / 1000) - s;

/* ── Durée de session ──────────────────────────────────────────────────── */

test('session : récente → acceptée', async () => {
  assert.equal((await get('/client', sign(session()))).status, 200);
});

test('session : ancien cookie de 7 jours, émis il y a 3 h → refusé même en admin', async () => {
  const old = sign(session({ admin: true, iat: ago(3 * 3600) }), { expiresIn: '7d' });
  assert.equal((await get('/admin', old)).status, 401);
});

test('session : le cookie temporaire de connexion ne vaut pas une session', async () => {
  assert.equal((await get('/client', sign({ state: 's', codeVerifier: 'v' }))).status, 401);
});

test('me : annonce quand renouveler', async () => {
  const fresh = await (await get('/api/auth/me', sign(session()))).json();
  assert.ok(fresh.renewIn > 1790 && fresh.renewIn <= 1800);
  pool = new FakePool();
  const due = await (await get('/api/auth/me', sign(session({ iat: ago(3600) }), { expiresIn: '2h' }))).json();
  assert.equal(due.renewIn, 0);
});

/* ── Page de retour ────────────────────────────────────────────────────── */

const nextOf = async (next) => {
  const r = await fetch(`${base}/api/auth/login?next=${encodeURIComponent(next)}`, { redirect: 'manual' });
  return jwt.decode(/__Host-oidc=([^;]+)/.exec(r.headers.get('set-cookie'))[1]).next;
};

test('login : page de retour interne gardée, adresse externe ignorée', async () => {
  assert.equal(await nextOf('/factures'), '/factures');
  for (const bad of ['//pirate.fr', 'https://pirate.fr', '/\\pirate.fr', '.pirate.fr', '@pirate.fr', '/api/auth/x']) {
    assert.equal(await nextOf(bad), '', bad);
  }
});

/* ── Rattachement par email ────────────────────────────────────────────── */

const callback = () => fetch(`${base}/api/auth/callback?code=x&state=s`, {
  redirect: 'manual',
  headers: { Cookie: `__Host-oidc=${sign({ state: 's', codeVerifier: 'v', next: '/factures' })}` },
});
const gotSession = (r) => (r.headers.get('set-cookie') ?? '').includes(`${SESSION_COOKIE}=ey`);

test('callback : fiche pré-créée jamais liée → liée puis connectée', async () => {
  claims = { sub: 'sub-1', email: 'Client@B.fr', groups: ['GRP Clients'] };
  pool.queue([[]], [[{ id: 'u1', email: 'client@b.fr', name: '', authentik_sub: null }]], [{ affectedRows: 1 }], [{}]);
  const r = await callback();
  assert.equal(r.headers.get('location'), 'https://app.test/factures');
  const s = jwt.decode(new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(r.headers.get('set-cookie'))[1]);
  assert.equal(s.exp - s.iat, 2 * 3600);
  assert.ok(gotSession(r));
});

test('callback : fiche déjà liée à un autre compte → refus, rien n\'est modifié', async () => {
  claims = { sub: 'sub-pirate', email: 'client@b.fr', groups: ['GRP Clients'] };
  pool.queue([[]], [[{ id: 'u1', email: 'client@b.fr', name: '', authentik_sub: 'sub-1' }]], [{}]);
  const r = await callback();
  assert.match(r.headers.get('location'), /error=compte-deja-lie/);
  assert.ok(!gotSession(r));
  assert.ok(!pool.calls.some((c) => /UPDATE users/.test(c.sql)));
});

test('callback : fiche liée entre-temps par une autre connexion → refus', async () => {
  claims = { sub: 'sub-2', email: 'client@b.fr', groups: ['GRP Clients'] };
  pool.queue([[]], [[{ id: 'u1', email: 'client@b.fr', name: '', authentik_sub: null }]], [{ affectedRows: 0 }], [{}]);
  const r = await callback();
  assert.match(r.headers.get('location'), /error=compte-deja-lie/);
  assert.ok(!gotSession(r));
});

test('callback : compte hors des groupes → refus sans toucher à la base', async () => {
  claims = { sub: 'sub-9', email: 'x@b.fr', groups: ['GRP Famille'] };
  const r = await callback();
  assert.match(r.headers.get('location'), /error=acces-refuse/);
  assert.equal(pool.calls.length, 0);
});
