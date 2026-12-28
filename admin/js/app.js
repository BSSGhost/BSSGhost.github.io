/* SUNU MOYENNE — Administration (interface premium)
   Toute la donnée provient des API /api/admin/* existantes. Aucune donnée fictive.
   Les permissions sont appliquées côté interface ET côté serveur (le serveur reste l'autorité). */
import { icon } from './icons.js';
import { createTimetables } from './timetables.js';
import { $, esc, norm, debounce, initials, fmtDate, fmtDateTime, relTime, badge, statusBadge, empty, skeleton, paginate, pager, toast, modal, confirmDialog, formModal, field, input, select, barChart } from './ui.js';
import { showAdminBulletin, downloadClassBulletins } from './bulletin.js';
import { StudentsImportWizard } from './students.import.js';

/* ============================== État & API ============================== */
const S = { user: null, loaded: false, route: 'accueil', lastBackup: null,
  ui: {
    students: { q: '', cls: '', year: '', status: '', page: 1 },
    teachers: { q: '', status: '', page: 1 },
    classes: { q: '', year: '', status: '', page: 1 },
    subjects: { q: '', status: '', page: 1 },
    assignments: { cls: '', term: '', page: 1 },
    results: { cls: '', term: '', data: null, page: 1, year: '', period: 'annual', series: '', threshold: '', search: '', sort: 'desc' },
    bulletins: { classId: '', termId: '', data: null },
    logs: { q: '', actor: '', type: '', page: 1 },
    control: { yearId: '', loadedFor: '', data: null },
    calendar: { month: new Date().toISOString().slice(0, 7), selected: '' }
  } };
const D = {};
const can = (p) => S.user?.permissions?.includes(p) || false;
const isPrincipal = () => S.user?.role_name === 'principal';
const roleLabel = (r) => (r === 'principal' ? 'Administrateur principal' : 'Administrateur pédagogique');

async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  let data = {}; try { data = await response.json(); } catch {}
  if (!response.ok) {
    if (response.status === 401 && S.user && !/\/api\/admin\/(login|me)$/.test(path)) sessionExpired();
    const error = new Error(data.message || data.error || `Erreur ${response.status}`); error.code = data.error; throw error;
  }
  return data;
}
function show(id) { ['login', 'change', 'dashboard'].forEach((key) => $(key).classList.toggle('hidden', key !== id)); document.body.classList.toggle('is-app', id === 'dashboard'); }
function sessionExpired() { S.user = null; show('login'); toast('Votre session a expiré. Veuillez vous reconnecter.', 'info'); }

const LOADERS = {
  overview: { ok: () => true, url: '/api/admin/overview', pick: (d) => d.stats },
  years: { ok: () => can('classes.view') || can('reports.view') || can('grades.view'), url: '/api/admin/school-years', pick: (d) => d.school_years },
  classes: { ok: () => can('classes.view') || can('reports.view') || can('grades.view') || can('grades.edit'), url: '/api/admin/classes', pick: (d) => d.classes },
  students: { ok: () => can('students.view'), url: '/api/admin/students', pick: (d) => d.students },
  teachers: { ok: () => can('teachers.view'), url: '/api/admin/teachers', pick: (d) => d.teachers },
  subjects: { ok: () => can('subjects.view'), url: '/api/admin/subjects', pick: (d) => d.subjects },
  terms: { ok: () => can('subjects.view') || can('reports.view') || can('grades.view'), url: '/api/admin/terms', pick: (d) => d.terms },
  assignments: { ok: () => can('subjects.view'), url: '/api/admin/class-subjects', pick: (d) => d.assignments },
  users: { ok: () => isPrincipal(), url: '/api/admin/users', pick: (d) => { D.creatableRoles = Array.isArray(d.creatable_roles) ? d.creatable_roles : ['pedagogical']; return d.users; } },
  logs: { ok: () => isPrincipal(), url: '/api/admin/audit/logs', pick: (d) => d.logs },
  announcements: { ok: () => isPrincipal() || can('settings.edit') || can('grades.edit'), url: '/api/admin/announcements', pick: (d) => d.announcements },
  calendar: { ok: () => isPrincipal() || can('settings.edit') || can('grades.edit'), url: '/api/admin/calendar-events', pick: (d) => d.events },
  calendarNotifications: { ok: () => true, url: '/api/admin/calendar-notifications', pick: (d) => d.notifications }
};
async function loadAll() {
  const keys = Object.keys(LOADERS).filter((k) => LOADERS[k].ok());
  const res = await Promise.allSettled(keys.map(async (k) => { D[k] = LOADERS[k].pick(await api(LOADERS[k].url)); }));
  S.loaded = true;
  const failed = res.filter((r) => r.status === 'rejected');
  if (failed.length) toast('Certaines données n’ont pas pu être chargées. Vérifiez les permissions et le schéma MySQL.', 'error');
}
async function mutate(fn, successMsg) { await fn(); await loadAll(); renderRoute(false); if (successMsg) toast(successMsg); }

/* ============================== Navigation ============================== */
const ROUTES = {
  accueil: { title: 'Vue générale', icon: 'layout-dashboard', group: 'PRINCIPAL', show: () => true, render: vOverview },
  annees: { title: 'Années scolaires', icon: 'calendar-days', group: 'GESTION SCOLAIRE', show: () => can('settings.edit') || can('classes.view'), render: vYears },
  eleves: { title: 'Élèves', icon: 'graduation-cap', group: 'GESTION SCOLAIRE', show: () => can('students.view'), render: vStudents, list: lStudents },
  controle: { title: 'Contrôle pédagogique', icon: 'clipboard-check', group: 'GESTION PÉDAGOGIQUE', show: () => can('grades.view') || can('reports.view'), render: vControl },
  professeurs: { title: 'Professeurs', icon: 'presentation', group: 'GESTION SCOLAIRE', show: () => can('teachers.view'), render: vTeachers, list: lTeachers },
  classes: { title: 'Classes', icon: 'school', group: 'GESTION SCOLAIRE', show: () => can('classes.view'), render: vClasses, list: lClasses },
  matieres: { title: 'Matières', icon: 'book-open', group: 'GESTION PÉDAGOGIQUE', show: () => can('subjects.view'), render: vSubjects, list: lSubjects },
  affectations: { title: 'Affectations', icon: 'link', group: 'GESTION PÉDAGOGIQUE', show: () => can('subjects.view'), render: vAssignments, list: lAssignments },
  emplois: { title: 'Emplois du temps', icon: 'clock', group: 'GESTION PÉDAGOGIQUE', show: () => can('timetable.view') || can('timetable.create') || can('timetable.upload'), render: () => TT.render() },
  bulletins: { title: 'Bulletins scolaires', icon: 'file-text', group: 'GESTION PÉDAGOGIQUE', show: () => can('reports.view') || can('reports.generate') || can('grades.view'), render: vBulletins },
  annonces: { title: 'Annonces & notifications', icon: 'bell', group: 'GESTION SCOLAIRE', show: () => isPrincipal() || can('settings.edit') || can('grades.edit'), render: vAnnouncements },
  calendrier: { title: 'Calendrier scolaire', icon: 'calendar-days', group: 'GESTION SCOLAIRE', show: () => isPrincipal() || can('settings.edit') || can('grades.edit'), render: vCalendar },
  notifications: { title: 'Notifications', icon: 'bell', group: 'GESTION SCOLAIRE', show: () => true, render: vCalendarNotifications },
  resultats: { title: 'Résultats & Statistiques', icon: 'bar-chart', group: 'GESTION PÉDAGOGIQUE', show: () => can('reports.view') || can('grades.view'), render: vResults, list: lResults },
  administrateurs: { title: 'Administrateurs', icon: 'shield-check', group: 'ADMINISTRATION', show: isPrincipal, render: vAdmins },
  identifiants: { title: 'Gestion des identifiants', icon: 'key-round', group: 'ADMINISTRATION', show: isPrincipal, render: vCredentials },
  journal: { title: 'Journal d’activité', icon: 'scroll-text', group: 'ADMINISTRATION', show: isPrincipal, render: vLogs, list: lLogs },
  sauvegardes: { title: 'Sauvegardes', icon: 'database', group: 'ADMINISTRATION', show: isPrincipal, render: vBackups },
  compte: { title: 'Mon compte', icon: 'circle-user', group: 'COMPTE', show: () => true, render: vAccount }
};
const GROUPS = ['PRINCIPAL', 'GESTION SCOLAIRE', 'GESTION PÉDAGOGIQUE', 'ADMINISTRATION', 'COMPTE'];

