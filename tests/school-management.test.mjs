import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('le module scolaire conserve le contrôle pédagogique, le dossier et les soumissions de notes sans assiduité', async () => {
  const service = await read('backend/services/school-management.service.js');
  assert.doesNotMatch(service, /\/api\/admin\/attendance|student_attendance|attendance_date|status='ABSENT'/);
  assert.match(service, /\/api\/admin\/pedagogical-control/);
  assert.match(service, /\/api\/admin\/students\/' \+ ID \+ '\/dossier\$/);
  assert.match(service, /\/api\/admin\/grade-submissions/);
});

test('la réinitialisation exige le rôle principal, le mot de passe actuel et conserve les comptes administrateurs', async () => {
  const server = await read('server.js');
  assert.match(server, /\/api\/admin\/reset-school-data/);
  assert.match(server, /user\.role_name !== 'principal'/);
  assert.match(server, /passwordMatches\(password, adminRows\[0\]\.password_hash\)/);
  assert.match(server, /protectedTables = new Set\(\['admin_users', 'admin_sessions', 'roles', 'permissions', 'role_permissions'\]\)/);
  assert.match(server, /FOREIGN_KEY_CHECKS=0/);
});

test('le tableau de bord ne propose plus les absences et retards et conserve le contrôle pédagogique', async () => {
  const admin = await read('admin/js/app.js');
  assert.doesNotMatch(admin, /assiduite: \{|attendance-load|attendance-save|attendance-history|vAttendance|S\.ui\.attendance/);
  assert.match(admin, /controle: \{/);
  assert.match(admin, /function vControl\(\)/);
  assert.match(admin, /reset-school-data/);
});

test('la migration supprime la table d’assiduité et conserve la validation des notes', async () => {
  const sql = await read('database/migrations/school-management.sql');
  assert.match(sql, /DROP TABLE IF EXISTS student_attendance/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS grade_submissions/);
  assert.doesNotMatch(sql, /CREATE TABLE IF NOT EXISTS student_attendance/);
  assert.match(sql, /UNIQUE KEY uq_grade_submission_assignment_term/);
  const installer = await read('scripts/install-school-management.mjs');
  assert.match(installer, /DROP TABLE IF EXISTS student_attendance/);
  assert.match(installer, /student_attendance supprimée/);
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
