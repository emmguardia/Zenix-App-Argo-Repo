import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'crypto';
import { notifierCerveau } from '../utils/cerveau.js';

test('cerveau : titre et organisation seulement, requête signée', async () => {
  process.env.CERVEAU_WEBHOOK_URL = 'https://cerveau.test/api/hooks/zenix';
  process.env.CERVEAU_WEBHOOK_SECRET = 'secret';
  let recu;
  const ok = await notifierCerveau('💬 Nouveau message client', '**Clos de la Reine** vous a écrit — détail', null, async (url, o) => {
    recu = { url, ...o };
    return { ok: true };
  });
  assert.equal(ok, true);
  assert.deepEqual(JSON.parse(recu.body), { titre: '💬 Nouveau message client', organisation: 'Clos de la Reine' });
  const attendu = createHmac('sha256', 'secret').update(`${recu.headers['X-Cerveau-Timestamp']}.${recu.body}`).digest('hex');
  assert.equal(recu.headers['X-Cerveau-Signature'], `sha256=${attendu}`);
});

test("cerveau : sans nom d'organisation, aucun détail ne part (charge Stripe…)", async () => {
  let corps;
  await notifierCerveau('⚠️ LITIGE bancaire', 'Charge ch_123 — 40.00 € contesté.', null, async (_, o) => { corps = JSON.parse(o.body); return { ok: true }; });
  assert.deepEqual(corps, { titre: '⚠️ LITIGE bancaire', organisation: '' });
});

test("cerveau : une panne ne fait jamais échouer l'action", async () => {
  assert.equal(await notifierCerveau('x', '**y**', null, async () => { throw new Error('coupé'); }), false);
  delete process.env.CERVEAU_WEBHOOK_URL;
  assert.equal(await notifierCerveau('x', '**y**', null, async () => assert.fail('pas configuré : pas de requête')), false);
});

test('cerveau : un prélèvement réussi porte la facture encaissée', async () => {
  process.env.CERVEAU_WEBHOOK_URL = 'https://cerveau.test/api/hooks/zenix';
  let corps;
  const encaissement = { numero: '895590D4-0026', date: '2026-12-07', montant: 40 };
  await notifierCerveau('💰 Prélèvement réussi', '**Clos** — 40.00 €', encaissement, async (_, o) => { corps = JSON.parse(o.body); return { ok: true }; });
  assert.deepEqual(corps, { titre: '💰 Prélèvement réussi', organisation: 'Clos', encaissement });
});
