import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('le module scolaire expose les routes sécurisées d’assiduité et de dossier', async () => {
  const service = await read('backend/services/school-management.service.js');
  assert.match(service, /\/api\/admin\/attendance/);
  assert.match(service, /\/api\/admin\/pedagogical-control/);
  assert.match(service, /\/dossier\$/);
  assert.match(service, /students\.view/);
  assert.match(service, /students\.edit/);
  assert.match(service, /ON DUPLICATE KEY UPDATE status=VALUES\(status\)/);
});

test('la recherche historique ne reconstruit pas le formulaire de saisie des appels', async () => {
  const admin = await read('admin/js/app.js');
  assert.match(admin, /id="attendance-history-results">\$\{renderAttendanceHistory\(f\.history\.data\)\}/);
  assert.match(admin, /results\.innerHTML=renderAttendanceHistory\(f\.data\)/);
  assert.doesNotMatch(admin, /f\.data=await api\('\/api\/admin\/attendance\/history\?'\+params\.toString\(\)\); renderRoute\(false\);/);
});

test('l’enregistrement d’un appel synchronise le registre affiché avant le rechargement de la vue', async () => {
  const admin = await read('admin/js/app.js');
  assert.match(admin, /const savedById=new Map\(records\.map\(r=>\[String\(r\.enrollment_id\),r\]\)\)/);
  assert.match(admin, /f\.students=f\.students\.map\(s=>\{/);
  assert.match(admin, /status:saved\.status,reason:saved\.reason/);
  assert.ok(admin.indexOf('await api(\'/api/admin/attendance\'') < admin.indexOf('const savedById=new Map'));
});

test('les notes sont soumises par le professeur puis validées par un administrateur', async () => {
  const service = await read('backend/services/school-management.service.js');
  const server = await read('server.js');
  const teacherUi = await read('prof.js');
  const adminUi = await read('admin/js/app.js');
  assert.match(service, /\/api\/teacher\/grade-submissions/);
  assert.match(service, /\/api\/admin\/grade-submissions/);
  assert.match(service, /notes_incompletes/);
  assert.match(server, /handleTeacherSchoolManagement/);
  assert.match(server, /handleAdminSchoolManagement/);
  assert.match(server, /notes_soumises/);
  assert.match(teacherUi, /submitActiveGrades/);
  assert.match(adminUi, /grade-review/);
});

test('la migration est additive et crée uniquement les deux tables du module', async () => {
  const sql = await read('database/migrations/school-management.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS student_attendance/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS grade_submissions/);
  assert.doesNotMatch(sql, /DROP TABLE|TRUNCATE TABLE|DELETE FROM/i);
  assert.match(sql, /UNIQUE KEY uq_attendance_enrollment_date/);
  assert.match(sql, /UNIQUE KEY uq_grade_submission_assignment_term/);
});

test('les écrans administrateur et professeur sont reliés aux nouveaux modules', async () => {
  const admin = await read('admin/js/app.js');
  const html = await read('index.html');
  const pkg = JSON.parse(await read('package.json'));
  assert.match(admin, /assiduite: \{/);
  assert.match(admin, /controle: \{/);
  assert.match(admin, /function studentDossier/);
  assert.match(html, /prof-submit-grades-btn/);
  assert.equal(pkg.scripts['install-school-management'], 'node scripts/install-school-management.mjs');
});
