/* Modification des dates d'une année scolaire : validation, droits, effets limités aux dates. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handleAdminSchoolYearUpdate, parseSchoolDate } from '../backend/services/school-year.service.js';

function seed() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE school_years(id INTEGER PRIMARY KEY, label TEXT, starts_on TEXT, ends_on TEXT, is_current INTEGER, is_active INTEGER);
    INSERT INTO school_years VALUES(1,'2026-2027','2026-10-05','2027-07-10',1,1),(2,'2025-2026',NULL,NULL,0,1);`);
  const db = { execute: async (sql, params = []) => {
    const stmt = raw.prepare(sql);
    return /^\s*select/i.test(sql) ? [stmt.all(...params)] : [{ affectedRows: Number(stmt.run(...params).changes) }];
  } };
  return { raw, db };
}
async function call(db, method, path, { perms = ['settings.edit'], body } = {}) {
  const out = { status: 0, data: null, audits: [] };
  const handled = await handleAdminSchoolYearUpdate({
    req: { method }, res: {}, url: new URL('http://x' + path), db, user: { id: 1 }, can: (p) => perms.includes(p),
    json: (_r, status, data) => { out.status = status; out.data = data; },
    readJsonBody: async () => body ?? {},
    audit: async (_d, adminId, action, resource, _q, details) => out.audits.push({ adminId, action, resource, details })
  });
  return { handled, ...out };
}
const row = (raw, id) => raw.prepare('SELECT * FROM school_years WHERE id=?').get(id);

test('parseSchoolDate : dates réelles seulement', () => {
  assert.deepEqual(parseSchoolDate('2026-10-05'), { ok: true, value: '2026-10-05' });
  assert.deepEqual(parseSchoolDate(''), { ok: true, value: null });
  assert.deepEqual(parseSchoolDate(null), { ok: true, value: null });
  for (const bad of ['2026-02-30', '2026-13-01', '05/10/2026', 'demain', '1999-01-01', '2101-01-01', 20261005]) assert.equal(parseSchoolDate(bad).ok, false, String(bad));
});

test('autre route ou autre méthode : le gestionnaire passe la main', async () => {
  const { db } = seed();
  assert.equal((await call(db, 'GET', '/api/admin/school-years/1')).handled, false);
  assert.equal((await call(db, 'PATCH', '/api/admin/school-years')).handled, false);
  assert.equal((await call(db, 'PATCH', '/api/admin/classes/1')).handled, false);
});

test('modification des deux dates', async () => {
  const { raw, db } = seed();
  const r = await call(db, 'PATCH', '/api/admin/school-years/1', { body: { starts_on: '2026-09-28', ends_on: '2027-07-15' } });
  assert.equal(r.status, 200);
  const y = row(raw, 1);
  assert.deepEqual([y.starts_on, y.ends_on], ['2026-09-28', '2027-07-15']);
  assert.deepEqual([y.label, y.is_current, y.is_active], ['2026-2027', 1, 1]);
  assert.deepEqual(r.audits[0].details.before, { starts_on: '2026-10-05', ends_on: '2027-07-10' });
  assert.deepEqual(r.audits[0].details.after, { starts_on: '2026-09-28', ends_on: '2027-07-15' });
});

test('une seule date envoyée : l’autre reste inchangée', async () => {
  const { raw, db } = seed();
  await call(db, 'PATCH', '/api/admin/school-years/1', { body: { ends_on: '2027-08-01' } });
  assert.deepEqual([row(raw, 1).starts_on, row(raw, 1).ends_on], ['2026-10-05', '2027-08-01']);
});

test('effacer une date, et renseigner une année sans dates', async () => {
  const { raw, db } = seed();
  assert.equal((await call(db, 'PATCH', '/api/admin/school-years/1', { body: { starts_on: null, ends_on: '' } })).status, 200);
  assert.deepEqual([row(raw, 1).starts_on, row(raw, 1).ends_on], [null, null]);
  assert.equal((await call(db, 'PATCH', '/api/admin/school-years/2', { body: { starts_on: '2025-10-01', ends_on: '2026-07-01' } })).status, 200);
  assert.deepEqual([row(raw, 2).starts_on, row(raw, 2).ends_on], ['2025-10-01', '2026-07-01']);
});

test('fin avant ou égale au début : refusé, rien n’est modifié', async () => {
  const { raw, db } = seed();
  for (const body of [{ starts_on: '2027-08-01' }, { ends_on: '2026-10-05' }, { starts_on: '2026-12-01', ends_on: '2026-11-01' }]) {
    const r = await call(db, 'PATCH', '/api/admin/school-years/1', { body });
    assert.equal(r.status, 400); assert.equal(r.data.error, 'dates_incoherentes');
  }
  assert.deepEqual([row(raw, 1).starts_on, row(raw, 1).ends_on], ['2026-10-05', '2027-07-10']);
});

test('date invalide, corps vide, année inconnue, droits', async () => {
  const { raw, db } = seed();
  assert.equal((await call(db, 'PATCH', '/api/admin/school-years/1', { body: { starts_on: '2026-02-30' } })).data.error, 'date_invalide');
  assert.equal((await call(db, 'PATCH', '/api/admin/school-years/1', { body: {} })).status, 400);
  assert.equal((await call(db, 'PATCH', '/api/admin/school-years/99', { body: { starts_on: '2026-10-05' } })).status, 404);
  assert.equal((await call(db, 'PATCH', '/api/admin/school-years/1', { perms: ['classes.view'], body: { starts_on: '2026-09-01' } })).status, 403);
  assert.equal(row(raw, 1).starts_on, '2026-10-05');
});
