import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const admin = readFileSync(new URL('../admin/js/app.js', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
const pilotage = readFileSync(new URL('../backend/services/results-pilotage.service.js', import.meta.url), 'utf8');

test('création de matière : aucun coefficient, choix composition obligatoire', () => {
  const block = admin.slice(admin.indexOf('function subjectNew()'), admin.indexOf('/* ============================== VUE : Affectations'));
  assert.match(block, /Cette matière admet-elle une composition/);
  assert.match(block, /has_composition/);
  assert.doesNotMatch(block, /field\('Coefficient'/);
  assert.match(server, /INSERT INTO subjects \(name, coefficient, has_composition\) VALUES \(\?, 1\.00, \?\)/);
});

test('coefficient saisi et enregistré sur chaque affectation', () => {
  assert.match(admin, /Coefficient de cette affectation/);
  assert.match(admin, /coefficient: Number\(fd\.get\('coefficient'\)\)/);
  assert.match(server, /const coefficient=Number\(body\.coefficient\)/);
  assert.match(server, /class_subjects \(class_id,subject_id,term_id,teacher_id,coefficient,has_composition\)/);
  assert.match(server, /cs\.coefficient/);
  assert.match(pilotage, /cs\.coefficient AS coefficient/);
  assert.match(pilotage, /cs\.coefficient AS coefficient/);
});

test('composition synchronisée vers les affectations et l’espace professeur', () => {
  assert.match(server, /UPDATE class_subjects SET has_composition=\? WHERE subject_id=\?/);
  assert.match(server, /cs\.has_composition/);
  assert.match(server, /subjectDefinition\[0\]\?\.has_composition \?\? Boolean\(record\.composition\)/);
});

test('création professeur : copie, préparation e-mail et téléchargement PDF', () => {
  assert.match(admin, /Copier les identifiants/);
  assert.match(admin, /Préparer l’e-mail/);
  assert.match(admin, /mailto:/);
  assert.match(admin, /Télécharger le PDF/);
  assert.match(admin, /window\.jspdf\?\.jsPDF/);
  assert.match(server, /temporary_password: temporaryPassword/);
  assert.match(server, /passwordHash\(temporaryPassword\)/);
});

test('création élève : aucun champ matricule dans le formulaire', () => {
  const block = admin.slice(admin.indexOf('function studentNew()'), admin.indexOf('function studentEdit(id)'));
  assert.doesNotMatch(block, /input\('matricule'/);
  assert.doesNotMatch(block, /fd\.get\('matricule'\)/);
  assert.match(server, /Génération automatique du matricule/);
});

test('évolution des moyennes : libellés S1 et S2', () => {
  assert.match(admin, /item\.label\.replace\('Semestre','S'\)/);
});

test('PDF jsPDF chargé avant le module admin', () => {
  assert.match(html, /<script src="\/js\/jspdf\.umd\.min\.js"><\/script>/);
});
