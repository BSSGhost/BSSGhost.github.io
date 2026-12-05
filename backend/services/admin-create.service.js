/* SUNU MOYENNE — Création d'un compte administrateur depuis l'espace d'administration.
   Branché depuis server.js, qui fournit l'authentification (session), le contrôle d'origine
   (protection cross-site), le hachage scrypt du projet et le journal d'activité.

   Route :
     POST /api/admin/users   corps {"full_name","email","role","temporary_password"?}

   Règles (appliquées côté serveur, jamais côté navigateur) :
   - réservé à un administrateur authentifié de rôle « principal » ET disposant de « admins.create » ;
   - le rôle est reçu sous forme de NOM (« pedagogical » / « principal ») et converti en identifiant
     réel via la table roles ; tout autre champ (role_id, is_active, must_change_password,
     permissions…) envoyé par le navigateur est ignoré ;
   - la création d'un compte « principal » n'est possible que si la politique serveur l'autorise
     (variable d'environnement ADMIN_ALLOW_PRINCIPAL_CREATION=true, désactivée par défaut) ;
   - mot de passe temporaire : 12 à 128 caractères avec minuscule, majuscule et chiffre ; s'il est
     absent, le serveur en génère un. Il est haché (scrypt) avant insertion, jamais stocké en clair,
     jamais écrit dans le journal, jamais renvoyé s'il a été fourni par le client ;
   - le compte est créé is_active=1, must_change_password=1 ;
   - insertion du compte et écriture du journal dans UNE transaction (tout ou rien). */

import { randomInt } from 'node:crypto';

const ROUTE = '/api/admin/users';
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
const GENERATED_LENGTH = 16;
const NAME_MIN = 2;
const NAME_MAX = 100; // colonne admin_users.full_name VARCHAR(100)
const EMAIL_MAX = 150; // colonne admin_users.email VARCHAR(150)

const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%&*?+=-';
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}\s'’.\-]*$/u;
const EMAIL_PATTERN = /^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[^\s@<>"',;:()[\]\\]+$/;

/* Rôles que l'interface peut proposer. « pedagogical » est toujours permis ;
   « principal » seulement si la politique serveur l'autorise explicitement. */
export function creatableRoles(env = process.env) {
  const roles = ['pedagogical'];
  if (String(env.ADMIN_ALLOW_PRINCIPAL_CREATION || '').toLowerCase() === 'true') roles.push('principal');
  return roles;
}

/* Mot de passe temporaire robuste (CSPRNG), avec au moins un caractère de chaque famille. */
export function generateTemporaryPassword(length = GENERATED_LENGTH) {
  const all = LOWER + UPPER + DIGITS + SYMBOLS;
  const chars = [LOWER, UPPER, DIGITS, SYMBOLS].map((set) => set[randomInt(set.length)]);
  while (chars.length < length) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) { // mélange de Fisher-Yates
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function isStrongTemporaryPassword(password) {
  return typeof password === 'string'
    && password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX
    && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password);
}

/* Normalise et valide les données reçues. Retourne { value } ou { error, message }. */
export function validateAdminInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'donnees_invalides', message: 'Données invalides.' };
  const fullName = typeof body.full_name === 'string' ? body.full_name.replace(/\s+/g, ' ').trim() : '';
  if (fullName.length < NAME_MIN || fullName.length > NAME_MAX || !NAME_PATTERN.test(fullName)) {
    return { error: 'donnees_invalides', message: `Le nom complet doit contenir de ${NAME_MIN} à ${NAME_MAX} caractères (lettres, espaces, apostrophes, tirets).` };
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) {
    return { error: 'donnees_invalides', message: 'L’adresse e-mail est invalide.' };
  }
  const role = typeof body.role === 'string' ? body.role.trim() : '';
  if (!['pedagogical', 'principal'].includes(role)) return { error: 'role_invalide', message: 'Le rôle demandé est invalide.' };
  let temporaryPassword = null;
  if (body.temporary_password !== undefined && body.temporary_password !== null && body.temporary_password !== '') {
    if (!isStrongTemporaryPassword(body.temporary_password)) {
      return { error: 'mot_de_passe_faible', message: `Le mot de passe temporaire doit contenir de ${PASSWORD_MIN} à ${PASSWORD_MAX} caractères, avec au moins une minuscule, une majuscule et un chiffre.` };
    }
    temporaryPassword = body.temporary_password;
  }
  return { value: { fullName, email, role, temporaryPassword } };
}

