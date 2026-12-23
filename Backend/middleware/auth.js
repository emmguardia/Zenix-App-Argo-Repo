import jwt from 'jsonwebtoken';
import { getPool } from '../config/database.js';

export const SESSION_COOKIE = '__Host-session';

/**
 * Session courte : c'est le repassage par Authentik qui revérifie le compte et
 * ses groupes. Un compte désactivé ou retiré d'un groupe perd donc son accès en
 * 2 h au plus (7 jours auparavant). L'interface renouvelle la session d'elle-même
 * au changement de page dès RENEW_AFTER : l'utilisateur ne voit rien.
 */
export const SESSION_MAX_AGE_S = 2 * 60 * 60;
export const SESSION_RENEW_AFTER_S = 30 * 60;

export const sessionCookieOptions = {
  httpOnly: true,
  secure:   true,   // accepté sur http://localhost par les navigateurs modernes
  sameSite: 'lax',  // nécessaire : on arrive sur l'app via une redirection Authentik
  path:     '/',
  maxAge:   SESSION_MAX_AGE_S * 1000,
};

/** Session = JWT signé par nous (SESSION_SECRET), posé au callback OIDC.
 *  Vérifie aussi que l'utilisateur existe toujours en base (compte supprimé
 *  = session révoquée, cookie nettoyé). */
export async function requireAuth(req, res, next) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return res.status(401).json({ error: 'Non authentifié' });

  let payload;
  try {
    // maxAge : refuse aussi les anciens cookies signés pour 7 jours
    payload = jwt.verify(token, process.env.SESSION_SECRET, { maxAge: SESSION_MAX_AGE_S });
    if (!payload.uid) throw new Error('pas une session');
  } catch {
    return res.status(401).json({ error: 'Session invalide ou expirée' });
  }

  const [rows] = await getPool().execute('SELECT id FROM users WHERE id = ? LIMIT 1', [payload.uid]);
  if (!rows.length) {
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
    return res.status(401).json({ error: 'Compte introuvable — reconnectez-vous' });
  }

  req.user = payload;
  next();
}

/** Admin = membre du groupe Authentik ADMIN_GROUP (flag posé au login). */
export async function requireAdmin(req, res, next) {
  await requireAuth(req, res, () => {
    if (!req.user.admin) return res.status(403).json({ error: 'Accès refusé' });
    next();
  });
}