function buildNav() {
  $('nav').innerHTML = GROUPS.map((g) => {
    const items = Object.entries(ROUTES).filter(([, r]) => r.group === g && r.show());
    if (!items.length) return '';
    return `<div class="ui-nav-group"><p class="ui-nav-label">${g}</p>${items.map(([k, r]) => { const unread = k === 'notifications' ? (D.calendarNotifications || []).filter((n) => !n.read_at).length : 0; return `<a class="ui-nav-item" href="#/${k}" data-route="${k}" title="${esc(r.title)}">${icon(r.icon)}<span>${esc(r.title)}</span>${unread ? `<b class="ui-nav-count">${unread > 99 ? '99+' : unread}</b>` : ''}</a>`; }).join('')}${g === 'COMPTE' ? `<button type="button" class="ui-nav-item" data-act="logout" title="Déconnexion">${icon('log-out')}<span>Déconnexion</span></button>` : ''}</div>`;
  }).join('');
}
function currentRouteName() { const n = location.hash.replace(/^#\/?/, '').split('?')[0] || 'accueil'; return ROUTES[n]?.show() ? n : 'accueil'; }
function go(name) { const target = `#/${name}`; if (location.hash === target) renderRoute(); else location.hash = target; }
function renderRoute(animate = true) {
  if (!S.user) return;
  const name = currentRouteName(); const r = ROUTES[name]; S.route = name;
  const view = $('view'); const scroll = window.scrollY;
  view.innerHTML = r.render();
  if (name === 'resultats' && S.loaded) runResults();
  if (name === 'controle' && S.loaded) { const f=S.ui.control; const yearId=f.yearId || cur()?.id; if(yearId && f.loadedFor!==String(yearId)) loadControl(yearId); }
  if (animate) { view.classList.remove('is-entering'); void view.offsetWidth; view.classList.add('is-entering'); window.scrollTo(0, 0); }
  else window.scrollTo(0, scroll);
  document.querySelectorAll('.ui-nav-item[data-route]').forEach((a) => a.classList.toggle('is-active', a.dataset.route === name));
  $('crumb').textContent = r.title; document.title = `${r.title} — SUNU MOYENNE`;
  document.body.classList.remove('sb-open'); renderBell();
}
function refreshList() { const r = ROUTES[S.route]; if (r?.list) $('list').innerHTML = r.list(); }

/* ============================== Helpers de vues ============================== */
const need = (fn) => (S.loaded ? fn() : skeleton(5));
const pageHead = (title, sub, actions = '') => `<header class="ui-page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div><div class="ui-page-actions">${actions}</div></header>`;
const btn = (label, act, ic, cls = 'primary', data = '') => `<button type="button" class="ui-btn ui-btn--${cls}" data-act="${act}" ${data}>${ic ? icon(ic) : ''}<span>${esc(label)}</span></button>`;
const menu = (items) => `<div class="ui-menu"><button type="button" class="ui-icon-btn" data-act="menu" aria-label="Actions" aria-haspopup="true">${icon('ellipsis')}</button><div class="ui-menu-list" role="menu">${items.filter(Boolean).map((i) => `<button type="button" role="menuitem" class="ui-menu-item ${i.danger ? 'is-danger' : ''}" data-act="${i.act}" ${Object.entries(i.data || {}).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${icon(i.icon)}<span>${esc(i.label)}</span></button>`).join('')}</div></div>`;
const TT = createTimetables({ api, can, pageHead, btn, menu, rerender: () => renderRoute(false) });
function filterBar(view, selects = []) {
  const f = S.ui[view];
  return `<div class="ui-filters"><label class="ui-search">${icon('search')}<input type="search" data-filter="${view}.q" value="${esc(f.q)}" placeholder="Rechercher…" aria-label="Rechercher"></label>${selects.map((s) => `<select class="ui-input ui-filter-select" data-filter="${view}.${s.key}" aria-label="${esc(s.label)}">${[{ value: '', label: s.all }, ...s.options].map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(f[s.key]) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`).join('')}</div>`;
}
const STATUS_OPTS = [{ value: 'active', label: 'Actifs' }, { value: 'inactive', label: 'Inactifs' }];
const byStatus = (rows, st) => (st === 'active' ? rows.filter((r) => r.is_active) : st === 'inactive' ? rows.filter((r) => !r.is_active) : rows);
const cur = () => (D.years || []).find((y) => y.is_current);
const activeClasses = () => (D.classes || []).filter((c) => c.is_active);
const classLabel = (c) => `${c.name} — ${c.school_year}`;
const GENDER = { M: 'Garçon', F: 'Fille', OTHER: 'Autre', UNSPECIFIED: 'Non précisé' };

/* ============================== Alertes ============================== */
function computeAlerts() {
  const a = [];
  if (D.years && !cur()) a.push({ tone: 'orange', ic: 'calendar-days', title: 'Aucune année scolaire en cours', text: 'Définissez une année en cours pour inscrire des élèves.', route: 'annees' });
  const pending = (D.teachers || []).filter((t) => t.is_active && t.must_change_password).length;
  if (pending) a.push({ tone: 'blue', ic: 'key-round', title: `${pending} compte${pending > 1 ? 's' : ''} professeur à finaliser`, text: 'Mot de passe temporaire non encore changé.', route: 'professeurs' });
  const noStudents = activeClasses().filter((c) => Number(c.student_count) === 0).length;
  if (noStudents) a.push({ tone: 'orange', ic: 'school', title: `${noStudents} classe${noStudents > 1 ? 's' : ''} sans élève`, text: 'Aucune inscription active dans ces classes.', route: 'classes' });
  const noTeacher = (D.assignments || []).filter((x) => !x.teacher_name).length;
  if (noTeacher) a.push({ tone: 'orange', ic: 'link', title: `${noTeacher} affectation${noTeacher > 1 ? 's' : ''} sans professeur`, text: 'Attribuez un professeur pour permettre la saisie des notes.', route: 'affectations' });
  const noClass = (D.students || []).filter((s) => s.is_active && !s.class_id).length;
  if (noClass) a.push({ tone: 'red', ic: 'graduation-cap', title: `${noClass} élève${noClass > 1 ? 's' : ''} sans classe`, text: 'Ces élèves actifs n’ont pas d’inscription active.', route: 'eleves' });
  return a.filter((x) => ROUTES[x.route]?.show());
}
function renderBell() {
  const alerts = computeAlerts();
  $('bell-count').textContent = alerts.length; $('bell-count').classList.toggle('hidden', !alerts.length);
  $('bell-list').innerHTML = alerts.length ? alerts.map((x) => `<button type="button" class="ui-alert ui-alert--${x.tone}" data-act="goto" data-route-name="${x.route}">${icon(x.ic)}<span><strong>${esc(x.title)}</strong><small>${esc(x.text)}</small></span></button>`).join('') : `<p class="ui-pop-empty">${icon('circle-check')}Aucune alerte pour le moment.</p>`;
}

/* ============================== Journal : libellés ============================== */
const ACTIONS = {
  login: ['Connexion', 'key-round', 'connexion'], password_changed: ['Mot de passe modifié', 'lock', 'securite', true],
  school_year_created: ['Année scolaire créée', 'calendar-days', 'creation', true], class_created: ['Classe créée', 'school', 'creation'], school_year_updated: ['Dates de l’année scolaire modifiées', 'calendar-days', 'modification'], class_updated: ['Classe modifiée', 'school', 'modification'],
  student_created: ['Élève ajouté', 'user-plus', 'creation'], students_imported: ['Importation groupée d’élèves', 'users', 'creation', true], student_updated: ['Fiche élève modifiée', 'graduation-cap', 'modification'],
  teacher_created: ['Compte professeur créé', 'presentation', 'creation', true], teacher_updated: ['Professeur modifié', 'presentation', 'modification'],
  grades_submitted: ['Notes soumises à validation', 'send', 'creation'], grades_approved: ['Notes validées', 'shield-check', 'modification', true], grades_rejected: ['Notes renvoyées à corriger', 'alert-circle', 'modification', true],
  subject_created: ['Matière créée', 'book-open', 'creation'], subject_updated: ['Matière modifiée', 'book-open', 'modification'], class_subject_assigned: ['Affectation enregistrée', 'link', 'creation'],
  timetable_created: ['Emploi du temps créé', 'clock', 'creation'], timetable_imported: ['Emploi du temps importé', 'upload', 'creation'], timetable_updated: ['Emploi du temps modifié', 'clock', 'modification'],
  timetable_document_replaced: ['Document d’emploi du temps remplacé', 'upload', 'modification'], timetable_published: ['Emploi du temps publié', 'send', 'modification'], timetable_unpublished: ['Emploi du temps dépublié', 'clock', 'modification'],
  timetable_archived: ['Emploi du temps archivé', 'archive', 'modification'], timetable_deleted: ['Emploi du temps supprimé', 'trash', 'modification']
};
function describe(log) {
  const base = ACTIONS[log.action] || [String(log.action || 'Action').replace(/_/g, ' '), 'activity', 'autre'];
  let d = log.details; try { if (typeof d === 'string') d = JSON.parse(d); } catch { d = null; }
  let label = base[0]; let important = Boolean(base[3]);
  if (d && d.is_active === false) { label += ' (désactivation)'; important = true; } else if (d && d.is_active === true) label += ' (réactivation)';
  return { label, icon: base[1], cat: base[2], important };
}


function vControl() {
  const f=S.ui.control, years=D.years||[], selected=f.yearId||String(cur()?.id||'');
  const d=f.data||{}, items=d.items||[], submissions=d.submissions||[];
  return pageHead('Contrôle pédagogique','Suivi de la saisie des notes et validation des résultats.')+
    `<section class="ui-card"><form class="ui-filters" data-control-form><label class="ui-field"><span class="ui-label">Année scolaire</span><select class="ui-input" name="year_id">${years.map(y=>`<option value="${y.id}" ${String(y.id)===String(selected)?'selected':''}>${esc(y.label)}</option>`).join('')}</select></label><button class="ui-btn ui-btn--primary" type="button" data-act="control-load">${icon('refresh-cw')}<span>Actualiser</span></button></form>
    <div class="ui-kpis"><article class="ui-kpi"><span>Affectations</span><strong>${d.summary?.assignments??'—'}</strong></article><article class="ui-kpi"><span>Saisies complètes</span><strong>${d.summary?.complete??'—'}</strong></article><article class="ui-kpi"><span>Notes manquantes</span><strong>${d.summary?.missing??'—'}</strong></article></div></section>
    <section class="ui-card"><h2>État des saisies par classe et matière</h2>${items.length?`<div class="ui-table-card"><table class="ui-table"><thead><tr><th>Classe</th><th>Matière</th><th>Semestre</th><th>Professeur</th><th>Notes complètes</th><th>Validation</th></tr></thead><tbody>${items.map(x=>`<tr><td>${esc(x.class_name)}</td><td><strong>${esc(x.subject_name)}</strong></td><td>${esc(x.term_name)}</td><td>${esc(x.teacher_name||'Non attribué')}</td><td>${x.completed}/${x.enrolled} ${x.missing?badge(x.missing+' manquante(s)','orange'):badge('Complet','green')}</td><td>${badge(x.submission_status==='APPROVED'?'Validé':x.submission_status==='SUBMITTED'?'À valider':x.submission_status==='REJECTED'?'À corriger':'Non soumis',x.submission_status==='APPROVED'?'green':x.submission_status==='SUBMITTED'?'blue':x.submission_status==='REJECTED'?'orange':'neutral')}</td></tr>`).join('')}</tbody></table></div>`:'<p class="ui-card-sub">Sélectionnez une année scolaire pour charger le contrôle pédagogique.</p>'}</section>
    <section class="ui-card"><h2>Soumissions des enseignants</h2>${submissions.length?`<div class="ui-table-card"><table class="ui-table"><thead><tr><th>Classe / matière</th><th>Enseignant</th><th>Semestre</th><th>Soumise le</th><th>État</th><th>Décision</th></tr></thead><tbody>${submissions.map(x=>`<tr><td><strong>${esc(x.class_name)} · ${esc(x.subject_name)}</strong><small>${esc(x.school_year)}</small></td><td>${esc(x.teacher_name)}</td><td>${esc(x.term_name)}</td><td>${esc(fmtDateTime(x.submitted_at))}</td><td>${badge(x.status==='APPROVED'?'Validée':x.status==='REJECTED'?'À corriger':'En attente',x.status==='APPROVED'?'green':x.status==='REJECTED'?'orange':'blue')}</td><td>${x.status==='SUBMITTED'?`<button class="ui-btn ui-btn--primary" data-act="grade-review" data-id="${x.id}" data-status="APPROVED">Valider</button> <button class="ui-btn ui-btn--ghost" data-act="grade-review" data-id="${x.id}" data-status="REJECTED">Renvoyer</button>`:esc(x.review_note||'—')}</td></tr>`).join('')}</tbody></table></div>`:'<p class="ui-card-sub">Aucune soumission reçue pour le moment.</p>'}</section>`;
}
async function loadControl(yearId) {
  if(!yearId)return;
  const f=S.ui.control; f.yearId=String(yearId);
  try {
    const [control,subs]=await Promise.all([api(`/api/admin/pedagogical-control?year_id=${encodeURIComponent(yearId)}`),api('/api/admin/grade-submissions')]);
    f.data={...control,submissions:subs.submissions||[]}; f.loadedFor=String(yearId); renderRoute(false);
  } catch(e){toast(e.message||'Impossible de charger le contrôle pédagogique.','error');}
}
async function reviewGradeSubmission(id,status) {
  let note='';
  if(status==='REJECTED'){note=window.prompt('Indique le motif du retour à corriger :')||'';if(!note.trim())return;}
  await api(`/api/admin/grade-submissions/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify({status,review_note:note})});
  S.ui.control.loadedFor=''; await loadControl(S.ui.control.yearId||cur()?.id); toast(status==='APPROVED'?'Notes validées.':'Notes renvoyées à l’enseignant.');
}
async function studentDossier(id) {
  try {
    const d=await api(`/api/admin/students/${encodeURIComponent(id)}/dossier`), s=d.student;
    const years=(d.enrollments||[]).map(x=>`<tr><td>${esc(x.school_year)}</td><td>${esc(x.class_name)}</td><td>${esc(x.status)}</td><td>${esc(fmtDate(x.enrolled_at))}</td></tr>`).join('');
    const grades=(d.grades||[]).map(x=>`<tr><td>${esc(x.school_year)}</td><td>${esc(x.term_name)}</td><td>${esc(x.subject_name)}</td><td>${esc(x.devoir1??'—')}</td><td>${esc(x.devoir2??'—')}</td><td>${esc(x.has_composition?x.composition??'—':'Sans composition')}</td></tr>`).join('');
    modal({title:`Dossier scolaire · ${s.first_name} ${s.last_name}`,size:'lg',body:`<section class="ui-card"><h3>Informations personnelles</h3><p>${esc(s.first_name)} ${esc(s.last_name)} · ${esc(s.gender||'')}</p><p>Naissance : ${esc(fmtDate(s.birth_date))} · Responsable : ${esc(s.guardian_name||'—')} · Téléphone : ${esc(s.guardian_phone||'—')}</p></section><section class="ui-card"><h3>Parcours scolaire</h3><div class="ui-table-card"><table class="ui-table"><thead><tr><th>Année</th><th>Classe</th><th>Statut</th><th>Inscription</th></tr></thead><tbody>${years||'<tr><td colspan="4">Aucun historique.</td></tr>'}</tbody></table></div></section><section class="ui-card"><h3>Historique des notes</h3><div class="ui-table-card"><table class="ui-table"><thead><tr><th>Année</th><th>Semestre</th><th>Matière</th><th>Devoir 1</th><th>Devoir 2</th><th>Composition</th></tr></thead><tbody>${grades||'<tr><td colspan="6">Aucune note enregistrée.</td></tr>'}</tbody></table></div>`});
  } catch(e){toast(e.message||'Impossible de charger le dossier scolaire.','error');}
}

/* ============================== VUE : Accueil ============================== */
function vOverview() {
  const first = String(S.user.full_name || '').split(/\s+/)[0] || '';
  const hello = new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir';
  const date = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const head = `<section class="ui-hero"><div><p class="ui-eyebrow">${esc(date.charAt(0).toUpperCase() + date.slice(1))}</p><h1>${hello}, ${esc(first)}</h1><p>${esc(roleLabel(S.user.role_name))} · ${esc(S.user.email || '')}</p></div></section>`;
  return head + need(() => {
    const st = D.overview || {}; const y = cur(); const ac = activeClasses();
    const subj = D.subjects ? D.subjects.filter((s) => s.is_active).length : null;
    const pending = D.teachers ? D.teachers.filter((t) => t.is_active && t.must_change_password).length : null;
    const avg = ac.length ? Math.round(ac.reduce((n, c) => n + Number(c.student_count), 0) / ac.length) : null;
    const v = (x) => (x === undefined || x === null ? '—' : x);
    const cards = [
      { ic: 'graduation-cap', label: 'Élèves', val: v(st.students), sub: avg !== null ? `≈ ${avg} élèves par classe` : 'Élèves actifs', route: 'eleves' },
      { ic: 'presentation', label: 'Professeurs', val: v(st.teachers), sub: pending === null ? 'Comptes actifs' : pending ? `${pending} à finaliser` : 'Tous les comptes configurés', route: 'professeurs' },
      { ic: 'school', label: 'Classes', val: v(st.classes), sub: D.years ? `Année ${y ? y.label : 'non définie'}` : 'Classes actives', route: 'classes' },
      { ic: 'book-open', label: 'Matières', val: v(subj), sub: D.assignments ? `${D.assignments.length} affectation${D.assignments.length > 1 ? 's' : ''}` : 'Matières actives', route: 'matieres' },
      { ic: 'calendar-days', label: 'Année scolaire active', val: y ? y.label : D.years ? 'Aucune' : v(st.school_years), small: true, sub: y ? `${fmtDate(y.starts_on)} → ${fmtDate(y.ends_on)}` : D.years ? 'Aucune année en cours' : 'Années actives', route: 'annees' }
    ].map((c, i) => `<${ROUTES[c.route].show() ? `a href="#/${c.route}"` : 'div'} class="ui-stat" style="--d:${i * 60}ms"><span class="ui-stat-ic">${icon(c.ic)}</span><span class="ui-stat-label">${c.label}</span><strong class="ui-stat-val ${c.small ? 'is-small' : ''}">${esc(c.val)}</strong><span class="ui-stat-sub">${esc(c.sub)}</span></${ROUTES[c.route].show() ? 'a' : 'div'}>`).join('');

    const byYear = {}; (D.classes || []).forEach((c) => { byYear[c.school_year] = (byYear[c.school_year] || 0) + Number(c.student_count); });
    const years = Object.keys(byYear).sort();
    const chart = !D.classes ? empty('bar-chart', 'Données indisponibles', 'Vos droits ne permettent pas de consulter les classes.')
      : years.length ? barChart(years.map((l) => ({ label: l, value: byYear[l] }))) + (years.length < 2 ? '<p class="ui-hint">Une seule année enregistrée : l’évolution apparaîtra avec les prochaines années scolaires.</p>' : '')
      : empty('bar-chart', 'Aucun effectif', 'Les effectifs apparaîtront dès que des élèves seront inscrits.');

    const pool = (y ? ac.filter((c) => c.school_year_id === y.id) : ac).sort((a, b) => b.student_count - a.student_count).slice(0, 8);
    const maxC = Math.max(1, ...pool.map((c) => Number(c.student_count)));
    const dist = !D.classes ? empty('school', 'Données indisponibles') : pool.length ? `<ul class="ui-dist">${pool.map((c) => `<li><span class="ui-dist-name">${esc(c.name)}</span><span class="ui-dist-bar"><i style="width:${Math.round((Number(c.student_count) / maxC) * 100)}%"></i></span><b>${esc(c.student_count)}</b></li>`).join('')}</ul>` : empty('school', 'Aucune classe active', 'Créez une classe pour voir la répartition.');

    const acts = !isPrincipal() ? empty('scroll-text', 'Journal réservé', 'Le journal d’activité est réservé à l’administrateur principal.')
      : D.logs?.length ? `<ul class="ui-feed">${D.logs.slice(0, 6).map((l) => { const d = describe(l); return `<li>${`<span class="ui-feed-ic">${icon(d.icon)}</span>`}<div><strong>${esc(d.label)}</strong><small>${esc(l.admin_name || 'Compte supprimé')} · ${esc(relTime(l.created_at))}</small></div></li>`; }).join('')}</ul>` : empty('scroll-text', 'Aucune activité récente');
    const alerts = computeAlerts();
    const alertsHtml = alerts.length ? alerts.map((x) => `<button type="button" class="ui-alert ui-alert--${x.tone}" data-act="goto" data-route-name="${x.route}">${icon(x.ic)}<span><strong>${esc(x.title)}</strong><small>${esc(x.text)}</small></span></button>`).join('') : `<div class="ui-alert ui-alert--green">${icon('circle-check')}<span><strong>Tout est en ordre</strong><small>Aucune alerte détectée sur les données actuelles.</small></span></div>`;
    const sc = [
      can('students.create') && activeClasses().length && ['student-new', 'user-plus', 'Ajouter un élève'], can('classes.create') && ['class-new', 'school', 'Créer une classe'],
      can('teachers.create') && ['teacher-new', 'presentation', 'Ajouter un professeur'], can('subjects.create') && ['subject-new', 'book-open', 'Nouvelle matière'],
      can('subjects.edit') && ['assign-new', 'link', 'Affecter une matière'], ROUTES.resultats.show() && ['goto', 'bar-chart', 'Consulter les résultats', 'resultats'],
      isPrincipal() && ['backup-go', 'database', 'Sauvegarde']
    ].filter(Boolean);
    const shortcuts = sc.length ? `<div class="ui-shortcuts">${sc.map(([act, ic, label, r]) => `<button type="button" class="ui-shortcut" data-act="${act === 'backup-go' ? 'goto' : act}" ${r ? `data-route-name="${r}"` : ''} ${act === 'backup-go' ? 'data-route-name="sauvegardes"' : ''}>${icon(ic)}<span>${label}</span></button>`).join('')}</div>` : empty('inbox', 'Aucun raccourci disponible pour votre rôle');
    return `<div class="ui-stats">${cards}</div>
      <div class="ui-grid ui-grid--2"><section class="ui-card"><h2>Effectifs par année scolaire</h2><p class="ui-card-sub">Élèves inscrits, toutes classes confondues</p>${chart}</section>
      <section class="ui-card"><div class="ui-card-top"><div><h2>Répartition par classe</h2><p class="ui-card-sub">${y ? `Année ${esc(y.label)}` : 'Classes actives'}</p></div></div>${dist}</section></div>
      <div class="ui-grid ui-grid--3"><section class="ui-card"><h2>Activités récentes</h2><p class="ui-card-sub">Dernières actions enregistrées</p>${acts}</section>
      <section class="ui-card"><h2>Alertes et informations</h2><p class="ui-card-sub">Calculées à partir de vos données</p><div class="ui-alerts">${alertsHtml}</div></section>
      <section class="ui-card"><h2>Raccourcis</h2><p class="ui-card-sub">Opérations fréquentes</p>${shortcuts}</section></div>`;
  });
}

/* ============================== VUE : Années scolaires ============================== */
function vYears() {
  return pageHead('Années scolaires', 'Cycles scolaires et année en cours', can('settings.edit') ? btn('Nouvelle année', 'year-new', 'plus') : '') + need(() => {
    if (!D.years) return empty('calendar-days', 'Liste indisponible', 'Vos droits ne permettent pas de consulter les années existantes.');
    if (!D.years.length) return empty('calendar-days', 'Aucune année scolaire', 'Créez la première année pour commencer.', can('settings.edit') ? btn('Créer une année', 'year-new', 'plus') : '');
    return `<div class="ui-cards">${D.years.map((y, i) => {
      const cl = (D.classes || []).filter((c) => c.school_year_id === y.id); const n = cl.reduce((s, c) => s + Number(c.student_count), 0);
      return `<article class="ui-card ui-year ${y.is_current ? 'is-current' : ''}" style="--d:${i * 50}ms"><div class="ui-card-top"><h2>${esc(y.label)}</h2>${y.is_current ? badge('En cours', 'green') : y.is_active ? badge('Active', 'blue') : badge('Inactive', 'neutral')}</div>
        <p class="ui-card-sub">${esc(fmtDate(y.starts_on))} → ${esc(fmtDate(y.ends_on))}</p>
        <dl class="ui-kv"><div><dt>Classes</dt><dd>${cl.length}</dd></div><div><dt>Élèves inscrits</dt><dd>${n}</dd></div></dl>
        <div class="ui-card-foot">${btn('Consulter', 'year-view', 'eye', 'ghost', `data-id="${y.id}"`)}${can('settings.edit') ? btn('Modifier les dates', 'year-edit', 'pencil', 'ghost', `data-id="${y.id}"`) : ''}</div></article>`;
    }).join('')}</div>`;
  });
}
function yearView(id) {
  const y = (D.years || []).find((x) => String(x.id) === String(id)); if (!y) return;
  const cl = (D.classes || []).filter((c) => c.school_year_id === y.id);
  const m = modal({ title: `Année ${y.label}`, size: 'md',
    footer: `<button type="button" class="ui-btn ui-btn--ghost" data-close>Fermer</button>${can('settings.edit') ? `<button type="button" class="ui-btn ui-btn--primary" data-edit>${icon('pencil')}<span>Modifier les dates</span></button>` : ''}`,
    body: `<dl class="ui-kv ui-kv--row"><div><dt>Statut</dt><dd>${y.is_current ? 'En cours' : y.is_active ? 'Active' : 'Inactive'}</dd></div><div><dt>Début</dt><dd>${esc(fmtDate(y.starts_on))}</dd></div><div><dt>Fin</dt><dd>${esc(fmtDate(y.ends_on))}</dd></div></dl><h3 class="ui-sub-title">Classes (${cl.length})</h3>${cl.length ? `<ul class="ui-list">${cl.map((c) => `<li><span>${esc(c.name)} ${c.level ? `<small>${esc(c.level)}</small>` : ''}</span><b>${esc(c.student_count)} élève${c.student_count > 1 ? 's' : ''}</b></li>`).join('')}</ul>` : empty('school', 'Aucune classe pour cette année')}` });
  m.el.querySelector('[data-edit]')?.addEventListener('click', () => { m.close(); yearEdit(id); });
}

/* Modification des dates de début et de fin (le libellé et l'année en cours ne changent pas). */
const isoDay = (v) => (v ? String(v).slice(0, 10) : '');
function yearEdit(id) {
  const y = (D.years || []).find((x) => String(x.id) === String(id)); if (!y) return;
  formModal({ title: `Dates de l’année ${y.label}`, size: 'sm', submitLabel: 'Enregistrer les dates',
    fields: `<div class="ui-row">${field('Début', input('starts_on', { type: 'date', value: isoDay(y.starts_on) }))}${field('Fin', input('ends_on', { type: 'date', value: isoDay(y.ends_on) }))}</div><p class="ui-hint">Laissez un champ vide pour effacer la date.</p>`,
    onSubmit: async (fd, m) => {
      const starts = fd.get('starts_on') || null; const ends = fd.get('ends_on') || null;
      if (starts && ends && ends <= starts) throw new Error('La date de fin doit être postérieure à la date de début.');
      await api(`/api/admin/school-years/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ starts_on: starts, ends_on: ends }) });
      m.close(); await mutate(async () => {}, 'Dates de l’année scolaire modifiées.');
    } });
}
function yearNew() {
  formModal({ title: 'Nouvelle année scolaire', submitLabel: 'Créer l’année',
    fields: `${field('Année (ex. 2026-2027)', input('label', { required: true, pattern: '[0-9]{4}[-/][0-9]{4}', placeholder: '2026-2027' }))}<div class="ui-row">${field('Début', input('starts_on', { type: 'date' }))}${field('Fin', input('ends_on', { type: 'date' }))}</div><label class="ui-check"><input type="checkbox" name="is_current"><span>Définir comme année en cours</span></label>`,
    onSubmit: async (fd, m) => {
      const isCurrent = fd.get('is_current') === 'on';
      if (isCurrent && cur() && !(await confirmDialog({ title: 'Changer l’année en cours ?', message: `L’année <strong>${esc(cur().label)}</strong> ne sera plus l’année en cours.`, confirmText: 'Continuer' }))) return;
      await api('/api/admin/school-years', { method: 'POST', body: JSON.stringify({ label: fd.get('label'), starts_on: fd.get('starts_on') || null, ends_on: fd.get('ends_on') || null, is_current: isCurrent }) });
      m.close(); await mutate(async () => {}, 'Année scolaire créée.');
    } });
}