async function withTx(db, fn) {
  const conn = await db.getConnection();
  try { await conn.beginTransaction(); const out = await fn(conn); await conn.commit(); return out; }
  catch (error) { try { await conn.rollback(); } catch { /* rien à annuler */ } throw error; }
  finally { conn.release(); }
}

/* Retourne true si la requête a été traitée par ce module, false sinon (le routeur continue). */
export async function handleAdminCreate({ req, res, url, db, user, json, readJsonBody, audit, passwordHash, env = process.env }) {
  if (req.method !== 'POST' || url.pathname !== ROUTE) return false;

  // Autorisation : toujours vérifiée côté serveur, à partir de la session (jamais du corps de la requête).
  const allowed = user?.role_name === 'principal' && Array.isArray(user.permissions) && user.permissions.includes('admins.create');
  if (!allowed) { json(res, 403, { error: 'droits_insuffisants', message: 'Seul l’administrateur principal peut créer un compte administrateur.' }); return true; }

  const checked = validateAdminInput(await readJsonBody(req));
  if (checked.error) { json(res, 400, { error: checked.error, message: checked.message }); return true; }
  const { fullName, email, role, temporaryPassword } = checked.value;

  if (!creatableRoles(env).includes(role)) {
    json(res, 403, { error: 'role_non_autorise', message: 'La création de ce type de compte n’est pas autorisée depuis l’interface.' });
    return true;
  }

  const generated = temporaryPassword === null;
  const password = generated ? generateTemporaryPassword() : temporaryPassword;
  const hashed = await passwordHash(password); // avant la transaction : ne retient pas de connexion pendant le calcul

  try {
    const created = await withTx(db, async (conn) => {
      const [roles] = await conn.execute('SELECT id FROM roles WHERE name=? LIMIT 1', [role]);
      if (!roles.length) return { error: 'role_invalide' };
      const [existing] = await conn.execute('SELECT id FROM admin_users WHERE LOWER(email)=? LIMIT 1', [email]);
      if (existing.length) return { error: 'email_deja_utilise' };
      const [result] = await conn.execute(
        'INSERT INTO admin_users (email,full_name,password_hash,role_id,is_active,must_change_password) VALUES (?,?,?,?,1,1)',
        [email, fullName, hashed, roles[0].id]
      );
      const id = Number(result.insertId);
      // Aucun mot de passe (ni clair ni haché) dans le journal.
      await audit(conn, user.id, 'admin_created', 'admin_users', req, { admin_id: id, email, role });
      return { id };
    });

    if (created.error === 'role_invalide') { json(res, 400, { error: 'role_invalide', message: 'Le rôle demandé est introuvable.' }); return true; }
    if (created.error === 'email_deja_utilise') { json(res, 409, { error: 'email_deja_utilise', message: 'Cette adresse e-mail est déjà utilisée.' }); return true; }

    const payload = {
      ok: true,
      user: { id: created.id, email, full_name: fullName, role_name: role, is_active: true, must_change_password: true },
      message: 'Compte administrateur créé. Le mot de passe temporaire devra être changé à la première connexion.'
    };
    if (generated) payload.temporary_password = password; // affiché une seule fois ; jamais renvoyé s'il vient du client
    json(res, 201, payload);
    return true;
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') { json(res, 409, { error: 'email_deja_utilise', message: 'Cette adresse e-mail est déjà utilisée.' }); return true; }
    console.error('Création administrateur:', error?.code || '', error?.message || error); // jamais le corps de la requête
    json(res, 500, { error: 'echec_creation', message: 'La création du compte a échoué. Aucun compte n’a été créé.' });
    return true;
  }
}
