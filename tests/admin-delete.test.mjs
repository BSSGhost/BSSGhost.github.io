/* Suppression définitive : ordre des suppressions, tout-ou-rien, permissions, confirmation.
   Base SQLite en mémoire avec les mêmes clés étrangères (RESTRICT / CASCADE / SET NULL) que le schéma MySQL. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handleAdminDeletions } from '../backend/services/admin-delete.service.js';

const SCHEMA = `
PRAGMA foreign_keys=ON;
CREATE TABLE admin_users(id INTEGER PRIMARY KEY);
CREATE TABLE school_years(id INTEGER PRIMARY KEY, label TEXT);
CREATE TABLE classes(id INTEGER PRIMARY KEY, school_year_id INTEGER NOT NULL REFERENCES school_years(id) ON DELETE RESTRICT, name TEXT, UNIQUE(id,school_year_id));
CREATE TABLE students(id INTEGER PRIMARY KEY, first_name TEXT, last_name TEXT);
CREATE TABLE enrollments(id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  class_id INTEGER NOT NULL, school_year_id INTEGER NOT NULL, FOREIGN KEY(class_id,school_year_id) REFERENCES classes(id,school_year_id) ON DELETE RESTRICT);
CREATE TABLE teachers(id INTEGER PRIMARY KEY, full_name TEXT);
CREATE TABLE subjects(id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE terms(id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE class_subjects(id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT, term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE RESTRICT,
  teacher_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL, UNIQUE(id,term_id));
CREATE TABLE student_grades(id INTEGER PRIMARY KEY, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT,
  class_subject_id INTEGER NOT NULL, term_id INTEGER NOT NULL, updated_by_teacher_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL,
  FOREIGN KEY(class_subject_id,term_id) REFERENCES class_subjects(id,term_id) ON DELETE RESTRICT);
CREATE TABLE teacher_sessions(id INTEGER PRIMARY KEY, teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE);
CREATE TABLE teacher_class_access(id INTEGER PRIMARY KEY, teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT);
CREATE TABLE teacher_activity_logs(id INTEGER PRIMARY KEY, teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT);
CREATE TABLE timetables(id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL, school_year_id INTEGER NOT NULL,
  FOREIGN KEY(class_id,school_year_id) REFERENCES classes(id,school_year_id) ON DELETE RESTRICT);
CREATE TABLE timetable_sessions(id INTEGER PRIMARY KEY, timetable_id INTEGER NOT NULL REFERENCES timetables(id) ON DELETE CASCADE,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL, teacher_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL);
`;

function seed() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(SCHEMA);
  raw.exec(`
  INSERT INTO admin_users VALUES(1); INSERT INTO school_years VALUES(1,'2026-2027');
  INSERT INTO classes VALUES(1,1,'Tle S1'),(2,1,'3e A');
  INSERT INTO students VALUES(1,'Moussa','DIOP'),(2,'Awa','FALL'),(3,'Ibou','SY');
  INSERT INTO enrollments VALUES(1,1,1,1),(2,2,1,1),(3,3,2,1);
  INSERT INTO teachers VALUES(1,'M. Ba'),(2,'Mme Ndiaye');
  INSERT INTO subjects VALUES(1,'Mathématiques'),(2,'Français');
  INSERT INTO terms VALUES(1,'Semestre1');
  INSERT INTO class_subjects VALUES(1,1,1,1,1),(2,1,2,1,1),(3,2,1,1,2);
  INSERT INTO student_grades VALUES(1,1,1,1,1),(2,1,2,1,1),(3,2,1,1,1),(4,3,3,1,2);
  INSERT INTO teacher_sessions VALUES(1,1),(2,2);
  INSERT INTO teacher_class_access VALUES(1,1,1),(2,2,2);
  INSERT INTO teacher_activity_logs VALUES(1,1),(2,1),(3,2);
  INSERT INTO timetables VALUES(1,1,1);
  INSERT INTO timetable_sessions VALUES(1,1,1,1);`);
  const run = (sql, params = []) => {
    const stmt = raw.prepare(sql);
    if (/^\s*select/i.test(sql)) return [stmt.all(...params)];
    const info = stmt.run(...params);
    return [{ affectedRows: Number(info.changes) }];
  };
  const db = {
    execute: async (sql, params) => run(sql, params),
    getConnection: async () => ({
      execute: async (sql, params) => run(sql, params),
      beginTransaction: async () => raw.exec('BEGIN'), commit: async () => raw.exec('COMMIT'),
      rollback: async () => raw.exec('ROLLBACK'), release() {}
    })
  };
  return { raw, db };
}

async function call(db, method, path, { perms = ['students.delete','teachers.delete','classes.delete','subjects.delete'], body } = {}) {
  const out = { status: 0, data: null, audits: [] };
  const handled = await handleAdminDeletions({
    req: { method }, res: {}, url: new URL('http://x' + path), db, user: { id: 1 },
    can: (p) => perms.includes(p),
    json: (_res, status, data) => { out.status = status; out.data = data; },
    readJsonBody: async () => body ?? {},
    audit: async (_db, adminId, action, resource, _req, details) => out.audits.push({ adminId, action, resource, details })
  });
  return { handled, ...out };
}
const n = (raw, sql) => Number(raw.prepare(sql).get().n);

test('route non concernée : le gestionnaire passe la main', async () => {
  const { db } = seed();
  assert.equal((await call(db, 'GET', '/api/admin/students')).handled, false);
  assert.equal((await call(db, 'PATCH', '/api/admin/students/1')).handled, false);
  assert.equal((await call(db, 'GET', '/api/admin/students/1')).handled, false);
});

test('droits : sans la permission « .delete », rien n’est supprimé', async () => {
  const { raw, db } = seed();
  const r = await call(db, 'DELETE', '/api/admin/students/1', { perms: ['students.edit'], body: { confirm: true } });
  assert.equal(r.status, 403);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM students'), 3);
});

test('confirmation obligatoire côté serveur', async () => {
  const { raw, db } = seed();
  assert.equal((await call(db, 'DELETE', '/api/admin/classes/1', { body: {} })).status, 400);
  assert.equal((await call(db, 'DELETE', '/api/admin/classes/1', { body: { confirm: 'true' } })).status, 400);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM classes'), 2);
});

test('identifiant inconnu : 404, identifiant invalide : 400', async () => {
  const { db } = seed();
  assert.equal((await call(db, 'DELETE', '/api/admin/students/999', { body: { confirm: true } })).status, 404);
  assert.equal((await call(db, 'DELETE', '/api/admin/students/0', { body: { confirm: true } })).status, 400);
});

test('élève : supprimé avec ses inscriptions et ses notes, les autres élèves intacts', async () => {
  const { raw, db } = seed();
  const imp = await call(db, 'GET', '/api/admin/students/1/delete-impact');
  assert.deepEqual(imp.data.impact, { enrollments: 1, grades: 2 });
  const r = await call(db, 'DELETE', '/api/admin/students/1', { body: { confirm: true } });
  assert.equal(r.status, 200);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM students WHERE id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM enrollments WHERE student_id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM student_grades WHERE enrollment_id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM students'), 2);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM student_grades'), 2);
  assert.equal(r.audits[0].action, 'student_deleted');
  assert.equal(r.audits[0].details.name, 'Moussa DIOP');
});

test('professeur : supprimé, notes et matières conservées sans référence au professeur', async () => {
  const { raw, db } = seed();
  const r = await call(db, 'DELETE', '/api/admin/teachers/1', { body: { confirm: true } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.deleted, { assignments: 2, class_access: 1, activity_logs: 2 });
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM teachers WHERE id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM teacher_activity_logs WHERE teacher_id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM teacher_sessions WHERE teacher_id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM class_subjects'), 3);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM class_subjects WHERE teacher_id IS NULL'), 2);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM student_grades'), 4);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM student_grades WHERE updated_by_teacher_id IS NULL'), 3);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM teachers'), 1);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM teacher_activity_logs'), 1);
});

test('classe : supprimée avec inscriptions, notes, matières, accès et emplois du temps ; les élèves restent', async () => {
  const { raw, db } = seed();
  const imp = await call(db, 'GET', '/api/admin/classes/1/delete-impact');
  assert.deepEqual(imp.data.impact, { enrollments: 2, subjects: 2, grades: 3, timetables: 1, teacher_access: 1 });
  const r = await call(db, 'DELETE', '/api/admin/classes/1', { body: { confirm: true } });
  assert.equal(r.status, 200);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM classes WHERE id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM enrollments WHERE class_id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM class_subjects WHERE class_id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM timetables'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM timetable_sessions'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM students'), 3);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM classes'), 1);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM student_grades'), 1);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM teacher_class_access'), 1);
});

test('matière : supprimée avec ses affectations et ses notes ; emploi du temps conservé', async () => {
  const { raw, db } = seed();
  const imp = await call(db, 'GET', '/api/admin/subjects/1/delete-impact');
  assert.deepEqual(imp.data.impact, { assignments: 2, grades: 3 });
  const r = await call(db, 'DELETE', '/api/admin/subjects/1', { body: { confirm: true } });
  assert.equal(r.status, 200);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM subjects WHERE id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM class_subjects WHERE subject_id=1'), 0);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM student_grades'), 1);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM subjects'), 1);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM timetable_sessions WHERE subject_id IS NULL'), 1);
});

test('tout-ou-rien : en cas d’erreur en cours de route, rien n’est supprimé', async () => {
  const { raw, db } = seed();
  const failing = {
    ...db,
    getConnection: async () => {
      const conn = await db.getConnection();
      const exec = conn.execute;
      return { ...conn, execute: async (sql, p) => { if (/DELETE FROM classes/.test(sql)) throw new Error('panne'); return exec(sql, p); } };
    }
  };
  await assert.rejects(() => call(failing, 'DELETE', '/api/admin/classes/1', { body: { confirm: true } }), /panne/);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM classes'), 2);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM enrollments'), 3);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM student_grades'), 4);
  assert.equal(n(raw, 'SELECT COUNT(*) n FROM timetables'), 1);
});

test('intégrité : aucune clé étrangère orpheline après chaque suppression', async () => {
  for (const [entity, id] of [['students', 1], ['teachers', 1], ['classes', 1], ['subjects', 1]]) {
    const { raw, db } = seed();
    await call(db, 'DELETE', `/api/admin/${entity}/${id}`, { body: { confirm: true } });
    assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(), [], entity);
  }
});