/* ============================== VUE : Élèves ============================== */
function vStudents() {
  const f = S.ui.students;
  return pageHead('Élèves', 'Dossiers et inscriptions', can('students.create') && activeClasses().length ? btn('Importer une liste', 'student-import', 'upload', 'ghost') + btn('Ajouter un élève', 'student-new', 'plus') : '') + need(() => `${filterBar('students', [
    { key: 'cls', label: 'Classe', all: 'Toutes les classes', options: activeClasses().map((c) => ({ value: c.id, label: classLabel(c) })) },
    { key: 'year', label: 'Année', all: 'Toutes les années', options: (D.years || []).map((y) => ({ value: y.label, label: y.label })) },
    { key: 'status', label: 'Statut', all: 'Tous les statuts', options: STATUS_OPTS }])}<div id="list">${lStudents()}</div>`);
}
function lStudents() {
  if (!S.loaded) return '';
  const f = S.ui.students; const q = norm(f.q);
  let rows = byStatus(D.students || [], f.status);
  if (f.cls) rows = rows.filter((s) => String(s.class_id) === String(f.cls));
  if (f.year) rows = rows.filter((s) => s.school_year === f.year);
  if (q) rows = rows.filter((s) => norm(`${s.first_name} ${s.last_name}`).includes(q));
  const pg = paginate(rows, f.page); f.page = pg.page;
  if (!rows.length) return empty('graduation-cap', 'Aucun élève trouvé', (D.students || []).length ? 'Modifiez vos filtres ou votre recherche.' : 'Ajoutez le premier élève pour commencer.');
  return `<div class="ui-table-card"><table class="ui-table ui-table--student-actions"><thead><tr><th>Élève</th><th>Classe</th><th>Année</th><th>Statut</th><th class="ui-th-act"><span class="sr-only">Actions</span></th></tr></thead><tbody>${pg.items.map((s) => `<tr><td data-label="Élève"><button type="button" class="ui-person" data-act="student-view" data-id="${s.id}"><span class="ui-avatar">${esc(initials(`${s.first_name} ${s.last_name}`))}</span><span><strong>${esc(s.first_name)} ${esc(s.last_name)}</strong><small>${esc(GENDER[s.gender] || 'Élève')}</small></span></button></td><td data-label="Classe">${esc(s.class_name || '—')}</td><td data-label="Année">${esc(s.school_year || '—')}</td><td data-label="Statut">${statusBadge(s.is_active)}</td><td class="ui-td-act"><div class="admin-student-actions"><button type="button" class="ghost-button prof-row-action admin-action admin-action--view" data-act="student-bulletin" data-id="${s.id}">${icon('file-text')}<span>Voir le bulletin</span></button>${can('students.edit') ? `<button type="button" class="ghost-button prof-row-action admin-action admin-action--edit" data-act="student-edit" data-id="${s.id}">${icon('pencil')}<span>Modifier</span></button>${s.is_active ? `<button type="button" class="ghost-button prof-row-action admin-action admin-action--deactivate" data-act="toggle" data-entity="students" data-next="false" data-name="${esc(`${s.first_name} ${s.last_name}`)}" data-id="${s.id}">${icon('user-round-x')}<span>Désactiver</span></button>` : ''}` : ''}${can('students.delete') ? `<button type="button" class="ghost-button prof-row-action admin-action admin-action--delete" data-act="del" data-entity="students" data-name="${esc(`${s.first_name} ${s.last_name}`)}" data-id="${s.id}">${icon('trash-2')}<span>Supprimer</span></button>` : ''}</div></td></tr>`).join('')}</tbody></table>${pager(pg, 'students')}</div>`;
}
function studentView(id) {
  const s = (D.students || []).find((x) => String(x.id) === String(id)); if (!s) return;
  const m = modal({ title: 'Fiche élève', size: 'md',
    body: `<div class="ui-profile"><span class="ui-avatar ui-avatar--lg">${esc(initials(`${s.first_name} ${s.last_name}`))}</span><div><h3>${esc(s.first_name)} ${esc(s.last_name)}</h3>${statusBadge(s.is_active)}</div></div><dl class="ui-kv ui-kv--grid"><div><dt>Genre</dt><dd>${esc(GENDER[s.gender] || '—')}</dd></div><div><dt>Naissance</dt><dd>${esc(fmtDate(s.birth_date))}</dd></div><div><dt>Classe</dt><dd>${esc(s.class_name || '—')}</dd></div><div><dt>Année scolaire</dt><dd>${esc(s.school_year || '—')}</dd></div></dl>`,
    footer: `<button type="button" class="ui-btn ui-btn--ghost" data-close>Fermer</button><button type="button" class="ui-btn ui-btn--ghost" data-dossier>${icon('folder-open')}<span>Dossier scolaire</span></button>${can('students.edit') ? `<button type="button" class="ui-btn ui-btn--primary" data-edit>${icon('pencil')}<span>Modifier</span></button>` : ''}` });
  m.el.querySelector('[data-edit]')?.addEventListener('click', () => { m.close(); studentEdit(id); });
  m.el.querySelector('[data-dossier]')?.addEventListener('click', () => { m.close(); studentDossier(id); });
}
function studentImport() {
  if (!can('students.create')) return;
  const classes = activeClasses();
  if (!classes.length) { toast('Crée d’abord une classe active pour accueillir les élèves.', 'info'); return; }
  const m = modal({ title: 'Importation groupée des élèves', size: 'lg', body: '<div id="importWizard"></div>' });
  StudentsImportWizard({
    classes,
    schoolYears: D.years || [],
    onImported: async (result) => {
      await mutate(async () => {}, `${Number(result.created || 0)} élève(s) importé(s), ${Number(result.duplicates || 0)} doublon(s) ignoré(s), ${Number(result.errors || 0)} erreur(s).`);
    }
  });
}
function studentNew() {
  const classes = activeClasses();
  formModal({ title: 'Ajouter un élève', submitLabel: 'Ajouter l’élève',
    fields: `<div class="ui-row">${field('Genre', select('gender', Object.entries(GENDER).map(([value, label]) => ({ value, label })), 'UNSPECIFIED'))}</div><div class="ui-row">${field('Prénom', input('first_name', { required: true, maxlength: 80 }))}${field('Nom', input('last_name', { required: true, maxlength: 80 }))}</div>${field('Classe', select('class_id', classes.map((c) => ({ value: c.id, label: classLabel(c) })), '', 'required'))}`,
    onSubmit: async (fd, m) => { await api('/api/admin/students', { method: 'POST', body: JSON.stringify({ first_name: fd.get('first_name'), last_name: fd.get('last_name'), gender: fd.get('gender'), class_id: fd.get('class_id') }) }); m.close(); await mutate(async () => {}, 'Élève inscrit dans la classe.'); } });
}
function studentEdit(id) {
  const s = (D.students || []).find((x) => String(x.id) === String(id)); if (!s) return;
  formModal({ title: 'Modifier l’élève', fields: `<div class="ui-row">${field('Prénom', input('first_name', { required: true, maxlength: 80, value: s.first_name }))}${field('Nom', input('last_name', { required: true, maxlength: 80, value: s.last_name }))}</div>${field('Genre', select('gender', Object.entries(GENDER).map(([value, label]) => ({ value, label })), s.gender || 'UNSPECIFIED'))}`,
    onSubmit: async (fd, m) => { await api(`/api/admin/students/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ first_name: fd.get('first_name'), last_name: fd.get('last_name'), gender: fd.get('gender') }) }); m.close(); await mutate(async () => {}, 'Fiche élève mise à jour.'); } });
}

async function showAdminStudentBulletin(id) {
  if (!(can('reports.view') || can('grades.view'))) {
    toast('Vous n’avez pas la permission de consulter les bulletins.', 'error');
    return;
  }
  const student = (D.students || []).find((s) => String(s.id) === String(id));
  if (!student) return;
  const classe = (D.classes || []).find((c) => String(c.id) === String(student.class_id));
  let terms = D.terms || [];
  if (!terms.length && (can('subjects.view') || can('reports.view') || can('grades.view'))) {
    terms = (await api('/api/admin/terms')).terms || [];
    D.terms = terms;
  }
  const matchingTerms = terms.filter((term) => !classe || String(term.school_year_id) === String(classe.school_year_id));
  const term = matchingTerms[0];
  if (!student.class_id || !term) {
    toast('Aucun semestre disponible pour cet élève.', 'error');
    return;
  }
  await showAdminBulletin({ student, classId: student.class_id, termId: term.id, api });
}

/* ============================== Activation / désactivation (commun) ============================== */
const WARN = { classes: 'Les affectations pédagogiques de cette classe seront également désactivées.', subjects: 'Les affectations de cette matière seront également désactivées.', students: 'L’inscription active de l’élève sera retirée.', teachers: 'Ses sessions en cours seront fermées.' };
async function toggleEntity({ entity, id, next, name }) {
  const on = next === 'true';
  const ok = await confirmDialog({ title: on ? 'Réactiver' : 'Désactiver', message: `Voulez-vous vraiment ${on ? 'réactiver' : 'désactiver'} <strong>${esc(name)}</strong> ?${on ? '' : `<br><span class="ui-muted">${esc(WARN[entity] || '')}</span>`}`, confirmText: on ? 'Réactiver' : 'Désactiver', danger: !on });
  if (!ok) return;
  try { await mutate(() => api(`/api/admin/${entity}/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ is_active: on }) }), on ? 'Élément réactivé.' : 'Élément désactivé.'); }
  catch (e) { toast(e.message, 'error'); }
}

