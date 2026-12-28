import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
const service = await readFile(new URL('../backend/services/academic-modules.service.js', import.meta.url), 'utf8');
const page = await readFile(new URL('../admin/academic.html', import.meta.url), 'utf8');
const script = await readFile(new URL('../admin/academic.js', import.meta.url), 'utf8');
const adminApp = await readFile(new URL('../admin/js/app.js', import.meta.url), 'utf8');
const teacherApp = await readFile(new URL('../prof.js', import.meta.url), 'utf8');

test('les modules examens et annonces sont raccordés aux routes admin et publiques', () => {
  assert.match(server, /handleAdminAcademicModules/);
  assert.ok(server.includes("/api/public/announcements"));
  assert.ok(server.includes("/api/public/exams"));
  assert.match(service, /handleTeacherAnnouncements/);
  assert.match(service, /school_exams/);
  assert.match(service, /school_announcements/);
  assert.match(service, /academic-dashboard/);
  assert.match(page, /Examens & compositions/);
  assert.match(page, /Annonces & notifications/);
  assert.ok(script.includes("/api/admin/exams"));
});


test('le calendrier scolaire est disponible pour les administrateurs et les professeurs', () => {
  assert.match(service, /school_calendar_events/);
  assert.match(service, /calendar-events/);
  assert.match(service, /handleTeacherCalendar/);
  assert.match(service, /handlePublicCalendar/);
  assert.ok(server.includes('/api/public/calendar'));
  assert.match(adminApp, /Calendrier scolaire/);
  assert.match(adminApp, /calendar-new/);
  assert.ok(teacherApp.includes('/api/teacher/calendar'));
  assert.match(service, /school_calendar_notifications/);
  assert.match(service, /dispatchCalendarNotifications/);
  assert.ok(service.includes('/api/admin/calendar-notifications'));
  assert.ok(service.includes('/api/teacher/calendar-notifications'));
  assert.ok(adminApp.includes('calendar-notification-read'));
  assert.ok(teacherApp.includes('data-calendar-read'));
});
