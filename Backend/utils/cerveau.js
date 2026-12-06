import { createHmac } from 'crypto';

/**
 * Prévient le second cerveau (cerveau.zenixweb.fr, auto-hébergé) qu'un événement a eu lieu dans l'espace client :
 * ce qui demande une action y devient une tâche. Même règle que pour Discord : le titre de l'événement et le nom
 * de l'organisation, jamais un contenu ni une donnée de personne physique. Fire and forget.
 * `encaissement` (prélèvement réussi) : numéro, date et montant de la facture, pour le suivi du chiffre d'affaires.
 * Signature : HMAC-SHA256 de « <timestamp>.<corps> » avec le secret partagé.
 */
export async function notifierCerveau(titre, message, encaissement = null, fetchImpl = fetch) {
  const url = process.env.CERVEAU_WEBHOOK_URL;
  const secret = process.env.CERVEAU_WEBHOOK_SECRET;
  if (!url || !secret) return false;

  // Les messages commencent par « **Nom de l'organisation** » : on ne garde que ce nom
  const organisation = /^\*\*(.+?)\*\*/.exec(message || '')?.[1] ?? '';
  const corps = JSON.stringify({ titre, organisation, ...(encaissement && { encaissement }) });
  const timestamp = String(Math.floor(Date.now() / 1000));
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cerveau-Timestamp': timestamp,
        'X-Cerveau-Signature': 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${corps}`).digest('hex'),
      },
      body: corps,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.error('[cerveau] HTTP', res.status);
    return res.ok;
  } catch (e) {
    console.error('[cerveau] échec envoi:', e.message);
    return false;
  }
}