/* ---- Suppression définitive (irréversible) : aperçu de l'impact + confirmation par saisie ---- */
const DELETE_WORD = 'SUPPRIMER';
const DELETE_NOUN = { students: 'l’élève', teachers: 'le professeur', classes: 'la classe', subjects: 'la matière' };
const countOf = (n, one, many) => `${n} ${n > 1 ? many : one}`;
function deleteImpactLines(entity, i) {
  if (entity === 'students') return [`${countOf(i.enrollments, 'inscription', 'inscriptions')} et ${countOf(i.grades, 'note', 'notes')} de cet élève seront supprimées.`];
  if (entity === 'teachers') return [
    `${countOf(i.assignments, 'matière n’aura', 'matières n’auront')} plus de professeur (les matières et les notes saisies sont conservées).`,
    `${countOf(i.class_access, 'accès à une classe sera retiré', 'accès à des classes seront retirés')} et ${countOf(i.activity_logs, 'entrée', 'entrées')} de son historique d’activité seront supprimées.`
  ];
  if (entity === 'classes') return [
    `${countOf(i.enrollments, 'élève sera retiré', 'élèves seront retirés')} de la classe (les élèves eux-mêmes ne sont pas supprimés).`,
    `${countOf(i.subjects, 'affectation de matière', 'affectations de matières')}, ${countOf(i.grades, 'note', 'notes')} et ${countOf(i.timetables, 'emploi du temps', 'emplois du temps')} seront supprimés.`
  ];
  return [`${countOf(i.assignments, 'affectation à une classe', 'affectations à des classes')} et ${countOf(i.grades, 'note', 'notes')} liées à cette matière seront supprimées.`];
}
async function deleteEntity({ entity, id, name }) {
  let info;
  try { info = await api(`/api/admin/${entity}/${encodeURIComponent(id)}/delete-impact`); }
  catch (e) { toast(e.message, 'error'); return; }
  const lines = deleteImpactLines(entity, info.impact || {}).map((l) => `<li>${esc(l)}</li>`).join('');
  const m = formModal({
    title: 'Supprimer définitivement', size: 'sm', submitLabel: 'Supprimer définitivement',
    fields: `<div class="ui-danger-box"><strong>Cette action est irréversible.</strong><p>Vous allez supprimer ${esc(DELETE_NOUN[entity])} <strong>${esc(info.name || name)}</strong> de la base de données. Il n’existe aucun moyen de le restaurer.</p><ul>${lines}</ul></div>`
      + field(`Pour confirmer, tapez ${DELETE_WORD}`, input('confirm', { required: true, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' })),
    onSubmit: async (fd, modalRef) => {
      if (String(fd.get('confirm') || '').trim() !== DELETE_WORD) throw new Error(`Tapez exactement ${DELETE_WORD} pour confirmer.`);
      await mutate(() => api(`/api/admin/${entity}/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ confirm: true }) }), 'Élément supprimé définitivement.');
      modalRef.close();
    }
  });
  m.el.querySelector('[data-submit]')?.classList.replace('ui-btn--primary', 'ui-btn--danger');
}

/* ============================== VUE : Professeurs ============================== */
function vTeachers() {
  return pageHead('Professeurs', 'Comptes enseignants et accès', can('teachers.create') ? btn('Ajouter un professeur', 'teacher-new', 'plus') : '') + need(() => `${filterBar('teachers', [{ key: 'status', label: 'Statut', all: 'Tous les statuts', options: STATUS_OPTS }])}<div id="list">${lTeachers()}</div>`);
}
function lTeachers() {
  if (!S.loaded) return '';
  const f = S.ui.teachers; const q = norm(f.q);
  let rows = byStatus(D.teachers || [], f.status);
  if (q) rows = rows.filter((t) => norm(`${t.full_name} ${t.email} ${t.phone || ''}`).includes(q));
  const pg = paginate(rows, f.page, 9); f.page = pg.page;
  if (!rows.length) return empty('presentation', 'Aucun professeur trouvé', (D.teachers || []).length ? 'Modifiez vos filtres ou votre recherche.' : 'Créez le premier compte professeur.');
  return `<div class="ui-cards">${pg.items.map((t, i) => { const n = (D.assignments || []).filter((a) => a.teacher_id === t.id).length;
    return `<article class="ui-card ui-teacher ${t.is_active ? '' : 'is-off'}" style="--d:${i * 40}ms"><div class="ui-card-top"><button type="button" class="ui-person" data-act="teacher-view" data-id="${t.id}"><span class="ui-avatar ui-avatar--lg">${esc(initials(t.full_name))}</span><span><strong>${esc(t.full_name)}</strong><small>${esc(t.email)}</small></span></button>${menu([{ act: 'teacher-view', label: 'Voir les détails', icon: 'eye', data: { id: t.id } }, can('teachers.edit') && { act: 'teacher-edit', label: 'Modifier', icon: 'pencil', data: { id: t.id } }, can('teachers.edit') && { act: 'toggle', label: t.is_active ? 'Désactiver' : 'Réactiver', icon: t.is_active ? 'power' : 'rotate-ccw', danger: t.is_active, data: { entity: 'teachers', id: t.id, next: !t.is_active, name: t.full_name } }, can('teachers.delete') && { act: 'del', label: 'Supprimer définitivement', icon: 'trash', danger: true, data: { entity: 'teachers', id: t.id, name: t.full_name } }])}</div>
      <div class="ui-tags">${statusBadge(t.is_active)}${t.must_change_password ? badge('Mot de passe à changer', 'orange') : ''}</div>
      <p class="ui-line">${icon('phone')}${esc(t.phone || 'Téléphone non renseigné')}</p><p class="ui-line">${icon('link')}${D.assignments ? `${n} affectation${n > 1 ? 's' : ''}` : '—'}</p></article>`; }).join('')}</div>${pager(pg, 'teachers')}`;
}
function teacherView(id) {
  const t = (D.teachers || []).find((x) => String(x.id) === String(id)); if (!t) return;
  const as = (D.assignments || []).filter((a) => a.teacher_id === t.id);
  const m = modal({ title: 'Détails du professeur', body: `<div class="ui-profile"><span class="ui-avatar ui-avatar--lg">${esc(initials(t.full_name))}</span><div><h3>${esc(t.full_name)}</h3><div class="ui-tags">${statusBadge(t.is_active)}${t.must_change_password ? badge('Mot de passe à changer', 'orange') : ''}</div></div></div>
    <dl class="ui-kv ui-kv--grid"><div><dt>E-mail</dt><dd>${esc(t.email)}</dd></div><div><dt>Téléphone</dt><dd>${esc(t.phone || '—')}</dd></div><div><dt>Dernière connexion</dt><dd>${esc(t.last_login ? fmtDateTime(t.last_login) : 'Jamais')}</dd></div><div><dt>Compte créé</dt><dd>${esc(fmtDate(t.created_at))}</dd></div></dl>
    <h3 class="ui-sub-title">Affectations (${as.length})</h3>${as.length ? `<ul class="ui-list">${as.map((a) => `<li><span>${esc(a.class_name)} — ${esc(a.subject_name)}</span><small>${esc(a.term_name)}</small></li>`).join('')}</ul>` : empty('link', 'Aucune affectation')}`,
    footer: `<button type="button" class="ui-btn ui-btn--ghost" data-close>Fermer</button>${can('teachers.edit') ? `<button type="button" class="ui-btn ui-btn--primary" data-edit>${icon('pencil')}<span>Modifier</span></button>` : ''}` });
  m.el.querySelector('[data-edit]')?.addEventListener('click', () => { m.close(); teacherEdit(id); });
}
function teacherNew() {
  formModal({ title: 'Créer un compte professeur', submitLabel: 'Créer le compte',
    fields: `${field('Nom complet', input('full_name', { required: true, maxlength: 140 }))}${field('Adresse e-mail', input('email', { type: 'email', required: true, maxlength: 150 }))}${field('Téléphone', input('phone', { maxlength: 40 }))}<p class="ui-hint">Un mot de passe temporaire sera généré. Il ne sera affiché qu’une seule fois.</p>`,
    onSubmit: async (fd, m) => {
      const d = await api('/api/admin/teachers', { method: 'POST', body: JSON.stringify({ full_name: fd.get('full_name'), email: fd.get('email'), phone: fd.get('phone') }) });
      m.close(); await mutate(async () => {}, 'Compte professeur créé.');
      const r = modal({ title: 'Compte créé', size: 'sm', body: `<p>Compte créé pour <strong>${esc(d.teacher.full_name)}</strong>. Transmettez ce mot de passe temporaire de manière sécurisée : <strong>il ne sera plus affiché</strong>. Le professeur devra le changer à sa première connexion.</p><div class="ui-secret"><code>${esc(d.temporary_password)}</code><button type="button" class="ui-icon-btn" data-copy="${esc(d.temporary_password)}" aria-label="Copier">${icon('copy')}</button></div>`, footer: '<button type="button" class="ui-btn ui-btn--primary" data-close>J’ai transmis le mot de passe</button>' });
    } });
}
function teacherEdit(id) {
  const t = (D.teachers || []).find((x) => String(x.id) === String(id)); if (!t) return;
  formModal({ title: 'Modifier le professeur', fields: `${field('Nom complet', input('full_name', { required: true, maxlength: 140, value: t.full_name }))}${field('Téléphone', input('phone', { maxlength: 40, value: t.phone || '' }))}<p class="ui-hint">E-mail : ${esc(t.email)} (non modifiable).</p>`,
    onSubmit: async (fd, m) => { await api(`/api/admin/teachers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ full_name: fd.get('full_name'), phone: fd.get('phone') }) }); m.close(); await mutate(async () => {}, 'Professeur mis à jour.'); } });
}

/* ============================== VUE : Annonces ============================== */
function vAnnouncements() {
  return pageHead('Annonces & notifications', 'Diffusez les informations importantes aux professeurs.', btn('Nouvelle annonce', 'announcement-new', 'plus')) +
    need(() => '<div class="ui-stats"><article class="ui-stat"><span class="ui-stat-label">Annonces publiées</span><strong class="ui-stat-val">' + (D.announcements || []).filter((a) => a.is_published).length + '</strong></article><article class="ui-stat"><span class="ui-stat-label">Brouillons</span><strong class="ui-stat-val">' + (D.announcements || []).filter((a) => !a.is_published).length + '</strong></article></div><div id="list">' + lAnnouncements() + '</div>');
}
function lAnnouncements() {
  const rows = D.announcements || [];
  if (!rows.length) return empty('bell', 'Aucune annonce', 'Créez une annonce pour informer les professeurs.');
  const priority = { NORMAL: ['Normale','blue'], IMPORTANT: ['Importante','orange'], URGENT: ['Urgente','red'] };
  return '<div class="ui-cards">' + rows.map((a) => '<article class="ui-card"><div class="ui-card-top"><div><div class="ui-tags">' + badge(a.is_published ? 'Publiée' : 'Brouillon',a.is_published ? 'green' : 'orange') + badge(priority[a.priority]?.[0] || 'Normale',priority[a.priority]?.[1] || 'blue') + badge(({GENERAL:'Information',COMPOSITION:'Composition',MEETING:'Réunion',CLASS_COUNCIL:'Conseil de classe',RESULTS:'Résultats'})[a.category] || 'Information','blue') + '</div><h2>' + esc(a.title) + '</h2></div>' + menu([{act:'announcement-edit',label:'Modifier',icon:'pencil',data:{id:a.id}},{act:'announcement-toggle',label:a.is_published?'Retirer la publication':'Publier',icon:a.is_published?'eye-off':'send',data:{id:a.id,next:!a.is_published}},{act:'announcement-delete',label:'Supprimer',icon:'trash',danger:true,data:{id:a.id,title:a.title}}]) + '</div><p>' + esc(a.body) + '</p><p class="ui-card-sub">Destinataires : ' + (a.audience === 'ALL' ? 'Tous' : a.audience === 'TEACHERS' ? 'Professeurs' : a.audience === 'STUDENTS' ? 'Élèves' : 'Administrateurs') + ' · ' + (a.published_at ? fmtDateTime(a.published_at) : 'Non publiée') + '</p></article>').join('') + '</div>';
}
function announcementNew() {
  formModal({title:'Publier une annonce',submitLabel:'Publier',fields:
    field('Titre',input('title',{required:true,maxlength:180,placeholder:'Ex. Réunion pédagogique'})) +
    field('Message','<textarea class="ui-input" name="body" rows="5" maxlength="8000" required placeholder="Rédigez les informations à communiquer…"></textarea>') +
    '<div class="ui-row">' + field('Type d’annonce',select('category',[{value:'GENERAL',label:'Information générale'},{value:'COMPOSITION',label:'Composition'},{value:'MEETING',label:'Réunion'},{value:'CLASS_COUNCIL',label:'Conseil de classe'},{value:'RESULTS',label:'Résultats'}],'GENERAL')) + field('Importance',select('priority',[{value:'NORMAL',label:'Normale'},{value:'IMPORTANT',label:'Importante'},{value:'URGENT',label:'Urgente'}],'NORMAL')) + '</div>' +
    field('Destinataires',select('audience',[{value:'TEACHERS',label:'Tous les professeurs'},{value:'ALL',label:'Tout le monde'},{value:'ADMINS',label:'Administrateurs'}],'TEACHERS')) +
    field('Date d’expiration (facultatif)',input('expires_at',{type:'date'})) +
    '<p class="ui-hint">L’annonce sera immédiatement visible dans l’espace de chaque professeur concerné.</p>',
    onSubmit:async(fd,m)=>{await api('/api/admin/announcements',{method:'POST',body:JSON.stringify({title:fd.get('title'),body:fd.get('body'),category:fd.get('category'),audience:fd.get('audience'),priority:fd.get('priority'),expires_at:fd.get('expires_at')||null,is_published:true})});m.close();await mutate(async()=>{},'Annonce publiée et envoyée aux destinataires.');}});
}
function announcementEdit(d) {
  const a=(D.announcements||[]).find((item)=>String(item.id)===String(d.id));
  if(!a)return;
  formModal({title:'Modifier l’annonce',submitLabel:'Enregistrer',fields:
    field('Titre',input('title',{required:true,maxlength:180,value:a.title})) +
    field('Message','<textarea class="ui-input" name="body" rows="5" maxlength="8000" required>'+esc(a.body)+'</textarea>') +
    '<div class="ui-row">' + field('Type d’annonce',select('category',[{value:'GENERAL',label:'Information générale'},{value:'COMPOSITION',label:'Composition'},{value:'MEETING',label:'Réunion'},{value:'CLASS_COUNCIL',label:'Conseil de classe'},{value:'RESULTS',label:'Résultats'}],a.category||'GENERAL')) + field('Importance',select('priority',[{value:'NORMAL',label:'Normale'},{value:'IMPORTANT',label:'Importante'},{value:'URGENT',label:'Urgente'}],a.priority||'NORMAL')) + '</div>' +
    field('Destinataires',select('audience',[{value:'TEACHERS',label:'Tous les professeurs'},{value:'ALL',label:'Tout le monde'},{value:'ADMINS',label:'Administrateurs'}],a.audience||'TEACHERS')) +
    field('Date d’expiration',input('expires_at',{type:'date',value:a.expires_at?String(a.expires_at).slice(0,10):''})),
    onSubmit:async(fd,m)=>{await api('/api/admin/announcements/'+encodeURIComponent(a.id),{method:'PATCH',body:JSON.stringify({title:fd.get('title'),body:fd.get('body'),category:fd.get('category'),priority:fd.get('priority'),audience:fd.get('audience'),expires_at:fd.get('expires_at')||null,is_published:Boolean(a.is_published)})});m.close();await mutate(async()=>{},'Annonce mise à jour.');}});
}
async function announcementToggle(d) {
  await api('/api/admin/announcements/' + encodeURIComponent(d.id),{method:'PATCH',body:JSON.stringify({is_published:d.next==='true'})});
  await mutate(async()=>{},d.next==='true'?'Annonce publiée.':'Annonce dépubliée.');
}
async function announcementDelete(d) {
  if(!window.confirm('Supprimer définitivement cette annonce ?'))return;
  await api('/api/admin/announcements/' + encodeURIComponent(d.id),{method:'DELETE'});
  await mutate(async()=>{},'Annonce supprimée.');
}



function vCalendarNotifications() {
  const rows=D.calendarNotifications||[], unread=rows.filter(x=>!x.read_at).length;
  return pageHead('Notifications','Les événements du calendrier publiés par les autres administrateurs.')+
    '<div class="ui-stats"><article class="ui-stat"><span class="ui-stat-label">Notifications reçues</span><strong class="ui-stat-val">'+rows.length+'</strong></article><article class="ui-stat"><span class="ui-stat-label">Non lues</span><strong class="ui-stat-val">'+unread+'</strong></article></div>'+
    (rows.length?'<div class="ui-cards">'+rows.map(e=>{const date=fmtDateTime(e.starts_at),time=e.all_day?'Toute la journée':(String(e.starts_at||'').slice(11,16)||'Horaire à préciser');return '<article class="ui-card '+(!e.read_at?'is-unread':'')+'"><div class="ui-card-top"><div><div class="ui-tags">'+badge(({HOMEWORK:'Devoir',COMPOSITION:'Composition',EXAM:'Examen',CLASS_COUNCIL:'Conseil de classe',MEETING:'Réunion',SCHOOL_EVENT:'Événement'})[e.event_type]||'Événement','blue')+badge(e.read_at?'Lue':'Nouvelle',e.read_at?'neutral':'orange')+'</div><h2>'+esc(e.title)+'</h2></div>'+(e.read_at?'':btn('Marquer comme lue','calendar-notification-read','check','ghost','data-id="'+e.id+'"'))+'</div><p>'+esc(e.description||'Aucune description.')+'</p><p class="ui-card-sub">'+esc(date)+' · '+esc(time)+(e.ends_at?' – '+esc(String(e.ends_at).slice(11,16)):'')+' · '+esc(e.location||'Lieu non précisé')+(e.class_name?' · '+esc(e.class_name):'')+'</p></article>';}).join('')+'</div>':empty('bell','Aucune notification','Les nouveaux événements publiés apparaîtront ici.'));
}
async function calendarNotificationRead(d) {
  await api('/api/admin/calendar-notifications/'+encodeURIComponent(d.id)+'/read',{method:'POST',body:'{}'});
  await mutate(async()=>{},'Notification marquée comme lue.');
}

/* ============================== Calendrier scolaire ============================== */
const CAL_TYPES = { HOMEWORK:'Devoir', COMPOSITION:'Composition', EXAM:'Examen', CLASS_COUNCIL:'Conseil de classe', MEETING:'Réunion', SCHOOL_EVENT:'Événement du lycée' };
const CAL_COLORS = { HOMEWORK:'blue', COMPOSITION:'violet', EXAM:'red', CLASS_COUNCIL:'orange', MEETING:'green', SCHOOL_EVENT:'neutral' };
const calDate = (d) => { const x=new Date(d); return Number.isNaN(x.getTime())?'':x.toLocaleDateString('fr-FR',{day:'2-digit',month:'long',year:'numeric'}); };
const calIso = (d) => { const x=new Date(d); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
const calTime = (v) => v && String(v).slice(11,16)!=='00:00' ? String(v).slice(11,16) : '';
function vCalendar() {
  const state=S.ui.calendar, parts=state.month.split('-').map(Number), year=parts[0], month=parts[1]-1;
  const first=new Date(year,month,1), start=new Date(year,month,1-((first.getDay()+6)%7));
  const events=D.calendar||[], monthLabel=first.toLocaleDateString('fr-FR',{month:'long',year:'numeric'});
  const days=Array.from({length:42},(_,i)=>{const d=new Date(start);d.setDate(start.getDate()+i);return d;});
  const eventsFor=(day)=>events.filter(e=>String(e.starts_at).slice(0,10)<=calIso(day)&&String(e.ends_at||e.starts_at).slice(0,10)>=calIso(day));
  const selected=state.selected || (calIso(new Date()).slice(0,7)===state.month?calIso(new Date()):state.month+'-01');
  const shown=events.filter(e=>String(e.starts_at).slice(0,10)<=selected&&String(e.ends_at||e.starts_at).slice(0,10)>=selected);
  const published=events.filter(e=>e.status==='PUBLISHED').length;
  return pageHead('Calendrier scolaire','Planifiez et partagez les dates importantes de l’établissement.',btn('Programmer un événement','calendar-new','plus'))+
    '<div class="ui-stats"><article class="ui-stat"><span class="ui-stat-label">Événements enregistrés</span><strong class="ui-stat-val">'+events.length+'</strong><span class="ui-stat-sub">Toutes les dates planifiées</span></article><article class="ui-stat"><span class="ui-stat-label">Événements publiés</span><strong class="ui-stat-val">'+published+'</strong><span class="ui-stat-sub">Visibles selon les destinataires</span></article><article class="ui-stat"><span class="ui-stat-label">À venir ce mois</span><strong class="ui-stat-val">'+events.filter(e=>String(e.starts_at).slice(0,7)===state.month&&e.status==='PUBLISHED').length+'</strong><span class="ui-stat-sub">'+esc(monthLabel)+'</span></article></div>'+
    '<section class="ui-card ui-calendar-card"><div class="ui-calendar-toolbar"><button class="ui-icon-btn" data-act="calendar-month" data-step="-1" aria-label="Mois précédent">'+icon('chevron-left')+'</button><h2>'+esc(monthLabel.charAt(0).toUpperCase()+monthLabel.slice(1))+'</h2><button class="ui-icon-btn" data-act="calendar-month" data-step="1" aria-label="Mois suivant">'+icon('chevron-right')+'</button><button class="ui-btn ui-btn--ghost" data-act="calendar-today">Aujourd’hui</button></div>'+
    '<div class="ui-calendar-grid ui-calendar-weekdays">'+['Lun.','Mar.','Mer.','Jeu.','Ven.','Sam.','Dim.'].map(x=>'<span>'+x+'</span>').join('')+'</div>'+
    '<div class="ui-calendar-grid">'+days.map(day=>{const key=calIso(day),inside=day.getMonth()===month,items=eventsFor(day);return '<button type="button" class="ui-calendar-day '+(inside?'':'is-outside')+' '+(key===selected?'is-selected':'')+' '+(key===calIso(new Date())?'is-today':'')+'" data-act="calendar-select" data-date="'+key+'"><span class="ui-calendar-day-num">'+day.getDate()+'</span><span class="ui-calendar-dots">'+items.slice(0,3).map(e=>'<i class="is-'+(CAL_COLORS[e.event_type]||'neutral')+'" title="'+esc(e.title)+'"></i>').join('')+'</span><span class="ui-calendar-day-count">'+(items.length?items.length+' événement'+(items.length>1?'s':''):'')+'</span></button>';}).join('')+'</div>'+
    '<div class="ui-calendar-legend">'+Object.entries(CAL_TYPES).map(([k,v])=>'<span><i class="is-'+CAL_COLORS[k]+'"></i>'+v+'</span>').join('')+'</div></section>'+
    '<section class="ui-card ui-calendar-events"><div class="ui-card-top"><div><h2>'+esc(calDate(selected))+'</h2><p class="ui-card-sub">Événements prévus à cette date</p></div>'+btn('Ajouter à cette date','calendar-new','plus','ghost','data-date="'+selected+'"')+'</div>'+
    (shown.length?'<div class="ui-calendar-event-list">'+shown.map(e=>'<article class="ui-calendar-event"><span class="ui-calendar-event-mark is-'+(CAL_COLORS[e.event_type]||'neutral')+'"></span><div class="ui-calendar-event-main"><div class="ui-tags">'+badge(CAL_TYPES[e.event_type]||'Événement',CAL_COLORS[e.event_type]||'neutral')+badge(e.status==='PUBLISHED'?'Publié':e.status==='CANCELLED'?'Annulé':'Brouillon',e.status==='PUBLISHED'?'green':e.status==='CANCELLED'?'red':'orange')+'</div><h3>'+esc(e.title)+'</h3><p>'+esc(e.description||'Aucune description.')+'</p><small>'+((Number(e.all_day))?'Toute la journée':(calTime(e.starts_at)||'Horaire à préciser')+(e.ends_at?' – '+calTime(e.ends_at):''))+' · '+esc(e.location||'Lieu non précisé')+(e.class_name?' · '+esc(e.class_name):'')+'</small></div><div class="ui-calendar-event-actions"><button class="ui-icon-btn" data-act="calendar-edit" data-id="'+e.id+'" aria-label="Modifier">'+icon('pencil')+'</button><button class="ui-icon-btn" data-act="calendar-status" data-id="'+e.id+'" data-status="'+(e.status==='PUBLISHED'?'DRAFT':'PUBLISHED')+'" aria-label="'+(e.status==='PUBLISHED'?'Dépublier':'Publier')+'">'+icon(e.status==='PUBLISHED'?'eye-off':'send')+'</button><button class="ui-icon-btn is-danger" data-act="calendar-delete" data-id="'+e.id+'" aria-label="Supprimer">'+icon('trash-2')+'</button></div></article>').join('')+'</div>':empty('calendar-days','Aucun événement ce jour','Sélectionnez une autre date ou programmez un événement.'))+'</section>';
}
function calendarForm(event=null, presetDate='') {
  const e=event||{}, date=String(e.starts_at||presetDate||'').slice(0,10), endDate=String(e.ends_at||e.starts_at||presetDate||'').slice(0,10);
  const time=calTime(e.starts_at), endTime=calTime(e.ends_at);
  const fields=field('Intitulé',input('title',{required:true,maxlength:180,value:e.title||'',placeholder:'Ex. Composition de mathématiques'}))+
    '<div class="ui-row">'+field('Type',select('event_type',Object.entries(CAL_TYPES).map(([value,label])=>({value,label})),e.event_type||'SCHOOL_EVENT'))+field('Destinataires',select('audience',[{value:'ALL',label:'Tout le monde'},{value:'TEACHERS',label:'Professeurs'},{value:'STUDENTS',label:'Élèves'},{value:'ADMINS',label:'Administrateurs'}],e.audience||'ALL'))+'</div>'+
    '<div class="ui-row">'+field('Date de début',input('start_date',{type:'date',required:true,value:date}))+field('Date de fin',input('end_date',{type:'date',value:endDate}))+'</div>'+
    '<div class="ui-row">'+field('Heure de début',input('start_time',{type:'time',value:time}))+field('Heure de fin',input('end_time',{type:'time',value:endTime}))+'</div>'+
    field('Lieu',input('location',{maxlength:180,value:e.location||'',placeholder:'Ex. Salle polyvalente'}))+
    field('Classe concernée (facultatif)',select('class_id',[{value:'',label:'Toutes les classes'},...(D.classes||[]).filter(x=>x.is_active).map(x=>({value:x.id,label:x.name}))],e.class_id||''))+
    field('Description','<textarea class="ui-input" name="description" rows="4" maxlength="5000" placeholder="Informations complémentaires…">'+esc(e.description||'')+'</textarea>')+
    '<label class="ui-check-line"><input type="checkbox" name="all_day" '+(e.all_day?'checked':'')+'> Toute la journée</label>'+
    field('Publication',select('status',[{value:'PUBLISHED',label:'Publier immédiatement'},{value:'DRAFT',label:'Enregistrer comme brouillon'}],e.status||'PUBLISHED'));
  formModal({title:event?'Modifier l’événement':'Programmer un événement',submitLabel:event?'Enregistrer':'Ajouter au calendrier',fields,onSubmit:async(fd,m)=>{
    const payload={title:fd.get('title'),event_type:fd.get('event_type'),audience:fd.get('audience'),start_date:fd.get('start_date'),end_date:fd.get('end_date')||fd.get('start_date'),start_time:fd.get('start_time'),end_time:fd.get('end_time'),location:fd.get('location'),class_id:fd.get('class_id')||null,description:fd.get('description'),all_day:fd.get('all_day')==='on',status:fd.get('status')};
    await api(event?'/api/admin/calendar-events/'+encodeURIComponent(event.id):'/api/admin/calendar-events',{method:event?'PATCH':'POST',body:JSON.stringify(payload)});
    m.close();await mutate(async()=>{},event?'Événement mis à jour.':'Événement ajouté au calendrier.');
  }});
}
async function calendarStatus(d){await api('/api/admin/calendar-events/'+encodeURIComponent(d.id),{method:'PATCH',body:JSON.stringify({status:d.status})});await mutate(async()=>{},d.status==='PUBLISHED'?'Événement publié.':'Événement dépublié.');}
async function calendarDelete(d){if(!window.confirm('Supprimer définitivement cet événement du calendrier ?'))return;await api('/api/admin/calendar-events/'+encodeURIComponent(d.id),{method:'DELETE'});await mutate(async()=>{},'Événement supprimé.');}

/* ============================== VUE : Classes ============================== */
function vClasses() {
  return pageHead('Classes', 'Effectifs et organisation par année', can('classes.create') ? btn('Créer une classe', 'class-new', 'plus') : '') + need(() => `${filterBar('classes', [
    { key: 'year', label: 'Année', all: 'Toutes les années', options: (D.years || []).map((y) => ({ value: y.id, label: y.label })) },
    { key: 'status', label: 'Statut', all: 'Tous les statuts', options: STATUS_OPTS }])}<div id="list">${lClasses()}</div>`);
}
function lClasses() {
  if (!S.loaded) return '';
  const f = S.ui.classes; const q = norm(f.q);
  let rows = byStatus(D.classes || [], f.status);
  if (f.year) rows = rows.filter((c) => String(c.school_year_id) === String(f.year));
  if (q) rows = rows.filter((c) => norm(`${c.name} ${c.level || ''}`).includes(q));
  const pg = paginate(rows, f.page, 9); f.page = pg.page;
  if (!rows.length) return empty('school', 'Aucune classe trouvée', (D.classes || []).length ? 'Modifiez vos filtres ou votre recherche.' : 'Créez la première classe.');
  return `<div class="ui-cards">${pg.items.map((c, i) => `<article class="ui-card ui-class ${c.is_active ? '' : 'is-off'}" style="--d:${i * 40}ms"><div class="ui-card-top"><div><h2>${esc(c.name)}</h2><p class="ui-card-sub">${esc(c.level || 'Niveau non précisé')} · ${esc(c.school_year)}</p>${c.principal_teacher_name ? `<p class="ui-card-sub"><strong>Professeur principal :</strong> ${esc(c.principal_teacher_name)}</p>` : `<p class="ui-card-sub">Aucun professeur principal désigné</p>`}</div>${menu([can('classes.edit') && { act: 'class-edit', label: 'Modifier', icon: 'pencil', data: { id: c.id } }, can('students.view') && { act: 'class-students', label: 'Voir les élèves', icon: 'graduation-cap', data: { id: c.id } }, can('classes.edit') && { act: 'toggle', label: c.is_active ? 'Désactiver' : 'Réactiver', icon: c.is_active ? 'power' : 'rotate-ccw', danger: c.is_active, data: { entity: 'classes', id: c.id, next: !c.is_active, name: c.name } }, can('classes.delete') && { act: 'del', label: 'Supprimer définitivement', icon: 'trash', danger: true, data: { entity: 'classes', id: c.id, name: c.name } }])}</div>
    <div class="ui-class-n"><strong>${esc(c.student_count)}</strong><span>élève${c.student_count > 1 ? 's' : ''}</span></div><div class="ui-card-foot">${statusBadge(c.is_active, 'Active', 'Inactive')}${can('students.view') ? btn('Élèves', 'class-students', 'chevron-right', 'ghost', `data-id="${c.id}"`) : ''}</div></article>`).join('')}</div>${pager(pg, 'classes')}`;
}
function classNew() {
  const years = (D.years || []).filter((y) => y.is_active);
  formModal({ title: 'Créer une classe', submitLabel: 'Créer la classe', fields: `${field('Nom de la classe', input('name', { required: true, maxlength: 80, placeholder: 'Ex. Terminale S2' }))}${field('Niveau', input('level', { maxlength: 40, placeholder: 'Ex. Terminale' }))}${field('Année scolaire', select('school_year_id', years.map((y) => ({ value: y.id, label: y.label })), cur()?.id, 'required'))}${can('teachers.view') ? field('Professeur principal', select('principal_teacher_id', [{ value: '', label: 'À désigner plus tard' }, ...(D.teachers || []).filter((t) => t.is_active).map((t) => ({ value: t.id, label: t.full_name }))], '', '')) : ''}`,
    onSubmit: async (fd, m) => { await api('/api/admin/classes', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), level: fd.get('level'), school_year_id: fd.get('school_year_id'), ...(can('teachers.view') ? { principal_teacher_id: fd.get('principal_teacher_id') || null } : {}) }) }); m.close(); await mutate(async () => {}, 'Classe créée.'); } });
}
function classEdit(id) {
  const c = (D.classes || []).find((x) => String(x.id) === String(id)); if (!c) return;
  formModal({ title: 'Modifier la classe', fields: `${field('Nom de la classe', input('name', { required: true, maxlength: 80, value: c.name }))}${field('Niveau', input('level', { maxlength: 40, value: c.level || '' }))}${can('teachers.view') ? field('Professeur principal', select('principal_teacher_id', [{ value: '', label: 'Aucun professeur principal' }, ...(D.teachers || []).filter((t) => t.is_active).map((t) => ({ value: t.id, label: t.full_name }))], c.principal_teacher_id || '', '')) : ''}<p class="ui-hint">Année scolaire : ${esc(c.school_year)} (non modifiable).</p>`,
    onSubmit: async (fd, m) => { await api(`/api/admin/classes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name: fd.get('name'), level: fd.get('level'), ...(can('teachers.view') ? { principal_teacher_id: fd.get('principal_teacher_id') || null } : {}) }) }); m.close(); await mutate(async () => {}, 'Classe mise à jour.'); } });
}

/* ============================== VUE : Matières ============================== */
function vSubjects() {
  return pageHead('Matières', 'Disciplines et modalités d’évaluation', can('subjects.create') ? btn('Nouvelle matière', 'subject-new', 'plus') : '') + need(() => `${filterBar('subjects', [{ key: 'status', label: 'Statut', all: 'Tous les statuts', options: STATUS_OPTS }])}<div id="list">${lSubjects()}</div>`);
}
function lSubjects() {
  if (!S.loaded) return '';
  const f = S.ui.subjects; const q = norm(f.q);
  let rows = byStatus(D.subjects || [], f.status);
  if (q) rows = rows.filter((s) => norm(`${s.name} ${s.has_composition ? 'composition' : 'sans composition'}`).includes(q));
  const pg = paginate(rows, f.page, 12); f.page = pg.page;
  if (!rows.length) return empty('book-open', 'Aucune matière trouvée', (D.subjects || []).length ? 'Modifiez vos filtres ou votre recherche.' : 'Créez la première matière.');
  return `<div class="ui-table-card"><table class="ui-table"><thead><tr><th>Matière</th><th>Composition</th><th>Affectations</th><th>Statut</th><th class="ui-th-act"><span class="sr-only">Actions</span></th></tr></thead><tbody>${pg.items.map((s) => {
    const as = (D.assignments || []).filter((a) => a.subject_id === s.id);
    return `<tr><td data-label="Matière"><strong>${esc(s.name)}</strong></td><td data-label="Composition">${s.has_composition ? badge('Oui', 'green') : badge('Non', 'gray')}</td><td data-label="Affectations">${D.assignments ? as.length : '—'}</td><td data-label="Statut">${statusBadge(s.is_active, 'Active', 'Inactive')}</td><td class="ui-td-act">${menu([can('subjects.edit') && { act: 'subject-edit', label: 'Modifier', icon: 'pencil', data: { id: s.id } }, can('subjects.edit') && { act: 'toggle', label: s.is_active ? 'Désactiver' : 'Réactiver', icon: s.is_active ? 'power' : 'rotate-ccw', danger: s.is_active, data: { entity: 'subjects', id: s.id, next: !s.is_active, name: s.name } }, can('subjects.delete') && { act: 'del', label: 'Supprimer définitivement', icon: 'trash', danger: true, data: { entity: 'subjects', id: s.id, name: s.name } }])}</td></tr>`; }).join('')}</tbody></table>${pager(pg, 'subjects')}</div>`;
}
function subjectNew() {
  formModal({ title: 'Nouvelle matière', submitLabel: 'Créer la matière', fields: `${field('Nom de la matière', input('name', { required: true, maxlength: 100 }))}${field('Cette matière admet-elle une composition ?', select('has_composition', [{ value: 'true', label: 'Oui' }, { value: 'false', label: 'Non' }], 'true', 'required'))}`,
    onSubmit: async (fd, m) => { await api('/api/admin/subjects', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), has_composition: fd.get('has_composition') === 'true' }) }); m.close(); await mutate(async () => {}, 'Matière créée.'); } });
}
function subjectEdit(id) {
  const s = (D.subjects || []).find((x) => String(x.id) === String(id)); if (!s) return;
  formModal({ title: 'Modifier la matière', fields: `${field('Nom de la matière', input('name', { required: true, maxlength: 100, value: s.name }))}${field('Cette matière admet-elle une composition ?', select('has_composition', [{ value: 'true', label: 'Oui' }, { value: 'false', label: 'Non' }], s.has_composition ? 'true' : 'false', 'required'))}`,
    onSubmit: async (fd, m) => { await api(`/api/admin/subjects/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name: fd.get('name'), has_composition: fd.get('has_composition') === 'true' }) }); m.close(); await mutate(async () => {}, 'Matière mise à jour.'); } });
}

