/* SUNU MOYENNE — Modification des dates d'une année scolaire.
   Branché depuis server.js (authentification, permissions et contrôle d'origine déjà appliqués).

     PATCH /api/admin/school-years/:id    corps {"starts_on": "2026-10-05" | null, "ends_on": "2027-07-10" | null}

   Seules les dates de début et de fin sont modifiables : le libellé, l'année en cours et l'état
   (actif/inactif) ne changent pas. Une date absente du corps reste inchangée ; null ou "" l'efface. */

const ROUTE = /^\/api\/admin\/school-years\/(\d{1,18})$/;
const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

/* Accepte « AAAA-MM-JJ » (date réelle du calendrier) ; null ou "" efface la date. */
export function parseSchoolDate(value) {
  if (value === null || value === '') return { ok: true, value: null };
  const text = String(value).trim();
  if (!DATE_FORMAT.test(text)) return { ok: false };
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) return { ok: false };
  const year = Number(text.slice(0, 4));
  if (year < 2000 || year > 2100) return { ok: false };
  return { ok: true, value: text };
}

/* Valeur renvoyée par MySQL (objet Date ou texte) → « AAAA-MM-JJ ». */
const toIsoDay = (v) => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export async function handleAdminSchoolYearUpdate(h) {
  const { req, res, url, db, user, can, json, readJsonBody, audit } = h;
  const match = url.pathname.match(ROUTE);
  if (!match || req.method !== 'PATCH') return false;

  if (!can('settings.edit')) { json(res, 403, { error: 'droits_insuffisants' }); return true; }
  const id = Number(match[1]);
  if (!Number.isSafeInteger(id) || id < 1) { json(res, 400, { error: 'identifiant_invalide' }); return true; }

  const body = await readJsonBody(req);
  const hasStart = Object.prototype.hasOwnProperty.call(body || {}, 'starts_on');
  const hasEnd = Object.prototype.hasOwnProperty.call(body || {}, 'ends_on');
  if (!hasStart && !hasEnd) { json(res, 400, { error: 'donnees_invalides', message: 'Aucune date à modifier.' }); return true; }

  const [rows] = await db.execute('SELECT id,label,starts_on,ends_on FROM school_years WHERE id=? LIMIT 1', [id]);
  if (!rows.length) { json(res, 404, { error: 'annee_introuvable' }); return true; }

  const start = hasStart ? parseSchoolDate(body.starts_on) : { ok: true, value: toIsoDay(rows[0].starts_on) };
  const end = hasEnd ? parseSchoolDate(body.ends_on) : { ok: true, value: toIsoDay(rows[0].ends_on) };
  if (!start.ok || !end.ok) {
    json(res, 400, { error: 'date_invalide', message: 'Date invalide : utilisez une date réelle au format JJ/MM/AAAA.' });
    return true;
  }
  if (start.value && end.value && end.value <= start.value) {
    json(res, 400, { error: 'dates_incoherentes', message: 'La date de fin doit être postérieure à la date de début.' });
    return true;
  }

  await db.execute('UPDATE school_years SET starts_on=?,ends_on=? WHERE id=?', [start.value, end.value, id]);
  await audit(db, user.id, 'school_year_updated', 'school_year', req, {
    school_year_id: id, label: rows[0].label,
    before: { starts_on: toIsoDay(rows[0].starts_on), ends_on: toIsoDay(rows[0].ends_on) },
    after: { starts_on: start.value, ends_on: end.value }
  });
  json(res, 200, { ok: true, starts_on: start.value, ends_on: end.value });
  return true;
}
