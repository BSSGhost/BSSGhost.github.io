/* Création d'un administrateur depuis l'espace d'administration.
   Le VRAI server.js est démarré ; seule la base MySQL est remplacée par une base SQLite en mémoire
   (mêmes tables et mêmes colonnes que le schéma admin). Aucune donnée de production n'est touchée :
   les variables DB_* sont forcées avant l'import et le pool MySQL n'est jamais ouvert. */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { createServer, Server } from 'node:net';
import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import mysql from 'mysql2/promise';
import { validateAdminInput, generateTemporaryPassword, isStrongTemporaryPassword, creatableRoles } from '../backend/services/admin-create.service.js';

const scrypt = promisify(scryptCallback);
const seedHash = async (password) => {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt}$${Buffer.from(key).toString('hex')}`;
};

/* ---------- Base en mémoire + pool factice ---------- */
const raw = new DatabaseSync(':memory:');
raw.exec(`
PRAGMA foreign_keys=ON;
CREATE TABLE roles(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT);
CREATE TABLE permissions(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
CREATE TABLE role_permissions(role_id INTEGER NOT NULL, permission_id INTEGER NOT NULL, PRIMARY KEY(role_id, permission_id));
CREATE TABLE admin_users(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE COLLATE NOCASE, full_name TEXT NOT NULL,
  password_hash TEXT, role_id INTEGER NOT NULL REFERENCES roles(id), is_active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0, last_login TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE admin_sessions(id INTEGER PRIMARY KEY AUTOINCREMENT, admin_user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE audit_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, admin_user_id INTEGER NOT NULL REFERENCES admin_users(id),
  action TEXT NOT NULL, resource TEXT NOT NULL, resource_id INTEGER, details TEXT, ip_address TEXT, user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
`);
const PRINCIPAL_PASSWORD = 'Principal-Test-2026!';
const PEDAGO_PASSWORD = 'Pedago-Test-2026!';
raw.exec(`INSERT INTO roles(id,name) VALUES(1,'principal'),(2,'pedagogical');
  INSERT INTO permissions(name) VALUES('admins.view'),('admins.create'),('students.view');
  INSERT INTO role_permissions SELECT 1, id FROM permissions;
  INSERT INTO role_permissions SELECT 2, id FROM permissions WHERE name='students.view';`);
const insertUser = raw.prepare('INSERT INTO admin_users(email,full_name,password_hash,role_id,is_active,must_change_password) VALUES(?,?,?,?,1,0)');
insertUser.run('principal@test.local', 'Principal Test', await seedHash(PRINCIPAL_PASSWORD), 1);
insertUser.run('pedago@test.local', 'Pedago Test', await seedHash(PEDAGO_PASSWORD), 2);
const SEED_USERS = raw.prepare('SELECT * FROM admin_users ORDER BY id').all().map((u) => ({ ...u }));

function translate(sql) {
  return sql
    .replace(/DATE_ADD\(NOW\(\), INTERVAL \? HOUR\)/g, "datetime('now', '+' || ? || ' hours')")
    .replace(/NOW\(\)/g, "datetime('now')");
}
function run(sql, params = []) {
  if (/^\s*create\s+table/i.test(sql)) return [{ affectedRows: 0 }];
  const bound = params.map((p) => {
    if (p === undefined) throw new Error('Bind parameters must not contain undefined');
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (p instanceof Date) return p.toISOString().slice(0, 19).replace('T', ' ');
    return p;
  });
  const stmt = raw.prepare(translate(sql));
  if (/^\s*select/i.test(sql)) return [stmt.all(...bound).map((r) => ({ ...r })), []];
  try {
    const info = stmt.run(...bound);
    return [{ insertId: Number(info.lastInsertRowid), affectedRows: Number(info.changes) }];
  } catch (error) {
    if (/UNIQUE constraint/i.test(String(error.message))) error.code = 'ER_DUP_ENTRY';
    throw error;
  }
}
const pool = {
  execute: async (sql, params) => run(sql, params),
  query: async (sql, params) => run(sql, params),
  getConnection: async () => ({
    execute: async (sql, params) => run(sql, params),
    beginTransaction: async () => raw.exec('BEGIN'), commit: async () => raw.exec('COMMIT'),
    rollback: async () => raw.exec('ROLLBACK'), release() {}
  })
};
mysql.createPool = () => pool; // le pool MySQL réel n'est jamais créé

/* ---------- Démarrage du vrai serveur ---------- */
const port = await new Promise((resolve) => { const s = createServer(); s.listen(0, () => { const { port: p } = s.address(); s.close(() => resolve(p)); }); });
Object.assign(process.env, { PORT: String(port), NODE_ENV: 'test', DB_HOST: 'memoire.invalide', DB_USER: 'test', DB_NAME: 'sunu_moyenne_test', DB_PASSWORD: '', DB_PORT: '3306', DB_SSL: 'false', DB_SSL_CA: '', DB_SSL_CA_PATH: '' });
delete process.env.ADMIN_ALLOW_PRINCIPAL_CREATION;
await import('../server.js');
const BASE = `http://127.0.0.1:${port}`;
// server.js n'exporte pas son serveur HTTP : on le ferme à la fin pour que le processus de test puisse s'arrêter.
after(() => { for (const handle of process._getActiveHandles()) if (handle instanceof Server) { handle.closeAllConnections?.(); handle.close(); } });

async function call(method, path, { body, cookie, headers = {} } = {}) {
  const response = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; try { data = await response.json(); } catch { /* pas de JSON */ }
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, cookie: setCookie ? setCookie.split(';')[0] : null };
}
const login = (email, password) => call('POST', '/api/admin/login', { body: { email, password } });
const asPrincipal = async () => (await login('principal@test.local', PRINCIPAL_PASSWORD)).cookie;
const asPedago = async () => (await login('pedago@test.local', PEDAGO_PASSWORD)).cookie;
const userRow = (email) => raw.prepare('SELECT * FROM admin_users WHERE LOWER(email)=LOWER(?)').get(email);
const countUsers = () => Number(raw.prepare('SELECT COUNT(*) n FROM admin_users').get().n);
const valid = { full_name: 'Awa Diop', email: 'awa.diop@test.local', role: 'pedagogical', temporary_password: 'Temp-Passe-2026xZ' };

/* ---------- 1. Création par le principal ---------- */
test('1. le principal crée un compte pédagogique (is_active=1, must_change_password=1, rôle réel)', async () => {
  const cookie = await asPrincipal();
  const r = await call('POST', '/api/admin/users', { cookie, body: valid });
  assert.equal(r.status, 201);
  assert.equal(r.data.ok, true);
  assert.deepEqual({ email: r.data.user.email, full_name: r.data.user.full_name, role_name: r.data.user.role_name }, { email: 'awa.diop@test.local', full_name: 'Awa Diop', role_name: 'pedagogical' });
  const row = userRow('awa.diop@test.local');
  assert.equal(row.role_id, 2);
  assert.equal(row.is_active, 1);
  assert.equal(row.must_change_password, 1);
  assert.equal(r.data.temporary_password, undefined, 'un mot de passe fourni par le client n’est jamais renvoyé');
  assert.equal(JSON.stringify(r.data).includes('password_hash'), false);
});

/* ---------- 6 & 7. Hachage et obligation de changement ---------- */
test('6. le mot de passe temporaire est haché (scrypt) et jamais stocké ni journalisé en clair', () => {
  const row = userRow('awa.diop@test.local');
  assert.match(row.password_hash, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.equal(row.password_hash.includes(valid.temporary_password), false);
  const logs = raw.prepare("SELECT * FROM audit_logs WHERE action='admin_created'").all();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].details.includes(valid.temporary_password), false);
  assert.equal(logs[0].details.includes('scrypt'), false);
  assert.deepEqual(JSON.parse(logs[0].details), { admin_id: row.id, email: 'awa.diop@test.local', role: 'pedagogical' });
  assert.equal(logs[0].admin_user_id, 1);
  assert.equal(logs[0].resource, 'admin_users');
});

test('7. must_change_password vaut 1 pour tout compte créé', () => {
  assert.equal(userRow('awa.diop@test.local').must_change_password, 1);
});

/* ---------- 8. Première connexion ---------- */
test('8. le nouveau compte se connecte, doit changer son mot de passe, puis accède normalement', async () => {
  const l = await login('awa.diop@test.local', valid.temporary_password);
  assert.equal(l.status, 200);
  assert.equal(l.data.must_change_password, true);
  // Tant que le mot de passe n'est pas changé, toute route protégée est refusée.
  const blocked = await call('GET', '/api/admin/me', { cookie: l.cookie });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.error, 'changement_mot_de_passe_requis');
  // Un mot de passe trop court est refusé.
  const weak = await call('POST', '/api/admin/change-password', { cookie: l.cookie, body: { oldPassword: valid.temporary_password, newPassword: 'court' } });
  assert.equal(weak.status, 400);
  // Changement valide.
  const changed = await call('POST', '/api/admin/change-password', { cookie: l.cookie, body: { oldPassword: valid.temporary_password, newPassword: 'Nouveau-Mot-De-Passe-2026' } });
  assert.equal(changed.status, 200);
  assert.equal(userRow('awa.diop@test.local').must_change_password, 0);
  const me = await call('GET', '/api/admin/me', { cookie: changed.cookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.role_name, 'pedagogical');
  // L'ancien mot de passe temporaire ne fonctionne plus.
  assert.equal((await login('awa.diop@test.local', valid.temporary_password)).status, 401);
});

/* ---------- 2. Refus pour un compte pédagogique ---------- */
test('2. un compte pédagogique ne peut créer aucun compte (ni pédagogique, ni principal)', async () => {
  const cookie = await asPedago();
  const before = countUsers();
  for (const role of ['pedagogical', 'principal']) {
    const r = await call('POST', '/api/admin/users', { cookie, body: { ...valid, email: `refus-${role}@test.local`, role } });
    assert.equal(r.status, 403);
    assert.equal(r.data.error, 'droits_insuffisants');
  }
  assert.equal(countUsers(), before);
});

/* ---------- 3. E-mail déjà existant ---------- */
test('3. un e-mail déjà utilisé est refusé (sans tenir compte de la casse), aucun doublon créé', async () => {
  const cookie = await asPrincipal();
  const before = countUsers();
  for (const email of ['awa.diop@test.local', 'AWA.DIOP@TEST.LOCAL', ' principal@test.local ']) {
    const r = await call('POST', '/api/admin/users', { cookie, body: { ...valid, email } });
    assert.equal(r.status, 409, email);
    assert.equal(r.data.error, 'email_deja_utilise');
  }
  assert.equal(countUsers(), before);
});

/* ---------- 4. Rôle invalide / élévation de privilèges ---------- */
test('4. un rôle invalide est refusé', async () => {
  const cookie = await asPrincipal();
  const before = countUsers();
  for (const role of ['superadmin', 'admin', '', '1', 'PRINCIPAL', null, 2, ['principal'], { name: 'principal' }]) {
    const r = await call('POST', '/api/admin/users', { cookie, body: { ...valid, email: 'x@test.local', role } });
    assert.equal(r.status, 400, JSON.stringify(role));
    assert.equal(r.data.error, 'role_invalide');
  }
  assert.equal(countUsers(), before);
});

test('4b. le rôle principal est refusé par défaut (politique serveur), même pour le principal', async () => {
  const cookie = await asPrincipal();
  const r = await call('POST', '/api/admin/users', { cookie, body: { ...valid, email: 'chef@test.local', role: 'principal' } });
  assert.equal(r.status, 403);
  assert.equal(r.data.error, 'role_non_autorise');
  assert.equal(userRow('chef@test.local'), undefined);
});

test('4c. le rôle principal n’est créé que si la politique serveur l’autorise explicitement', async () => {
  process.env.ADMIN_ALLOW_PRINCIPAL_CREATION = 'true';
  try {
    const cookie = await asPrincipal();
    const ok = await call('POST', '/api/admin/users', { cookie, body: { ...valid, email: 'chef@test.local', role: 'principal' } });
    assert.equal(ok.status, 201);
    assert.equal(userRow('chef@test.local').role_id, 1);
    // Un compte pédagogique reste incapable d'en créer, même quand la politique l'autorise.
    const refused = await call('POST', '/api/admin/users', { cookie: await asPedago(), body: { ...valid, email: 'intrus@test.local', role: 'principal' } });
    assert.equal(refused.status, 403);
    assert.equal(userRow('intrus@test.local'), undefined);
  } finally { delete process.env.ADMIN_ALLOW_PRINCIPAL_CREATION; }
});

test('4d. les champs sensibles envoyés par le navigateur (role_id, is_active, must_change_password…) sont ignorés', async () => {
  const cookie = await asPrincipal();
  const r = await call('POST', '/api/admin/users', { cookie, body: { ...valid, email: 'triche@test.local', role: 'pedagogical', role_id: 1, is_active: false, must_change_password: false, permissions: ['admins.create'], password_hash: 'x' } });
  assert.equal(r.status, 201);
  const row = userRow('triche@test.local');
  assert.equal(row.role_id, 2);
  assert.equal(row.is_active, 1);
  assert.equal(row.must_change_password, 1);
  assert.match(row.password_hash, /^scrypt\$/);
});

/* ---------- 5. Non authentifié & protection cross-site ---------- */
test('5. une requête non authentifiée (ou avec une session invalide) est refusée', async () => {
  const before = countUsers();
  assert.equal((await call('POST', '/api/admin/users', { body: { ...valid, email: 'anon@test.local' } })).status, 401);
  assert.equal((await call('POST', '/api/admin/users', { cookie: 'admin_session=jeton-invente', body: { ...valid, email: 'anon@test.local' } })).status, 401);
  assert.equal(countUsers(), before);
});

test('5b. la protection contre les requêtes cross-site reste active sur la création', async () => {
  const cookie = await asPrincipal();
  const before = countUsers();
  const origin = await call('POST', '/api/admin/users', { cookie, headers: { Origin: 'https://site-malveillant.example' }, body: { ...valid, email: 'csrf@test.local' } });
  assert.equal(origin.status, 403);
  assert.equal(origin.data.error, 'origine_refusee');
  const site = await call('POST', '/api/admin/users', { cookie, headers: { 'Sec-Fetch-Site': 'cross-site' }, body: { ...valid, email: 'csrf@test.local' } });
  assert.equal(site.status, 403);
  assert.equal(countUsers(), before);
});

/* ---------- Validation des données ---------- */
test('données invalides refusées : nom, e-mail, mot de passe faible, corps vide', async () => {
  const cookie = await asPrincipal();
  const before = countUsers();
  const bad = [
    { full_name: '', email: 'ok@test.local' }, { full_name: 'A', email: 'ok@test.local' }, { full_name: '<script>alert(1)</script>', email: 'ok@test.local' },
    { full_name: 'x'.repeat(101), email: 'ok@test.local' }, { full_name: 'Nom Valide', email: 'pas-un-email' }, { full_name: 'Nom Valide', email: '' },
    { full_name: 'Nom Valide', email: `${'a'.repeat(150)}@test.local` }, { full_name: 12345, email: 'ok@test.local' }, {}
  ];
  for (const patch of bad) {
    const r = await call('POST', '/api/admin/users', { cookie, body: { role: 'pedagogical', temporary_password: valid.temporary_password, ...patch } });
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.equal(r.data.error, 'donnees_invalides');
  }
  for (const temporary_password of ['court1A', 'toutenminuscule123', 'TOUTENMAJUSCULE123', 'SansAucunChiffreIci', 'x'.repeat(129)]) {
    const r = await call('POST', '/api/admin/users', { cookie, body: { ...valid, email: 'faible@test.local', temporary_password } });
    assert.equal(r.status, 400, temporary_password.slice(0, 12));
    assert.equal(r.data.error, 'mot_de_passe_faible');
  }
  assert.equal(countUsers(), before);
});

test('sans mot de passe fourni, le serveur en génère un robuste, affiché une seule fois et utilisable', async () => {
  const cookie = await asPrincipal();
  const { temporary_password: _ignored, ...body } = valid;
  const r = await call('POST', '/api/admin/users', { cookie, body: { ...body, email: 'genere@test.local' } });
  assert.equal(r.status, 201);
  assert.ok(isStrongTemporaryPassword(r.data.temporary_password));
  assert.equal(r.data.temporary_password.length, 16);
  const l = await login('genere@test.local', r.data.temporary_password);
  assert.equal(l.status, 200);
  assert.equal(l.data.must_change_password, true);
  const logs = raw.prepare("SELECT details FROM audit_logs WHERE action='admin_created'").all();
  assert.equal(logs.some((x) => x.details.includes(r.data.temporary_password)), false);
});

test('atomicité : si le journal échoue, aucun compte n’est créé', async () => {
  const cookie = await asPrincipal();
  const before = countUsers();
  raw.exec('CREATE TRIGGER casse_journal BEFORE INSERT ON audit_logs WHEN NEW.action=\'admin_created\' BEGIN SELECT RAISE(ABORT,\'journal indisponible\'); END;');
  try {
    const r = await call('POST', '/api/admin/users', { cookie, body: { ...valid, email: 'atomique@test.local' } });
    assert.equal(r.status, 500);
    assert.equal(r.data.error, 'echec_creation');
    assert.equal(userRow('atomique@test.local'), undefined);
    assert.equal(countUsers(), before);
  } finally { raw.exec('DROP TRIGGER casse_journal'); }
});

/* ---------- 9. Liste ---------- */
test('9. la liste contient le nouveau compte, sans mot de passe ni hash, et expose les rôles créables', async () => {
  const cookie = await asPrincipal();
  const r = await call('GET', '/api/admin/users', { cookie });
  assert.equal(r.status, 200);
  const created = r.data.users.find((u) => u.email === 'awa.diop@test.local');
  assert.ok(created);
  assert.equal(created.role_name, 'pedagogical');
  assert.equal(JSON.stringify(r.data).replace(/must_change_password/g, '').includes('password'), false);
  assert.deepEqual(r.data.creatable_roles, ['pedagogical']);
});

/* ---------- 10. Non-régression ---------- */
test('10. connexion et permissions existantes inchangées', async () => {
  assert.equal((await login('principal@test.local', 'mauvais-mot-de-passe')).status, 401);
  assert.equal((await login('inconnu@test.local', PRINCIPAL_PASSWORD)).status, 401);
  const principal = await login('principal@test.local', PRINCIPAL_PASSWORD);
  assert.equal(principal.status, 200);
  assert.equal(principal.data.user.role_name, 'principal');
  assert.match(principal.cookie, /^admin_session=/);
  assert.equal((await call('GET', '/api/admin/users', { cookie: principal.cookie })).status, 200);
  assert.equal((await call('GET', '/api/admin/users', { cookie: await asPedago() })).status, 403);
  assert.equal((await call('GET', '/api/admin/users')).status, 401);
  assert.equal((await call('POST', '/api/admin/logout', { cookie: principal.cookie, body: {} })).status, 200);
  assert.equal((await call('GET', '/api/admin/users', { cookie: principal.cookie })).status, 401);
});

test('aucun compte existant n’a été modifié par ces tests', () => {
  for (const seeded of SEED_USERS) {
    const now = raw.prepare('SELECT id,email,full_name,password_hash,role_id,is_active,must_change_password FROM admin_users WHERE id=?').get(seeded.id);
    for (const key of ['email', 'full_name', 'password_hash', 'role_id', 'is_active', 'must_change_password']) assert.equal(now[key], seeded[key], `${seeded.email}.${key}`);
  }
});

/* ---------- Unités ---------- */
test('générateur : 16 caractères, au moins une minuscule/majuscule/chiffre/symbole, aucune répétition de motif', () => {
  const seen = new Set();
  for (let i = 0; i < 300; i += 1) {
    const p = generateTemporaryPassword();
    assert.equal(p.length, 16);
    assert.ok(/[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p));
    assert.ok(isStrongTemporaryPassword(p));
    seen.add(p);
  }
  assert.equal(seen.size, 300);
});

test('validateAdminInput normalise le nom et l’e-mail', () => {
  const { value } = validateAdminInput({ full_name: '  Ousmane   Ndiaye-Sow ', email: ' Ousmane@Exemple.COM ', role: 'pedagogical' });
  assert.deepEqual(value, { fullName: 'Ousmane Ndiaye-Sow', email: 'ousmane@exemple.com', role: 'pedagogical', temporaryPassword: null });
  assert.ok(validateAdminInput({ full_name: 'Aïssatou N’Diaye', email: 'a@b.sn', role: 'pedagogical' }).value);
  assert.equal(validateAdminInput(null).error, 'donnees_invalides');
  assert.deepEqual(creatableRoles({}), ['pedagogical']);
  assert.deepEqual(creatableRoles({ ADMIN_ALLOW_PRINCIPAL_CREATION: 'true' }), ['pedagogical', 'principal']);
});

/* ---------- Interface (analyse du code livré) ---------- */
const app = await readFile(new URL('../admin/js/app.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../admin/app.css', import.meta.url), 'utf8');
const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
const service = await readFile(new URL('../backend/services/admin-create.service.js', import.meta.url), 'utf8');

test('interface : bouton « Nouvel administrateur » dans l’en-tête de la page, réservé au principal, relié à la modale', () => {
  assert.match(app, /pageHead\('Administrateurs',[^\n]*isPrincipal\(\) \? btn\('Nouvel administrateur', 'admin-new', 'plus'\)/);
  assert.match(app, /'admin-new': adminNew/);
  assert.match(app, /function adminNew\(/);
  assert.match(css, /\.ui-page-head \{[^}]*justify-content: space-between/);
  assert.match(css, /\.ui-page-actions, \.ui-page-actions \.ui-btn \{ width: 100%; \}/); // pleine largeur sur mobile
});

test('interface : mot de passe masqué par défaut, afficher/masquer, copier, régénérer, double soumission bloquée', () => {
  for (const hook of ['data-pw-toggle', 'data-pw-copy', 'data-pw-regen']) assert.ok(app.includes(hook), hook);
  assert.match(app, /name="temporary_password" type="password" readonly/);
  assert.match(app, /crypto\.getRandomValues/);
  assert.match(app, /if \(busy\) return; busy = true;/);
  assert.match(app, /onClose: \(\) => \{ secret = ''; const el = document\.querySelector\('\[data-secret-value\]'\); if \(el\) el\.textContent = mask; \}/); // secret effacé (mémoire + page) à la fermeture
  assert.doesNotMatch(app, /localStorage\.setItem\([^)]*(password|secret)/i);
});

test('interface : après création, la liste est actualisée sans recharger la page, avec notification', () => {
  assert.match(app, /await mutate\(async \(\) => \{\}, 'Compte administrateur créé avec succès\.'\);\s*adminCreated\(d\.user, password\);/);
  assert.doesNotMatch(app, /adminNew[\s\S]{0,4000}location\.reload/);
});

test('interface : messages explicites pour e-mail déjà utilisé, données invalides, permissions, erreur serveur, échec', () => {
  for (const code of ['email_deja_utilise', 'donnees_invalides', 'droits_insuffisants', 'serveur_indisponible', 'echec_creation']) assert.ok(app.includes(code), code);
});

test('le serveur délègue la création au service sécurisé, avec le hachage scrypt du projet', () => {
  assert.match(server, /handleAdminCreate\(\{ req, res, url, db, user, json, readJsonBody, audit, passwordHash \}\)/);
  assert.match(service, /user\?\.role_name === 'principal'/);
  assert.match(service, /SELECT id FROM roles WHERE name=\?/);
  assert.doesNotMatch(service, /console\.(log|info|warn)/);
  assert.doesNotMatch(service, /audit\([^)]*(password|hashed)/i);
});
