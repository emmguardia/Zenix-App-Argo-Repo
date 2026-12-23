export const adminGroup  = () => process.env.ADMIN_GROUP  || 'GRP Admins';
export const clientGroup = () => process.env.CLIENT_GROUP || 'GRP Clients';

/** Rôle déduit des groupes Authentik : 'admin', 'client' ou null (aucun accès). */
export function roleFromGroups(groups) {
  if (!Array.isArray(groups)) return null;
  if (groups.includes(adminGroup())) return 'admin';
  if (groups.includes(clientGroup())) return 'client';
  return null;
}