/* ============================== VUE : Affectations ============================== */
const termsFor = (classId) => { const c = (D.classes || []).find((x) => String(x.id) === String(classId)); return (D.terms || []).filter((t) => !t.is_closed && (!c || t.school_year_id === c.school_year_id)); };
function vAssignments() {
  return pageHead('Affectations', 'Matière, classe, professeur et coefficient par semestre', can('subjects.edit') ? btn('Nouvelle affectation', 'assign-new', 'plus') : '') + need(() => `<div class="ui-filters">${['cls', 'term'].map((k) => `<select class="ui-input ui-filter-select" data-filter="assignments.${k}" aria-label="${k === 'cls' ? 'Classe' : 'Semestre'}"><option value="">${k === 'cls' ? 'Toutes les classes' : 'Tous les semestres'}</option>${(k === 'cls' ? activeClasses().map((c) => ({ value: c.id, label: classLabel(c) })) : [...new Set((D.assignments || []).map((a) => a.term_name))].map((n) => ({ value: n, label: n }))).map((o) => `<option value="${esc(o.value)}" ${String(S.ui.assignments[k]) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`).join('')}</div><div id="list">${lAssignments()}</div>`);
}
function lAssignments() {
  if (!S.loaded) return '';
  const f = S.ui.assignments; let rows = D.assignments || [];
  if (f.cls) rows = rows.filter((a) => String(a.class_id) === String(f.cls));
  if (f.term) rows = rows.filter((a) => a.term_name === f.term);
  const pg = paginate(rows, f.page, 15); f.page = pg.page;
  if (!rows.length) return empty('link', 'Aucune affectation', 'Associez une matière à une classe, un professeur et un coefficient.');
  return `<div class="ui-table-card"><table class="ui-table"><thead><tr><th>Classe</th><th>Matière</th><th>Semestre</th><th>Professeur</th><th>Coef.</th><th>Composition</th><th class="ui-th-act"><span class="sr-only">Actions</span></th></tr></thead><tbody>${pg.items.map((a) => `<tr><td data-label="Classe"><strong>${esc(a.class_name)}</strong></td><td data-label="Matière">${esc(a.subject_name)}</td><td data-label="Semestre">${esc(a.term_name)}</td><td data-label="Professeur">${a.teacher_name ? esc(a.teacher_name) : badge('Non attribué', 'orange')}</td><td data-label="Coef.">${esc(a.coefficient)}</td><td data-label="Composition">${a.has_composition ? 'Oui' : 'Non'}</td><td class="ui-td-act">${can('subjects.edit') ? `<button type="button" class="ui-icon-btn" data-act="assign-edit" data-id="${a.id}" aria-label="Modifier">${icon('pencil')}</button>` : ''}</td></tr>`).join('')}</tbody></table>${pager(pg, 'assignments')}</div>`;
}
function assignForm(existing) {
  const classes = activeClasses(); const subjects = (D.subjects || []).filter((s) => s.is_active); const teachers = (D.teachers || []).filter((t) => t.is_active);
  const ec = existing ? (D.classes || []).find((c) => c.id === existing.class_id) : null;
  const et = existing && ec ? (D.terms || []).find((t) => t.school_year_id === ec.school_year_id && t.name === existing.term_name) : null;
  const firstClass = existing ? existing.class_id : classes[0]?.id;
  const termOpts = (cid) => termsFor(cid).map((t) => ({ value: t.id, label: `${t.school_year} · ${t.name}` }));
  const lock = existing ? 'disabled' : 'required';
  const m = formModal({ title: existing ? 'Modifier l’affectation' : 'Nouvelle affectation', submitLabel: existing ? 'Mettre à jour' : 'Enregistrer l’affectation',
    fields: `<div class="ui-row">${field('Classe', select('class_id', classes.concat(ec && !ec.is_active ? [ec] : []).map((c) => ({ value: c.id, label: classLabel(c) })), firstClass, lock))}${field('Matière', select('subject_id', subjects.map((s) => ({ value: s.id, label: s.name })), existing?.subject_id, lock))}</div><div class="ui-row">${field('Semestre', select('term_id', termOpts(firstClass), et?.id, lock))}${field('Professeur', select('teacher_id', [{ value: '', label: 'Non attribué' }, ...teachers.map((t) => ({ value: t.id, label: `${t.full_name} — ${t.email}` }))], existing?.teacher_id || ''))}</div>${field('Coefficient de cette affectation', input('coefficient', { type: 'number', min: 1, max: 8, step: 1, required: true, value: existing?.coefficient ?? 1 }))}<p class="ui-hint">Le coefficient est propre à cette affectation et peut varier d’une classe à l’autre.</p><p class="ui-dup hidden" id="dup-hint"></p>`,
    onSubmit: async (fd, mm) => {
      const body = { class_id: existing ? existing.class_id : fd.get('class_id'), subject_id: existing ? existing.subject_id : fd.get('subject_id'), term_id: existing ? et?.id : fd.get('term_id'), teacher_id: fd.get('teacher_id') || null, coefficient: Number(fd.get('coefficient')) };
      if (!body.term_id) throw new Error('Aucun semestre disponible pour cette classe.');
      await api('/api/admin/class-subjects', { method: 'POST', body: JSON.stringify(body) }); mm.close(); await mutate(async () => {}, existing ? 'Affectation mise à jour.' : 'Affectation enregistrée.');
    } });
  const form = m.el.querySelector('form'); const hint = m.el.querySelector('#dup-hint'); const submit = m.el.querySelector('[data-submit] span:last-child');
  const check = () => {
    if (existing) return;
    const cid = form.class_id.value, sid = form.subject_id.value, tid = form.term_id.value;
    const term = (D.terms || []).find((t) => String(t.id) === tid);
    const dup = (D.assignments || []).find((a) => String(a.class_id) === cid && String(a.subject_id) === sid && term && a.term_name === term.name);
    hint.classList.toggle('hidden', !dup); submit.textContent = dup ? 'Mettre à jour l’existante' : 'Enregistrer l’affectation';
    if (dup) hint.textContent = `Cette matière est déjà affectée à cette classe pour ce semestre (coefficient ${dup.coefficient}). L’enregistrement mettra à jour l’affectation existante.`;
  };
  form.addEventListener('change', (e) => { if (e.target.name === 'class_id') { form.term_id.innerHTML = termOpts(e.target.value).map((o) => `<option value="${o.value}">${esc(o.label)}</option>`).join(''); } check(); });
  check();
}

/* ============================== VUE : Bulletins scolaires ============================== */
function vBulletins() {
  const state = S.ui.bulletins;
  const classes = activeClasses();
  if (!classes.some((c) => String(c.id) === String(state.classId))) state.classId = String(classes[0]?.id || '');
  const selectedClass = classes.find((c) => String(c.id) === String(state.classId));
  const terms = (D.terms || []).filter((t) => !selectedClass || String(t.school_year_id) === String(selectedClass.school_year_id));
  if (!terms.some((t) => String(t.id) === String(state.termId))) state.termId = String(terms[0]?.id || '');
  const data = state.data;
  const results = data?.results || [];
  const ranked = results.filter((r) => r.general_average !== null).slice().sort((a, b) => Number(b.general_average) - Number(a.general_average));
  const rankFor = (row) => row.general_average === null ? '—' : `${ranked.filter((r) => Number(r.general_average) > Number(row.general_average)).length + 1}${ranked.filter((r) => Number(r.general_average) > Number(row.general_average)).length === 0 ? 'er' : 'e'}`;
  const actions = data ? btn('Télécharger tous les bulletins', 'bulletins-pdf', 'file-down') : '';
  return pageHead('Bulletins scolaires', 'Générez les bulletins individuels de toute une classe en un seul document PDF.', actions) + need(() => `
    <section class="bltn-hub">
      <div class="bltn-hub-intro"><div class="bltn-hub-mark">${icon('graduation-cap')}</div><div><span class="bltn-hub-kicker">ÉDITION SCOLAIRE</span><h2>Centre de création des bulletins</h2><p>Choisissez une classe et une période pour préparer les bulletins à partir des notes enregistrées.</p></div></div>
      <div class="bltn-hub-filters">
        <label><span>Classe</span><select class="ui-input" data-bulletin-class>${classes.map((c) => `<option value="${esc(c.id)}" ${String(c.id) === String(state.classId) ? 'selected' : ''}>${esc(classLabel(c))}</option>`).join('')}</select></label>
        <label><span>Semestre</span><select class="ui-input" data-bulletin-term ${terms.length ? '' : 'disabled'}>${terms.map((t) => `<option value="${esc(t.id)}" ${String(t.id) === String(state.termId) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
        <button type="button" class="ui-btn ui-btn--primary" data-act="bulletins-load" ${!classes.length || !terms.length ? 'disabled' : ''}>${icon('sparkles')}<span>Préparer les bulletins</span></button>
      </div>
      ${!classes.length ? empty('school', 'Aucune classe active', 'Créez ou réactivez une classe pour commencer.') : !terms.length ? empty('calendar-x', 'Aucun semestre disponible', 'Ajoutez un semestre à l’année scolaire de cette classe.') : ''}
      ${data ? `
        <div class="bltn-hub-stats">
          <div><span>Classe</span><strong>${esc(data.class)}</strong></div>
          <div><span>Semestre</span><strong>${esc(data.term)}</strong></div>
          <div><span>Élèves</span><strong>${results.length}</strong></div>
          <div><span>Résultats complets</span><strong>${results.filter((r) => r.complete).length}/${results.length}</strong></div>
        </div>
        <div class="bltn-hub-list-head"><div><h3>Liste des bulletins</h3><p>Un bulletin par élève. Les moyennes non calculables restent indiquées « À compléter ».</p></div><span class="bltn-hub-count">${results.length} élève(s)</span></div>
        <div class="ui-table-card"><table class="ui-table"><thead><tr><th>Élève</th><th>Moyenne</th><th>Rang</th><th>État</th><th>Aperçu</th><th>Observation du conseil de classe</th></tr></thead><tbody>${results.map((r) => `<tr><td><strong>${esc(r.first_name)} ${esc(r.last_name)}</strong></td><td><strong>${r.general_average === null ? '—' : Number(r.general_average).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2}) + '/20'}</strong></td><td>${rankFor(r)}</td><td>${r.complete ? badge('Prêt', 'green') : badge('À compléter', 'orange')}</td><td><button type="button" class="ghost-button prof-row-action" data-act="bulletin-preview" data-id="${esc(r.student_id)}">Aperçu</button></td><td class="bltn-observation-cell"><textarea class="ui-input bltn-observation-input" data-observation-input="${esc(r.student_id)}" maxlength="1500" rows="2" placeholder="Observation du conseil de classe…">${esc(r.observation || '')}</textarea><button type="button" class="ui-btn ui-btn--ghost bltn-observation-save" data-act="bulletin-observation-save" data-id="${esc(r.student_id)}">${icon('save')}<span>Enregistrer</span></button></td></tr>`).join('')}</tbody></table></div>
        <div class="bltn-hub-bottom"><span>${icon('shield-check')} Les bulletins sont générés à partir des résultats enregistrés. Aucune note n’est modifiée.</span><button type="button" class="ui-btn ui-btn--primary" data-act="bulletins-pdf">${icon('download')}<span>Générer le PDF de la classe</span></button></div>
      ` : ''}
    </section>`);
}
async function saveBulletinObservation(id) {
  const state = S.ui.bulletins;
  const field = document.querySelector(`[data-observation-input="${CSS.escape(String(id))}"]`);
  const result = state.data?.results?.find((row) => String(row.student_id) === String(id));
  if (!field || !result) return;
  const observation = field.value.trim();
  await api('/api/admin/bulletin-observations', { method: 'PUT', body: JSON.stringify({ class_id: state.classId, term_id: state.termId, student_id: id, observation }) });
  result.observation = observation;
  toast('Observation du conseil de classe enregistrée.', 'success');
}
async function loadClassBulletins() {
  if (!(can('reports.view') || can('reports.generate') || can('grades.view'))) {
    toast('Vous n’avez pas la permission de générer les bulletins.', 'error'); return;
  }
  const { classId, termId } = S.ui.bulletins;
  if (!classId || !termId) { toast('Sélectionnez une classe et un semestre.', 'info'); return; }
  const data = await api(`/api/admin/results?class_id=${encodeURIComponent(classId)}&term_id=${encodeURIComponent(termId)}`);
  S.ui.bulletins.data = data;
  renderRoute(false);
}
async function previewClassBulletin(id) {
  const state = S.ui.bulletins;
  const result = state.data?.results?.find((row) => String(row.student_id) === String(id));
  if (!result || !state.data) return;
  const classe = (D.classes || []).find((c) => String(c.id) === String(state.classId));
  const student = {
    id: result.student_id, first_name: result.first_name, last_name: result.last_name,
    class_name: state.data.class, school_year: classe?.school_year || ''
  };
  await showAdminBulletin({ student, classId: state.classId, termId: state.termId, api });
}
function exportClassBulletins() {
  const state = S.ui.bulletins;
  if (!state.data?.results?.length) { toast('Préparez d’abord les bulletins de la classe.', 'info'); return; }
  const classe = (D.classes || []).find((c) => String(c.id) === String(state.classId));
  const term = (D.terms || []).find((t) => String(t.id) === String(state.termId));
  downloadClassBulletins(state.data, { schoolYear: classe?.school_year || '', className: classe?.name || state.data.class, termName: term?.name || state.data.term });
}

/* ============================== VUE : Résultats ============================== */
function vResults() {
  const f = S.ui.results;
  return pageHead('Résultats & Statistiques', 'Pilotage pédagogique basé sur les données réelles', `
    ${btn('Exporter Excel', 'pilotage-excel', 'download', 'ghost')}
    ${btn('Générer le rapport annuel', 'pilotage-pdf', 'file-text', 'primary')}
  `) + need(() => {
    const years = D.years || [];
    if (!years.length) return empty('calendar-days', 'Aucune année scolaire', 'Créez une année scolaire pour consulter les résultats.');
    if (!f.year) f.year = String((years.find((year) => year.is_current) || years[0]).id);
    const yearClasses = (D.classes || []).filter((classRow) => String(classRow.school_year_id) === String(f.year));
    const series = [...new Set(yearClasses.map((classRow) => classRow.level).filter(Boolean))];
    return `<form class="ui-filters pilotage-filters" data-pilotage-form>
      <select class="ui-input ui-filter-select" name="year" aria-label="Année scolaire">${years.map((year) => `<option value="${year.id}" ${String(year.id) === f.year ? 'selected' : ''}>${esc(year.label)}</option>`).join('')}</select>
      <select class="ui-input ui-filter-select" name="period" aria-label="Période"><option value="annual" ${f.period === 'annual' ? 'selected' : ''}>Année complète</option><option value="semester1" ${f.period === 'semester1' ? 'selected' : ''}>Semestre 1</option><option value="semester2" ${f.period === 'semester2' ? 'selected' : ''}>Semestre 2</option></select>
      <select class="ui-input ui-filter-select" name="cls" aria-label="Classe"><option value="">Toutes les classes</option>${yearClasses.map((classRow) => `<option value="${classRow.id}" ${String(classRow.id) === f.cls ? 'selected' : ''}>${esc(classRow.name)}</option>`).join('')}</select>
      ${series.length ? `<select class="ui-input ui-filter-select" name="series" aria-label="Série"><option value="">Toutes les séries</option>${series.map((value) => `<option value="${esc(value)}" ${String(value) === f.series ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select>` : ''}
      <select class="ui-input ui-filter-select" name="threshold" aria-label="Seuil de moyenne"><option value="" ${!f.threshold ? 'selected' : ''}>Tous les seuils</option><option value="12" ${f.threshold === '12' ? 'selected' : ''}>À partir de 12/20</option><option value="14" ${f.threshold === '14' ? 'selected' : ''}>À partir de 14/20</option><option value="16" ${f.threshold === '16' ? 'selected' : ''}>À partir de 16/20</option></select>
      <label class="ui-search pilotage-search">${icon('search')}<input type="search" name="search" value="${esc(f.search)}" placeholder="Rechercher un élève…" aria-label="Rechercher un élève"></label>
      <select class="ui-input ui-filter-select" name="sort" aria-label="Ordre du classement"><option value="desc" ${f.sort === 'desc' ? 'selected' : ''}>Moyenne décroissante</option><option value="asc" ${f.sort === 'asc' ? 'selected' : ''}>Moyenne croissante</option></select>
      <button class="ui-btn ui-btn--ghost" type="button" data-act="pilotage-reset">${icon('rotate-ccw')}<span>Réinitialiser</span></button>
    </form><div id="list">${lResults()}</div>`;
  });
}
function lResults() {
  const f = S.ui.results; const r = f.data;
  if (!r) return empty('bar-chart', 'Données prêtes', 'Les statistiques réelles s’affichent automatiquement.');
  if (r.loading) return skeleton(5);
  if (r.error) return empty('triangle-alert', 'Impossible de charger les résultats', r.error);
  if (r.empty) return empty('bar-chart', 'Aucun résultat disponible', 'Aucune donnée exploitable n’est disponible pour ces filtres.');
  const s = r.stats;
  const cards = [
    ['graduation-cap','Élèves inscrits',s.total_enrolled,`${s.active_enrolled} actifs · ${s.inactive_enrolled} inactifs · ${s.archived_enrolled} archivés`],
    ['circle-check','Moyenne ≥ 12',s.at_least_threshold,`${s.success_rate === null ? '—' : s.success_rate.toFixed(1) + ' %'} de réussite`],
    ['triangle-alert','Moyenne < 12',s.below_threshold,`${s.unevaluated} élève(s) sans moyenne`],
    ['activity','Moyenne générale',s.establishment_average === null ? '—' : s.establishment_average.toFixed(2),`${s.evaluated} moyenne(s) exploitable(s)`],
    ['bar-chart','Meilleure moyenne',s.best_average === null ? '—' : s.best_average.toFixed(2),s.best_student ? `${s.best_student}${s.best_class ? ` · ${s.best_class}` : ''}` : 'Aucun résultat'],
    ['school','Classes évaluées',s.evaluated_classes,`${r.classes.length} classe(s) concernée(s)`]
  ];
  const statsHtml = `<div class="ui-stats pilotage-stats">${cards.map(([ic,label,value,sub],i) => `<article class="ui-stat" style="--d:${i * 55}ms"><span class="ui-stat-ic">${icon(ic)}</span><span class="ui-stat-label">${esc(label)}</span><strong class="ui-stat-val">${esc(value)}</strong><span class="ui-stat-sub">${esc(sub)}</span></article>`).join('')}</div>`;
  const colors = ['#15966A','#2456A6','#E9A23B','#DC5555'];
  let cumulative = 0;
  const stops = r.distribution.map((item,i) => { const start = cumulative; cumulative += s.evaluated ? item.count / s.evaluated * 360 : 0; return `${colors[i]} ${start}deg ${cumulative}deg`; }).join(', ');
  const distributionHtml = `<section class="ui-card pilotage-card"><h2>Répartition des moyennes</h2><p class="ui-card-sub">${esc(r.year.label)} · ${esc(r.period === 'annual' ? 'Année complète' : r.period === 'semester1' ? 'Semestre 1' : 'Semestre 2')}</p><div class="pilotage-donut-wrap"><div class="pilotage-donut" style="--donut:${stops || '#EEF1F6 0deg 360deg'}"><span>${s.evaluated}<small>évalués</small></span></div><div class="pilotage-legend">${r.distribution.map((item,i) => { const pct = s.evaluated ? item.count / s.evaluated * 100 : 0; return `<div><i style="background:${colors[i]}"></i><span><strong>${esc(item.name)}</strong><small>${item.count} élève(s) · ${pct.toFixed(1)} %</small></span></div>`; }).join('')}</div></div></section>`;
  const thresholdHtml = `<section class="ui-card pilotage-card"><h2>Répartition selon le seuil</h2><p class="ui-card-sub">Seuil retenu : ${r.threshold}/20</p><div class="pilotage-threshold">${[
    {label:`≥ ${r.threshold}/20`,count:s.at_least_threshold,color:'#15966A'},
    {label:`< ${r.threshold}/20`,count:s.below_threshold,color:'#DC5555'}
  ].map((item) => { const pct = s.evaluated ? item.count / s.evaluated * 100 : 0; return `<div class="pilotage-threshold-row"><span>${esc(item.label)}</span><div><i style="width:${pct}%;background:${item.color}"></i></div><strong>${item.count}</strong></div>`; }).join('')}</div></section>`;
  const rankingHtml = `<section class="ui-card pilotage-card"><h2>Classement général</h2><p class="ui-card-sub">${r.ranking_total} élève(s) correspondant aux filtres</p>${r.ranking.length ? `<div class="ui-table-card"><div class="ui-scroll"><table class="ui-table"><thead><tr><th>Rang</th><th>Élève</th><th>Classe</th><th>Série</th><th>Moyenne</th><th>Mention</th></tr></thead><tbody>${r.ranking.map((row) => `<tr class="${row.rank <= 3 ? 'pilotage-top-row' : ''}"><td><strong>${row.rank === null ? '—' : row.rank}</strong></td><td><strong>${esc(row.first_name)} ${esc(row.last_name)}</strong></td><td>${esc(row.class_name)}</td><td>${esc(row.series || '—')}</td><td>${row.general_average === null ? badge('Incomplet','orange') : badge(row.general_average.toFixed(2),row.general_average >= 12 ? 'green':'red')}</td><td>${esc(row.mention)}</td></tr>`).join('')}</tbody></table></div><div class="ui-pager"><span>Page ${r.page} / ${r.pages}</span><div><button type="button" class="ui-icon-btn" data-act="pilotage-page" data-page="${r.page - 1}" ${r.page <= 1 ? 'disabled' : ''}>${icon('chevron-left')}</button><button type="button" class="ui-icon-btn" data-act="pilotage-page" data-page="${r.page + 1}" ${r.page >= r.pages ? 'disabled' : ''}>${icon('chevron-right')}</button></div></div></div>` : empty('graduation-cap','Aucun élève trouvé','Modifiez les filtres pour élargir la recherche.')}</section>`;
  const classHtml = `<section class="ui-card pilotage-card"><h2>Performances par classe</h2><p class="ui-card-sub">Effectifs, moyennes et taux de réussite réels</p>${r.classes.length ? `<div class="ui-scroll"><table class="ui-table"><thead><tr><th>Classe</th><th>Inscrits</th><th>Évalués</th><th>Moyenne</th><th>≥ ${r.threshold}</th><th>Taux</th><th>Premier</th></tr></thead><tbody>${r.classes.map((row) => `<tr><td><strong>${esc(row.name)}</strong></td><td>${row.enrolled}</td><td>${row.evaluated}</td><td>${row.average === null ? '—' : row.average.toFixed(2)}</td><td>${row.at_least_threshold}</td><td>${row.success_rate === null ? '—' : row.success_rate.toFixed(1) + ' %'}</td><td>${esc(row.first_student || '—')}</td></tr>`).join('')}</tbody></table></div>` : empty('school','Aucune classe évaluée')}</section>`;
  const subjectHtml = `<section class="ui-card pilotage-card"><h2>Performances par matière</h2><p class="ui-card-sub">Calculées avec les coefficients définis pour chaque affectation</p>${r.subjects.length ? `<div class="ui-scroll"><table class="ui-table"><thead><tr><th>Matière</th><th>Classes</th><th>Coef.</th><th>Moyenne</th><th>Meilleure</th><th>Plus faible</th><th>Évalués</th><th>&lt; ${r.threshold}</th></tr></thead><tbody>${r.subjects.map((row) => `<tr><td><strong>${esc(row.name)}</strong></td><td>${esc(row.classes.join(' · ') || '—')}</td><td>${row.coefficient}</td><td>${row.average === null ? '—' : row.average.toFixed(2)}</td><td>${row.best_average === null ? '—' : row.best_average.toFixed(2)}</td><td>${row.lowest_average === null ? '—' : row.lowest_average.toFixed(2)}</td><td>${row.evaluated}</td><td>${row.below_threshold}</td></tr>`).join('')}</tbody></table></div>` : empty('book-open','Aucune matière évaluée')}</section>`;
  const supportHtml = `<section class="ui-card pilotage-card"><h2>Élèves à accompagner</h2><p class="ui-card-sub">Suivi pédagogique, sans sanction automatique</p>${r.support.length ? `<div class="ui-scroll"><table class="ui-table"><thead><tr><th>Élève</th><th>Classe</th><th>Moyenne</th><th>Niveau</th><th>Matières les plus faibles</th></tr></thead><tbody>${r.support.map((row) => `<tr><td><strong>${esc(row.first_name)} ${esc(row.last_name)}</strong></td><td>${esc(row.class_name)}</td><td>${row.general_average.toFixed(2)}</td><td>${badge(row.level,row.general_average < 8 ? 'red' : row.general_average < 10 ? 'orange':'blue')}</td><td>${esc(row.difficulties.map((subject) => `${subject.name} (${subject.average.toFixed(2)})`).join(' · ') || '—')}</td></tr>`).join('')}</tbody></table></div>` : empty('circle-check','Aucun élève sous le seuil de 12','Les résultats actuels ne nécessitent aucun accompagnement identifié.')}</section>`;
  const evolutionHtml = r.evolution?.length ? `<section class="ui-card pilotage-card"><h2>Évolution des moyennes</h2><p class="ui-card-sub">Semestres réellement disponibles</p>${barChart(r.evolution.map((item) => ({label:item.label.replace('Semestre','S'),value:item.average === null ? 0 : Number(item.average.toFixed(2))})),{unit:'/20'})}</section>` : '';
  return statsHtml + `<div class="ui-grid ui-grid--2">${distributionHtml}${thresholdHtml}</div>${evolutionHtml ? `<div class="ui-grid">${evolutionHtml}</div>` : ''}${rankingHtml}<div class="ui-grid ui-grid--2">${classHtml}${subjectHtml}</div>${supportHtml}`;
}
async function runResults() {
  const f = S.ui.results; const form = document.querySelector('[data-pilotage-form]');
  if (form) {
    f.year = form.year.value; f.period = form.period.value; f.cls = form.cls.value;
    f.series = form.series?.value || ''; f.threshold = form.threshold.value;
    f.search = form.search.value; f.sort = form.sort.value;
  }
  f.page = 1; f.data = {loading:true}; refreshList();
  try {
    const params = new URLSearchParams();
    if (f.year) params.set('year_id',f.year);
    if (f.cls) params.set('class_id',f.cls);
    if (f.period) params.set('period',f.period);
    if (f.series) params.set('series',f.series);
    if (f.threshold) params.set('threshold',f.threshold);
    if (f.search) params.set('search',f.search);
    if (f.sort) params.set('sort',f.sort);
    params.set('page',String(f.page)); params.set('page_size','20');
    f.data = await api(`/api/admin/pilotage?${params}`);
  } catch (e) { f.data = {error:e.message}; }
  refreshList();
}

/* ============================== VUE : Administrateurs ============================== */
function vAdmins() {
  return pageHead('Administrateurs', 'Comptes d’administration et rôles', isPrincipal() ? btn('Nouvel administrateur', 'admin-new', 'plus') : '') + need(() => {
    const us = D.users || [];
    return `<div class="ui-cards">${us.map((u, i) => `<article class="ui-card" style="--d:${i * 40}ms"><div class="ui-card-top"><div class="ui-person"><span class="ui-avatar ui-avatar--lg">${esc(initials(u.full_name))}</span><span><strong>${esc(u.full_name)}</strong><small>${esc(u.email)}</small></span></div></div><div class="ui-tags">${badge(u.role_name === 'principal' ? 'Principal' : 'Pédagogique', u.role_name === 'principal' ? 'navy' : 'blue')}${u.is_active ? badge('Actif', 'green') : badge('Désactivé', 'neutral')}${u.must_change_password ? badge('Mot de passe à changer', 'orange') : ''}</div><p class="ui-line">${icon('activity')}Dernière connexion : ${esc(u.last_login ? fmtDateTime(u.last_login) : 'Jamais')}</p></article>`).join('')}</div>${us.length ? '' : empty('shield-check', 'Aucun administrateur')}
    <section class="ui-card ui-note">${icon('lock')}<div><h2>Gestion sécurisée des comptes</h2><p>Les comptes se créent avec le bouton « Nouvel administrateur » (réservé à l’administrateur principal) : le mot de passe temporaire n’est affiché qu’une seule fois et doit être changé à la première connexion. La désactivation et la gestion des permissions ne sont volontairement pas exposées dans l’interface. L’administrateur principal dispose de toutes les permissions ; l’administrateur pédagogique est limité à celles qui lui sont accordées.</p></div></section>`;
  });
}

/* ============================== VUE : Identifiants ============================== */
function vCredentials() {
  const admins = D.users || []; const teachers = D.teachers || [];
  return pageHead('Gestion des identifiants', 'Comptes administrateurs et professeurs', '') +
    '<section class="ui-card ui-note">' + icon('shield-check') + '<div><h2>Accès sécurisé aux comptes</h2><p>Les mots de passe actuels ne sont jamais consultables, même par l’administrateur principal. Vous pouvez toutefois générer un nouveau mot de passe temporaire pour un compte. Il sera affiché une seule fois et devra être changé à la prochaine connexion.</p></div></section>' +
    '<section class="ui-card"><div class="ui-card-top"><div><h2>Administrateurs</h2><p class="ui-card-sub">Comptes principaux et pédagogiques</p></div><span class="ui-count">' + admins.length + '</span></div>' +
    (admins.length ? '<div class="ui-table-card"><div class="ui-scroll"><table class="ui-table"><thead><tr><th>Nom</th><th>E-mail / identifiant</th><th>Rôle</th><th>État</th><th>Action</th></tr></thead><tbody>' +
      admins.map((u) => '<tr><td><strong>' + esc(u.full_name) + '</strong></td><td>' + esc(u.email) + '</td><td>' + esc(roleLabel(u.role_name)) + '</td><td>' + (u.is_active ? badge('Actif','green') : badge('Désactivé','neutral')) + '</td><td>' +
        (u.role_name === 'principal' || Number(u.id) === Number(S.user?.id) ? '<span class="ui-muted">Non réinitialisable ici</span>' : '<button type="button" class="ui-btn ui-btn--ghost" data-act="credential-reset" data-kind="admin" data-id="' + esc(u.id) + '" data-name="' + esc(u.full_name) + '">' + icon('refresh-ccw') + '<span>Réinitialiser</span></button>') +
      '</td></tr>').join('') + '</tbody></table></div></div>' : empty('shield-check','Aucun administrateur')) + '</section>' +
    '<section class="ui-card"><div class="ui-card-top"><div><h2>Professeurs</h2><p class="ui-card-sub">Comptes de connexion des enseignants</p></div><span class="ui-count">' + teachers.length + '</span></div>' +
    (teachers.length ? '<div class="ui-table-card"><div class="ui-scroll"><table class="ui-table"><thead><tr><th>Nom</th><th>E-mail / identifiant</th><th>État</th><th>Action</th></tr></thead><tbody>' +
      teachers.map((t) => '<tr><td><strong>' + esc(t.full_name) + '</strong></td><td>' + esc(t.email) + '</td><td>' + (t.is_active ? badge('Actif','green') : badge('Désactivé','neutral')) + '</td><td><button type="button" class="ui-btn ui-btn--ghost" data-act="credential-reset" data-kind="teacher" data-id="' + esc(t.id) + '" data-name="' + esc(t.full_name) + '">' + icon('refresh-ccw') + '<span>Réinitialiser</span></button></td></tr>').join('') +
      '</tbody></table></div></div>' : empty('presentation','Aucun professeur')) + '</section>';
}
async function resetCredential({kind,id,name}) {
  if (!isPrincipal()) throw new Error('Droits insuffisants.');
  const teacher = kind === 'teacher'; if (!teacher && kind !== 'admin') throw new Error('Type de compte invalide.');
  const ok = await confirmDialog({title:'Réinitialiser le mot de passe ?',message:'Un nouveau mot de passe temporaire sera créé pour <strong>' + esc(name) + '</strong>. L’ancien mot de passe cessera immédiatement de fonctionner.',confirmText:'Générer le nouveau mot de passe',danger:true});
  if (!ok) return;
  const endpoint = teacher ? '/api/admin/teachers/' : '/api/admin/users/';
  const data = await api(endpoint + encodeURIComponent(id) + '/reset-password',{method:'POST',body:'{}'});
  const password = data.temporary_password || data.tempPassword;
  if (!password) throw new Error('Le serveur n’a pas retourné le mot de passe temporaire.');
  await loadAll(); renderRoute(false);
  const accountEmail = teacher ? data.teacher?.email : (D.users || []).find((u) => String(u.id) === String(id))?.email;
  modal({title:'Nouveau mot de passe temporaire',size:'sm',body:'<p>Compte : <strong>' + esc(name) + '</strong></p>' + (accountEmail ? '<p>Identifiant : <strong>' + esc(accountEmail) + '</strong></p>' : '') + '<p class="ui-confirm-text">Copiez ce mot de passe et transmettez-le directement à son titulaire. Il ne sera plus affiché après fermeture de cette fenêtre.</p><div class="ui-secret"><code>' + esc(password) + '</code><button type="button" class="ui-icon-btn" data-copy="' + esc(password) + '" aria-label="Copier le mot de passe">' + icon('copy') + '</button></div>',footer:'<button type="button" class="ui-btn ui-btn--primary" data-close>Fermer</button>'});
}

/* ---- Création d'un administrateur (la sécurité reste côté serveur : rôle, permissions, validation) ---- */
const PW_SETS = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%&*?+='];
function secureIndex(max) { // tirage uniforme sans biais (rejet) avec le générateur cryptographique du navigateur
  const limit = Math.floor(0x100000000 / max) * max; const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % max;
}
function generateTempPassword(length = 16) {
  const all = PW_SETS.join(''); const chars = PW_SETS.map((set) => set[secureIndex(set.length)]);
  while (chars.length < length) chars.push(all[secureIndex(all.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) { const j = secureIndex(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}
const ADMIN_ROLE_OPTIONS = { pedagogical: 'Administrateur pédagogique', principal: 'Administrateur principal' };
const ADMIN_CREATE_ERRORS = {
  email_deja_utilise: 'Cette adresse e-mail est déjà utilisée par un autre compte.',
  droits_insuffisants: 'Vous n’avez pas les permissions nécessaires pour créer un administrateur.',
  role_non_autorise: 'La création de ce type de compte n’est pas autorisée depuis l’interface.',
  role_invalide: 'Le rôle sélectionné est invalide.',
  origine_refusee: 'Requête refusée : rechargez la page puis réessayez.',
  serveur_indisponible: 'Erreur serveur : réessayez dans un instant.',
  echec_creation: 'La création du compte a échoué. Aucun compte n’a été créé.'
};
function adminCreateMessage(error) {
  if (error.code === 'donnees_invalides' || error.code === 'mot_de_passe_faible') return error.message || 'Les données saisies sont invalides.';
  return ADMIN_CREATE_ERRORS[error.code] || error.message || 'La création du compte a échoué.';
}
function adminNew() {
  if (!isPrincipal()) { toast('Seul l’administrateur principal peut créer un compte administrateur.', 'error'); return; }
  const roles = (D.creatableRoles?.length ? D.creatableRoles : ['pedagogical']).filter((r) => ADMIN_ROLE_OPTIONS[r]);
  const roleHint = roles.length > 1 ? 'Le rôle principal donne tous les droits : à réserver aux personnes de confiance.' : 'Seul le rôle pédagogique peut être créé depuis l’interface.';
  let busy = false;
  const m = formModal({ title: 'Nouvel administrateur', submitLabel: 'Créer le compte',
    fields: `<fieldset class="ui-fieldset"><legend>Informations du compte</legend>
      ${field('Nom complet', input('full_name', { required: true, minlength: 2, maxlength: 100, autocomplete: 'off', placeholder: 'Ex. Awa Diop' }))}
      ${field('Adresse e-mail', input('email', { type: 'email', required: true, maxlength: 150, autocomplete: 'off', placeholder: 'prenom.nom@exemple.com' }))}
      ${field('Rôle administratif', select('role', roles.map((r) => ({ value: r, label: ADMIN_ROLE_OPTIONS[r] })), 'pedagogical', 'required'), roleHint)}</fieldset>
      <fieldset class="ui-fieldset"><legend>Mot de passe temporaire</legend>
      <div class="ui-field"><label class="ui-label" for="adm-pw">Mot de passe généré automatiquement</label>
      <div class="ui-pw"><input id="adm-pw" class="ui-input" name="temporary_password" type="password" readonly required autocomplete="new-password" spellcheck="false">
      <button type="button" class="ui-icon-btn" data-pw-toggle aria-pressed="false" aria-label="Afficher le mot de passe" title="Afficher / masquer">${icon('eye')}</button>
      <button type="button" class="ui-icon-btn" data-pw-copy aria-label="Copier le mot de passe" title="Copier">${icon('copy')}</button>
      <button type="button" class="ui-icon-btn" data-pw-regen aria-label="Générer un autre mot de passe" title="Générer un autre mot de passe">${icon('rotate-ccw')}</button></div>
      <span class="ui-hint">Le nouvel administrateur devra le changer dès sa première connexion.</span></div></fieldset>`,
    onSubmit: async (fd, modalRef) => {
      if (busy) return; busy = true; // empêche toute double soumission
      let d;
      try {
        d = await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ full_name: fd.get('full_name'), email: fd.get('email'), role: fd.get('role'), temporary_password: fd.get('temporary_password') }) });
      } catch (error) { busy = false; throw new Error(adminCreateMessage(error)); }
      const password = d.temporary_password || String(fd.get('temporary_password') || '');
      modalRef.close();
      await mutate(async () => {}, 'Compte administrateur créé avec succès.');
      adminCreated(d.user, password);
    } });
  const pw = m.el.querySelector('#adm-pw'); const toggle = m.el.querySelector('[data-pw-toggle]');
  const setVisible = (on) => { pw.type = on ? 'text' : 'password'; toggle.setAttribute('aria-pressed', String(on)); toggle.setAttribute('aria-label', on ? 'Masquer le mot de passe' : 'Afficher le mot de passe'); };
  const regen = () => { pw.value = generateTempPassword(); setVisible(false); };
  regen();
  toggle.addEventListener('click', () => setVisible(pw.type === 'password'));
  m.el.querySelector('[data-pw-regen]').addEventListener('click', regen);
  m.el.querySelector('[data-pw-copy]').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(pw.value); toast('Mot de passe copié.', 'info'); } catch { setVisible(true); toast('Copie impossible : sélectionnez le mot de passe manuellement.', 'error'); }
  });
}
function adminCreated(created, password) {
  let secret = password; let visible = false;
  const mask = '•'.repeat(16);
  const m = modal({ title: 'Compte administrateur créé', size: 'sm',
    body: `<dl class="ui-kv ui-kv--stack"><div><dt>Nom</dt><dd>${esc(created.full_name)}</dd></div><div><dt>Adresse e-mail</dt><dd>${esc(created.email)}</dd></div><div><dt>Rôle</dt><dd>${esc(roleLabel(created.role_name))}</dd></div></dl>
      <p class="ui-confirm-text">Transmettez ce mot de passe temporaire de manière sécurisée : <strong>il ne sera plus affiché</strong> après la fermeture de cette fenêtre. Le nouvel administrateur devra le changer à sa première connexion.</p>
      <div class="ui-secret"><code data-secret-value>${mask}</code><span class="ui-secret-actions">
      <button type="button" class="ui-icon-btn" data-secret-toggle aria-pressed="false" aria-label="Afficher le mot de passe">${icon('eye')}</button>
      <button type="button" class="ui-icon-btn" data-secret-copy aria-label="Copier le mot de passe">${icon('copy')}</button></span></div>`,
    footer: '<button type="button" class="ui-btn ui-btn--primary" data-close>J’ai transmis le mot de passe</button>',
    onClose: () => { secret = ''; const el = document.querySelector('[data-secret-value]'); if (el) el.textContent = mask; } });
  const code = m.el.querySelector('[data-secret-value]'); const toggle = m.el.querySelector('[data-secret-toggle]');
  toggle.addEventListener('click', () => { visible = !visible; code.textContent = visible ? secret : mask; toggle.setAttribute('aria-pressed', String(visible)); toggle.setAttribute('aria-label', visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'); });
  m.el.querySelector('[data-secret-copy]').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(secret); toast('Mot de passe copié.', 'info'); } catch { toast('Copie impossible : affichez le mot de passe puis recopiez-le.', 'error'); }
  });
}

/* ============================== VUE : Journal ============================== */
function vLogs() {
  return pageHead('Journal d’activité', 'Les 100 dernières actions (administrateurs et professeurs)') + need(() => `${filterBar('logs', [
    { key: 'actor', label: 'Utilisateur', all: 'Tous les utilisateurs', options: [{ value: 'administrateur', label: 'Administrateurs' }, { value: 'professeur', label: 'Professeurs' }] },
    { key: 'type', label: 'Type', all: 'Tous les types', options: [{ value: 'connexion', label: 'Connexions' }, { value: 'creation', label: 'Créations' }, { value: 'modification', label: 'Modifications' }, { value: 'securite', label: 'Sécurité' }, { value: 'autre', label: 'Autres' }] }])}<div id="list">${lLogs()}</div>`);
}
function lLogs() {
  if (!S.loaded) return '';
  const f = S.ui.logs; const q = norm(f.q);
  let rows = (D.logs || []).map((l) => ({ l, d: describe(l) }));
  if (f.actor) rows = rows.filter((x) => x.l.actor_type === f.actor);
  if (f.type) rows = rows.filter((x) => x.d.cat === f.type);
  if (q) rows = rows.filter((x) => norm(`${x.l.admin_name || ''} ${x.d.label} ${x.l.resource || ''}`).includes(q));
  const pg = paginate(rows, f.page, 20); f.page = pg.page;
  if (!rows.length) return empty('scroll-text', 'Aucun événement', 'Aucune activité ne correspond à ces critères.');
  let day = '';
  return `<div class="ui-timeline">${pg.items.map(({ l, d }) => { const dd = fmtDate(l.created_at); const sep = dd !== day ? `<h3 class="ui-day">${esc(dd)}</h3>` : ''; day = dd;
    return `${sep}<div class="ui-event ${d.important ? 'is-important' : ''}"><span class="ui-event-ic">${icon(d.icon)}</span><div class="ui-event-body"><strong>${esc(d.label)}</strong>${d.important ? badge('Important', 'orange') : ''}<small>${esc(l.admin_name || 'Compte supprimé')} · ${esc(l.actor_type || 'administrateur')} · ${esc(l.resource || '')}${l.ip_address ? ` · ${esc(l.ip_address)}` : ''}</small></div><time>${esc(new Date(l.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))}</time></div>`; }).join('')}</div>${pager(pg, 'logs')}`;
}

/* ============================== VUE : Sauvegardes ============================== */
function vBackups() {
  return pageHead('Sauvegardes', 'Export complet des données de la plateforme') + `<section class="ui-card ui-backup"><span class="ui-stat-ic ui-stat-ic--lg">${icon('database')}</span><div><h2>Télécharger une sauvegarde complète</h2><p>Génère un fichier JSON signé (somme de contrôle SHA-256) contenant l’ensemble des données scolaires et des comptes.</p>${S.lastBackup ? `<p class="ui-hint">Dernière sauvegarde téléchargée dans cette session : ${esc(fmtDateTime(S.lastBackup))}</p>` : ''}</div>${btn('Télécharger la sauvegarde', 'backup', 'download')}</section>
    <div class="ui-grid ui-grid--2"><section class="ui-card"><h2>Contenu de la sauvegarde</h2><ul class="ui-checklist"><li>${icon('circle-check')}Années, classes, élèves, inscriptions</li><li>${icon('circle-check')}Professeurs, matières, affectations, notes</li><li>${icon('circle-check')}Comptes administrateurs et permissions (hashs de mots de passe)</li><li>${icon('circle-check')}Journaux d’activité</li><li class="is-no">${icon('circle-x')}Sessions actives (exclues)</li></ul></section>
    <section class="ui-card"><h2>Précautions</h2><ul class="ui-checklist is-warn"><li>${icon('triangle-alert')}Le fichier contient des données personnelles et des hashs de mots de passe : conservez-le dans un emplacement chiffré et privé.</li><li>${icon('triangle-alert')}Ne l’envoyez jamais par messagerie ni ne le déposez dans Git.</li><li>${icon('info')}La restauration n’est pas proposée dans l’interface : elle doit être réalisée manuellement, d’abord sur une base de test, jamais automatiquement en production.</li></ul></section></div>` +
    `<section class="ui-card ui-danger-zone"><h2>${icon('alert-triangle')} Zone de suppression définitive</h2><p>Efface toutes les données scolaires de la base : années, classes, élèves, inscriptions, notes, professeurs, matières, emplois du temps, journaux et autres données applicatives. Les comptes administrateurs, leurs rôles, permissions et sessions seront conservés.</p><p class="ui-hint">Cette opération est irréversible. Le mot de passe de l’administrateur principal sera demandé et vérifié par le serveur.</p>${btn('Supprimer toutes les données', 'reset-school-data', 'trash-2', 'danger')}</section>`;
}
async function resetSchoolData() {
  formModal({
    title: 'Suppression définitive des données',
    size: 'sm',
    submitLabel: 'Supprimer définitivement',
    fields: `
      <div class="ui-alert ui-alert--red" role="alert">
        ${icon('alert-triangle')}
        <span><strong>Attention : action irréversible.</strong><small>Toutes les données scolaires seront effacées. Les comptes administrateurs, leurs rôles et leurs permissions seront conservés.</small></span>
      </div>
      ${field('Mot de passe administrateur principal', input('password', { type: 'password', required: true, autocomplete: 'current-password', placeholder: 'Saisis ton mot de passe' }))}
      ${field('Confirmation obligatoire', input('confirmation_text', { required: true, autocomplete: 'off', placeholder: 'SUPPRIMER TOUTES LES DONNÉES' }), 'Recopie exactement le texte affiché pour autoriser la suppression.')}
    `,
    onSubmit: async (fd, m) => {
      const password = String(fd.get('password') || '');
      const confirmationText = String(fd.get('confirmation_text') || '').trim();
      if (confirmationText !== 'SUPPRIMER TOUTES LES DONNÉES') {
        throw new Error('Le texte de confirmation ne correspond pas.');
      }
      await api('/api/admin/reset-school-data', {
        method: 'POST',
        body: JSON.stringify({ password, confirmation: 'SUPPRIMER TOUTES LES DONNÉES' })
      });
      m.close();
      D.students = []; D.teachers = []; D.classes = []; D.subjects = []; D.assignments = []; D.years = []; D.terms = [];
      S.ui.control = { yearId: '', loadedFor: '', data: null };
      await loadAll();
      go('accueil');
      toast('Toutes les données scolaires ont été supprimées. Les comptes administrateurs sont conservés.');
    }
  });
}
async function downloadBackup() {
  const ok = await confirmDialog({ title: 'Télécharger la sauvegarde ?', message: 'Ce fichier contient <strong>toutes les données et les hashs de mots de passe</strong>. Conservez-le dans un emplacement sécurisé et privé.', confirmText: 'Télécharger' });
  if (!ok) return;
  try {
    const response = await fetch('/api/admin/backup', { credentials: 'same-origin' });
    if (!response.ok) { const d = await response.json().catch(() => ({})); throw new Error(d.error || `Erreur ${response.status}`); }
    const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a');
    link.href = url; link.download = `sunu-moyenne-backup-${new Date().toISOString().slice(0, 10)}.json`; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    S.lastBackup = new Date().toISOString(); toast('Sauvegarde téléchargée. Conservez-la dans un emplacement sécurisé.'); renderRoute(false);
  } catch (e) { toast(e.message, 'error'); }
}

/* ============================== VUE : Mon compte ============================== */
function vAccount() {
  const u = S.user; const groups = {};
  (u.permissions || []).forEach((p) => { const [a, b] = p.split('.'); (groups[a] = groups[a] || []).push(b); });
  const GL = { students: 'Élèves', teachers: 'Professeurs', classes: 'Classes', subjects: 'Matières', grades: 'Notes', reports: 'Rapports', settings: 'Paramètres', admins: 'Administrateurs', roles: 'Rôles', sessions: 'Sessions', audit_logs: 'Journal' };
  return pageHead('Mon compte', 'Profil et sécurité') + `<div class="ui-grid ui-grid--2"><section class="ui-card"><div class="ui-profile"><span class="ui-avatar ui-avatar--xl">${esc(initials(u.full_name))}</span><div><h2>${esc(u.full_name)}</h2><p class="ui-card-sub">${esc(u.email)}</p>${badge(roleLabel(u.role_name), u.role_name === 'principal' ? 'navy' : 'blue')}</div></div>
    <div class="ui-card-foot">${btn('Changer mon mot de passe', 'pw', 'key-round')}${btn('Se déconnecter', 'logout', 'log-out', 'ghost')}</div></section>
    <section class="ui-card"><h2>Sécurité</h2><ul class="ui-checklist"><li>${icon('circle-check')}Session protégée par cookie sécurisé (inaccessible au JavaScript)</li><li>${icon('circle-check')}Mot de passe d’au moins 12 caractères exigé</li><li>${icon('circle-check')}Toutes vos actions sensibles sont journalisées</li></ul></section></div>
    <section class="ui-card"><h2>Mes permissions <span class="ui-count">${(u.permissions || []).length}</span></h2><div class="ui-perms">${Object.entries(groups).map(([k, v]) => `<div><strong>${esc(GL[k] || k)}</strong><div class="ui-tags">${v.map((x) => badge(x, 'neutral')).join('')}</div></div>`).join('') || empty('lock', 'Aucune permission')}</div></section>`;
}

/* ============================== Recherche globale ============================== */
function runSearch(value) {
  const q = norm(value.trim()); const box = $('search-results');
  if (q.length < 2) { box.classList.add('hidden'); return; }
  const hits = [];
  (D.students || []).filter((s) => norm(`${s.first_name} ${s.last_name}`).includes(q)).slice(0, 4).forEach((s) => hits.push({ ic: 'graduation-cap', t: `${s.first_name} ${s.last_name}`, s: 'Élève', route: 'eleves', key: 'students', q: `${s.first_name} ${s.last_name}` }));
  (D.teachers || []).filter((t) => norm(`${t.full_name} ${t.email}`).includes(q)).slice(0, 3).forEach((t) => hits.push({ ic: 'presentation', t: t.full_name, s: `Professeur · ${t.email}`, route: 'professeurs', key: 'teachers', q: t.full_name }));
  (D.classes || []).filter((c) => norm(c.name).includes(q)).slice(0, 3).forEach((c) => hits.push({ ic: 'school', t: c.name, s: `Classe · ${c.school_year}`, route: 'classes', key: 'classes', q: c.name }));
  (D.subjects || []).filter((s) => norm(`${s.name} ${s.has_composition ? 'composition' : 'sans composition'}`).includes(q)).slice(0, 3).forEach((s) => hits.push({ ic: 'book-open', t: s.name, s: 'Matière', route: 'matieres', key: 'subjects', q: s.name }));
  box.innerHTML = hits.length ? hits.map((h) => `<button type="button" class="ui-hit" data-act="search-go" data-route-name="${h.route}" data-key="${h.key}" data-q="${esc(h.q)}">${icon(h.ic)}<span><strong>${esc(h.t)}</strong><small>${esc(h.s)}</small></span></button>`).join('') : `<p class="ui-pop-empty">Aucun résultat pour « ${esc(value)} »</p>`;
  box.classList.remove('hidden');
}

/* ============================== Actions (délégation) ============================== */
function pilotageParams(includePage = false) {
  const f = S.ui.results; const params = new URLSearchParams();
  if (f.year) params.set('year_id', f.year);
  if (f.cls) params.set('class_id', f.cls);
  if (f.period) params.set('period', f.period);
  if (f.series) params.set('series', f.series);
  if (f.threshold) params.set('threshold', f.threshold);
  if (f.search) params.set('search', f.search);
  if (f.sort) params.set('sort', f.sort);
  if (includePage) { params.set('page', String(f.page)); params.set('page_size', '20'); }
  return params;
}
function downloadPilotagePdf() {
  const jsPDF = window.jspdf?.jsPDF;
  if (!jsPDF) { toast('La génération PDF n’est pas disponible dans ce navigateur.', 'error'); return; }
  if (!S.ui.results.data || S.ui.results.data.empty) { toast('Aucune donnée exploitable à exporter.', 'info'); return; }

  const r = S.ui.results.data; const s = r.stats;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const W = 210; const M = 15; const CW = W - M * 2;
  const C = { navy: [17, 34, 62], blue: [39, 91, 166], cyan: [69, 164, 190], ink: [35, 49, 69], muted: [105, 120, 140], line: [226, 232, 240], pale: [243, 247, 252], green: [24, 145, 103], orange: [224, 153, 54], red: [207, 76, 83], white: [255, 255, 255] };
  let y = 0;
  const periodLabel = r.period === 'annual' ? 'Année complète' : r.period === 'semester1' ? 'Semestre 1' : 'Semestre 2';
  const fmt = (v, digits = 2) => v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(digits);
  const setFill = (c) => doc.setFillColor(...c);
  const setText = (c) => doc.setTextColor(...c);
  const addPage = () => { doc.addPage(); y = 18; doc.setFillColor(...C.navy); doc.rect(0, 0, W, 7, 'F'); };
  const ensure = (h) => { if (y + h > 278) addPage(); };
  const section = (title, subtitle = '') => {
    ensure(subtitle ? 17 : 12);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); setText(C.navy); doc.text(title, M, y + 4);
    doc.setDrawColor(...C.line); doc.setLineWidth(.35); doc.line(M, y + 7, W - M, y + 7);
    y += 11;
    if (subtitle) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); setText(C.muted); doc.text(subtitle, M, y + 1); y += 5; }
  };
  const barRows = (title, rows, valueOf, labelOf, color, suffix = '', maxRows = 8) => {
    const list = (rows || []).filter((item) => Number.isFinite(Number(valueOf(item)))).slice(0, maxRows);
    if (!list.length) return;
    section(title);
    const max = Math.max(1, ...list.map((item) => Number(valueOf(item))));
    list.forEach((item) => {
      ensure(9);
      const label = String(labelOf(item) ?? '—');
      const value = Number(valueOf(item));
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); setText(C.ink);
      doc.text(doc.splitTextToSize(label, 47)[0], M, y + 3.2);
      const bx = M + 51; const bw = 103;
      setFill(C.pale); doc.roundedRect(bx, y, bw, 4.2, 2, 2, 'F');
      setFill(color); doc.roundedRect(bx, y, Math.max(value > 0 ? 1.2 : 0, bw * Math.max(0, value) / max), 4.2, 2, 2, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8); setText(C.ink);
      doc.text(`${suffix === ' élèves' ? Math.round(value).toLocaleString('fr-FR') : fmt(value, 2)}${suffix}`, W - M, y + 3.2, { align: 'right' });
      y += 8;
    });
    y += 3;
  };
  const kpi = (label, value, note, x, top, color) => {
    setFill(C.white); doc.setDrawColor(...C.line); doc.roundedRect(x, top, 57, 25, 2.5, 2.5, 'FD');
    setFill(color); doc.roundedRect(x, top, 2.2, 25, 1, 1, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); setText(C.muted); doc.text(label, x + 6, top + 6);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(15); setText(C.navy); doc.text(String(value), x + 6, top + 15);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); setText(C.muted);
    doc.text(doc.splitTextToSize(String(note || ''), 47)[0] || '', x + 6, top + 21);
  };

  // En-tête éditorial
  setFill(C.navy); doc.rect(0, 0, W, 49, 'F');
  setFill(C.blue); doc.rect(0, 46, W, 3, 'F');
  setFill(C.cyan); doc.circle(W - 18, 13, 22, 'F');
  setFill(C.navy); doc.circle(W - 18, 13, 17, 'F');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); setText([177, 202, 235]); doc.text('SUNU MOYENNE  /  PILOTAGE PÉDAGOGIQUE', M, 14);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(22); setText(C.white); doc.text('Rapport annuel', M, 27);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); setText([220, 231, 245]); doc.text(String(r.year?.label || 'Année scolaire'), M, 35);
  doc.setFontSize(8); doc.text(`${periodLabel}  ·  Généré le ${new Date().toLocaleDateString('fr-FR')}`, M, 42);
  y = 59;

  // Synthèse chiffrée
  section('SYNTHÈSE DE L’ÉTABLISSEMENT', 'Indicateurs calculés à partir des résultats disponibles et des filtres sélectionnés.');
  const kpis = [
    ['ÉLÈVES INSCRITS', s.total_enrolled, `${s.evaluated} évalués`, C.blue],
    ['MOYENNE GÉNÉRALE', `${fmt(s.establishment_average)} / 20`, `${s.evaluated} moyennes exploitées`, C.cyan],
    ['TAUX DE RÉUSSITE', s.success_rate === null ? '—' : `${fmt(s.success_rate, 1)} %`, `Seuil : ${r.threshold}/20`, C.green],
    ['SEUIL ATTEINT', s.at_least_threshold, 'Élèves ayant atteint le seuil', C.green],
    ['MOYENNE < SEUIL', s.below_threshold, `${s.unevaluated} sans moyenne`, C.orange],
    ['MEILLEURE MOYENNE', s.best_average === null ? '—' : `${fmt(s.best_average)} / 20`, s.best_student || 'Aucun résultat', C.blue]
  ];
  kpis.forEach((item, i) => kpi(item[0], item[1], item[2], M + (i % 3) * 60, y + Math.floor(i / 3) * 29, item[3]));
  y += 65;

  // Répartition des résultats : graphique en barres, comme dans le tableau de bord
  const distribution = (r.distribution || []).map((item) => ({
    name: item.name, count: Number(item.count || 0),
    percent: s.evaluated ? Number(item.count || 0) / s.evaluated * 100 : 0
  }));
  barRows('RÉPARTITION DES MOYENNES', distribution, (item) => item.count,
    (item) => `${item.name}  ·  ${item.percent.toFixed(1)} %`,
    C.blue, ' élèves', 6);

  // Comparaison au seuil retenu
  const thresholdRows = [
    { name: `Atteignent le seuil (à partir de ${r.threshold}/20)`, count: Number(s.at_least_threshold || 0) },
    { name: `Sous le seuil (en dessous de ${r.threshold}/20)`, count: Number(s.below_threshold || 0) }
  ];
  barRows('INDICATEUR DE RÉUSSITE', thresholdRows, (item) => item.count, (item) => item.name, C.green, ' élèves', 2);

  // Comparatifs classe et matière
  barRows('PERFORMANCES PAR CLASSE', r.classes || [], (item) => item.average ?? 0,
    (item) => `${item.name}  ·  ${item.evaluated}/${item.enrolled} évalués`, C.blue, '/20', 10);
  barRows('PERFORMANCES PAR MATIÈRE', r.subjects || [], (item) => item.average ?? 0,
    (item) => item.name, C.cyan, '/20', 10);

  // Évolution semestrielle disponible dans les statistiques du site
  if (r.evolution?.length) {
    barRows('ÉVOLUTION DES MOYENNES', r.evolution.filter((item) => item.average !== null),
      (item) => item.average, (item) => item.label, C.cyan, '/20', 6);
  }

  // Classement : le rapport indique clairement qu'il s'agit des lignes retournées par la recherche active.
  section('CLASSEMENT GÉNÉRAL', `Extrait du classement selon les filtres actifs · ${r.ranking_total || r.ranking?.length || 0} élève(s) correspondant aux critères.`);
  const cols = [M, M + 12, M + 76, M + 143];
  const header = () => {
    setFill(C.navy); doc.roundedRect(M, y, CW, 8, 1.5, 1.5, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); setText(C.white);
    ['RANG', 'ÉLÈVE', 'CLASSE', 'MOYENNE'].forEach((v, i) => doc.text(v, cols[i] + 2, y + 5.2));
    y += 10;
  };
  header();
  (r.ranking || []).slice(0, 20).forEach((row) => {
    ensure(8);
    if (y === 18) header();
    doc.setDrawColor(...C.line); doc.setLineWidth(.2); doc.line(M, y + 6, W - M, y + 6);
    doc.setFont('helvetica', row.rank <= 3 ? 'bold' : 'normal'); doc.setFontSize(7.5); setText(C.ink);
    doc.text(String(row.rank ?? '—'), cols[0] + 2, y + 4);
    doc.text(doc.splitTextToSize(`${row.first_name} ${row.last_name}`, 61)[0], cols[1] + 2, y + 4);
    doc.text(doc.splitTextToSize(String(row.class_name || '—'), 38)[0], cols[2] + 2, y + 4);
    doc.text(row.general_average === null ? '—' : `${fmt(row.general_average)} / 20`, cols[3] + 2, y + 4);
    y += 7;
  });
  if (!(r.ranking || []).length) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); setText(C.muted);
    doc.text('Aucun élève ne correspond aux filtres sélectionnés.', M, y + 4); y += 9;
  }

  // Pied de page cohérent sur chaque page
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...C.line); doc.setLineWidth(.35); doc.line(M, 286, W - M, 286);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); setText(C.muted);
    doc.text('SUNU MOYENNE  ·  Rapport de pilotage pédagogique', M, 291);
    doc.text(`Page ${p} / ${pages}`, W - M, 291, { align: 'right' });
  }

  const safeYear = String(r.year?.label || 'annee').replace(/[^a-z0-9_-]+/gi, '-');
  doc.setProperties({ title: `Rapport annuel SUNU MOYENNE ${r.year?.label || ''}`, subject: 'Résultats et statistiques pédagogiques', creator: 'SUNU MOYENNE' });
  doc.save(`rapport-annuel-sunu-moyenne-${safeYear}.pdf`);
  toast('Rapport annuel premium généré avec ses graphiques.');
}
const ACT = {
  ...TT.acts,
  menu: (d, el) => { const m = el.closest('.ui-menu'); const open = !m.classList.contains('is-open'); closeMenus(); m.classList.toggle('is-open', open); },
  goto: (d) => go(d.routeName),
  logout: async () => { try { await api('/api/admin/logout', { method: 'POST', body: '{}' }); } finally { S.user = null; show('login'); setPasswordVisible(false); } },
  pw: () => { $('change-cancel').classList.remove('hidden'); show('change'); },
  toggle: (d) => toggleEntity(d),
  del: (d) => deleteEntity(d),
  'year-new': yearNew, 'year-view': (d) => yearView(d.id), 'year-edit': (d) => yearEdit(d.id),
  'student-new': studentNew, 'student-import': studentImport, 'student-view': (d) => studentView(d.id), 'student-edit': (d) => studentEdit(d.id), 'student-bulletin': (d) => showAdminStudentBulletin(d.id),
  'control-load': () => { const form=document.querySelector('[data-control-form]'); const year=form?.querySelector('[name=year_id]')?.value||S.ui.control.yearId||cur()?.id; S.ui.control.yearId=String(year||''); S.ui.control.loadedFor=''; loadControl(year); },
  'grade-review': (d) => reviewGradeSubmission(d.id,d.status),
  'bulletins-load': loadClassBulletins, 'bulletins-pdf': exportClassBulletins, 'bulletin-preview': (d) => previewClassBulletin(d.id), 'bulletin-observation-save': (d) => saveBulletinObservation(d.id),
  'admin-new': adminNew,
  'credential-reset': resetCredential,
  'announcement-new': announcementNew, 'announcement-edit': announcementEdit, 'announcement-toggle': announcementToggle, 'announcement-delete': announcementDelete,
  'calendar-notification-read': calendarNotificationRead,
  'calendar-new': (d) => calendarForm(null,d.date||S.ui.calendar.selected), 'calendar-edit': (d) => calendarForm((D.calendar||[]).find(e=>String(e.id)===String(d.id))), 'calendar-status': calendarStatus, 'calendar-delete': calendarDelete,
  'calendar-select': (d) => { S.ui.calendar.selected=d.date; renderRoute(false); },
  'calendar-month': (d) => { const [y,m]=S.ui.calendar.month.split('-').map(Number); const x=new Date(y,m-1+Number(d.step),1); S.ui.calendar.month=x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0'); S.ui.calendar.selected=''; renderRoute(false); },
  'calendar-today': () => { S.ui.calendar.month=new Date().toISOString().slice(0,7); S.ui.calendar.selected=''; renderRoute(false); },
  'teacher-new': teacherNew, 'teacher-view': (d) => teacherView(d.id), 'teacher-edit': (d) => teacherEdit(d.id),
  'class-new': classNew, 'class-edit': (d) => classEdit(d.id),
  'class-students': (d) => { S.ui.students = { q: '', cls: d.id, year: '', status: '', page: 1 }; go('eleves'); },
  'subject-new': subjectNew, 'subject-edit': (d) => subjectEdit(d.id),
  'assign-new': () => assignForm(null), 'assign-edit': (d) => assignForm((D.assignments || []).find((a) => String(a.id) === String(d.id))),
  backup: downloadBackup,
  'reset-school-data': resetSchoolData,
  'search-go': (d) => { S.ui[d.key].q = d.q; S.ui[d.key].page = 1; $('search-results').classList.add('hidden'); $('global-search').value = ''; go(d.routeName); },
  'pilotage-page': (d) => { const page = Number(d.page); if (page < 1) return; S.ui.results.page = page; runResults(); },
  'pilotage-reset': () => { S.ui.results = {cls:'',term:'',data:null,page:1,year:'',period:'annual',series:'',threshold:'',search:'',sort:'desc'}; renderRoute(false); },
  'pilotage-excel': () => {
    if (!S.ui.results.data || S.ui.results.data.empty) { toast('Aucune donnée exploitable à exporter.', 'info'); return; }
    window.location.assign(`/api/admin/pilotage/export?${pilotageParams(false)}`);
  },
  'pilotage-pdf': downloadPilotagePdf,
  'sb-collapse': () => { const c = document.body.classList.toggle('sb-collapsed'); try { localStorage.setItem('sm-sb', c ? '1' : '0'); } catch {} },
  'sb-open': () => document.body.classList.add('sb-open'), 'sb-close': () => document.body.classList.remove('sb-open'),
  pop: (d, el) => { const t = $(d.target); const open = t.classList.contains('hidden'); closePops(); t.classList.toggle('hidden', !open); el.setAttribute('aria-expanded', String(open)); }
};
const closeMenus = () => document.querySelectorAll('.ui-menu.is-open').forEach((m) => m.classList.remove('is-open'));
const closePops = () => { ['bell-pop', 'profile-pop'].forEach((id) => $(id)?.classList.add('hidden')); };

document.addEventListener('click', async (e) => {
  const copy = e.target.closest('[data-copy]');
  if (copy) { try { await navigator.clipboard.writeText(copy.dataset.copy); toast('Copié dans le presse-papiers.', 'info'); } catch { toast('Copie impossible : sélectionnez le texte manuellement.', 'error'); } return; }
  const pageBtn = e.target.closest('[data-page]');
  if (pageBtn) { const [k, n] = pageBtn.dataset.page.split(':'); S.ui[k === 'results' ? 'results' : k].page = Number(n); refreshList(); return; }
  const el = e.target.closest('[data-act]');
  if (!el || !S.user && el.dataset.act !== 'logout') { if (!e.target.closest('.ui-menu')) closeMenus(); if (!e.target.closest('.ui-pop-wrap')) closePops(); return; }
  if (el.dataset.act !== 'menu') closeMenus(); if (el.dataset.act !== 'pop') closePops();
  try { await ACT[el.dataset.act]?.(el.dataset, el, e); } catch (err) { toast(err.message || 'Action impossible.', 'error'); }
});
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-filter]'); if (!el) return;
  const [view, key] = el.dataset.filter.split('.'); S.ui[view][key] = el.value; S.ui[view].page = 1;
  if (view === 'results') return; refreshList();
});
document.addEventListener('change', (e) => {
  if (e.target.matches('[data-bulletin-class]')) {
    const state = S.ui.bulletins; state.classId = e.target.value; state.data = null;
    const classe = (D.classes || []).find((c) => String(c.id) === String(state.classId));
    state.termId = String((D.terms || []).find((t) => !classe || String(t.school_year_id) === String(classe.school_year_id))?.id || '');
    renderRoute(false); return;
  }
  if (e.target.matches('[data-bulletin-term]')) { S.ui.bulletins.termId = e.target.value; S.ui.bulletins.data = null; renderRoute(false); return; }
  if (e.target.closest('[data-pilotage-form]')) runResults();
});
document.addEventListener('input', debounce((e) => {
  if (e.target.closest?.('[data-pilotage-form]') && e.target.name === 'search') runResults();
}, 300));
document.addEventListener('submit', (e) => { if (e.target.matches('[data-pilotage-form]')) { e.preventDefault(); runResults(); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenus(); closePops(); $('search-results')?.classList.add('hidden'); document.body.classList.remove('sb-open'); } });
$('global-search').addEventListener('input', debounce((e) => runSearch(e.target.value), 120));
$('global-search').addEventListener('focus', (e) => runSearch(e.target.value));
document.addEventListener('click', (e) => { if (!e.target.closest('.ui-searchbox')) $('search-results').classList.add('hidden'); });
window.addEventListener('hashchange', () => { if (S.user && !$('dashboard').classList.contains('hidden')) renderRoute(); });

/* ============================== Authentification (logique inchangée) ============================== */
function setLoginLoading(on) { const b = $('login-submit'); b.disabled = on; b.classList.toggle('is-loading', on); b.setAttribute('aria-busy', String(on)); $('login-submit-label').textContent = on ? 'Connexion en cours…' : 'Se connecter'; }
function setPasswordVisible(visible) { const t = $('toggle-password'); $('password').type = visible ? 'text' : 'password'; t.setAttribute('aria-pressed', String(visible)); t.setAttribute('aria-label', visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'); }
$('toggle-password').addEventListener('click', () => setPasswordVisible($('password').type === 'password'));

async function boot() {
  buildNav(); const u = S.user;
  $('profile-name').textContent = u.full_name || ''; $('profile-role').textContent = roleLabel(u.role_name); $('profile-initials').textContent = initials(u.full_name);
  try { document.body.classList.toggle('sb-collapsed', localStorage.getItem('sm-sb') === '1'); } catch {}
  S.loaded = false; renderRoute();
  await loadAll();
  buildNav();
  renderRoute();
}
let sessionInitialization = null;
async function initializeSession() {
  if (sessionInitialization) return sessionInitialization;
  sessionInitialization = (async () => {
    try {
      const d = await api('/api/admin/me');
      S.user = d.user;
      if (S.user.must_change_password) { $('change-cancel').classList.add('hidden'); show('change'); return; }
      show('dashboard');
      await boot();
    } catch (error) {
      S.user = null;
      if (error.code === 'changement_mot_de_passe_requis') { $('change-cancel').classList.add('hidden'); show('change'); }
      else if (error.code === 'non_authentifie' || error.code === 'session_invalide' || error.code === 'session_expiree') show('login');
      else {
        console.error('Vérification de session administrative:', error);
        show('login');
        toast(error.message || 'Impossible de vérifier la session administrateur.', 'error');
      }
    } finally {
      sessionInitialization = null;
    }
  })();
  return sessionInitialization;
}
$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault(); $('login-error').textContent = '';
  setLoginLoading(true);
  try {
    const d = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ email: $('email').value, password: $('password').value }) });
    S.user = d.user;
    if (d.must_change_password) { $('change-cancel').classList.add('hidden'); show('change'); }
    else { show('dashboard'); await boot(); }
  }
  catch (error) { $('login-error').textContent = error.message; }
  finally { setLoginLoading(false); setPasswordVisible(false); }
});
$('change-form').addEventListener('submit', async (event) => {
  event.preventDefault(); $('change-error').textContent = '';
  if ($('new-password').value !== $('confirm-password').value) { $('change-error').textContent = 'Les mots de passe ne correspondent pas.'; return; }
  const b = $('change-submit'); b.disabled = true; b.classList.add('is-loading');
  try { await api('/api/admin/change-password', { method: 'POST', body: JSON.stringify({ oldPassword: $('old-password').value, newPassword: $('new-password').value }) }); $('change-form').reset(); await window.setInterval(async () => {
  if (!S.user) return;
  try { const data = await api('/api/admin/calendar-notifications'); D.calendarNotifications = data.notifications || []; buildNav(); if (S.route === 'notifications') renderRoute(false); } catch {}
}, 60000);
initializeSession(); toast('Mot de passe modifié avec succès.'); }
  catch (error) { $('change-error').textContent = error.message; }
  finally { b.disabled = false; b.classList.remove('is-loading'); }
});
$('change-cancel').addEventListener('click', () => { $('change-form').reset(); $('change-error').textContent = ''; show('dashboard'); });
/* Icônes des éléments statiques */
document.querySelectorAll('[data-icon]').forEach((el) => { el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)); });
initializeSession();
