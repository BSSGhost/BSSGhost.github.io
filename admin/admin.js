/*
   ADMIN — SUNU MOYENNE
   Gestion côté client de l'espace administration
   Gère l'authentification, la navigation et les appels API
*/

/* État global */
let adminUser = null;

/* Initialisation au chargement */
document.addEventListener('DOMContentLoaded', () => {
  initAdmin();
});

/*
 * Vérifier la session directement auprès du serveur.
 * Le cookie admin_session est envoyé automatiquement.
 */
async function initAdmin() {
  try {
    const response = await fetch('/api/admin/me', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });

    const data = await response.json();

    if (response.status === 403 &&
        data.error === 'changement_mot_de_passe_requis') {
      adminUser = data.user;
      changePassword();
      return;
    }

    if (!response.ok || !data.ok) {
      adminUser = null;
      showLoginScreen();
      return;
    }

    adminUser = data.user;

    if (adminUser.must_change_password) {
      changePassword();
      return;
    }

    await loadAdminData();
    showAdminScreen();

  } catch (error) {
    console.error('Erreur de vérification de session :', error);
    adminUser = null;
    showLoginScreen();
  }
}

/*
 * Réinitialiser uniquement l'état local.
 * Le cookie HttpOnly est géré exclusivement par le serveur.
 */
function clearToken() {
  adminUser = null;
}

/*
   Gérer la soumission du formulaire de connexion
*/
async function handleLoginSubmit(event) {
  event.preventDefault();

  const email = document.getElementById('admin-login-email').value.trim();
  const password = document.getElementById('admin-login-password').value;

  const submitBtn = event.target.querySelector('button[type="submit"]');
  const originalText = submitBtn.textContent;

  submitBtn.textContent = 'Connexion en cours...';
  submitBtn.disabled = true;

  try {
    const response = await fetch('/api/admin/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email, password })
    });

    const data = await response.json();

    if (!response.ok || !data.ok) {
      showError('Connexion impossible : ' + (data.error || 'Erreur inconnue'));
      return;
    }

    adminUser = data.user;

    if (data.must_change_password) {
      changePassword();
      return;
    }

    await loadAdminData();
    showAdminScreen();

  } catch (error) {
    console.error('Erreur de connexion :', error);
    showError('Impossible de contacter le serveur.');
  } finally {
    submitBtn.textContent = originalText;
    submitBtn.disabled = false;
  }
}

/*
   Afficher l'écran d'administration
*/
function showAdminScreen() {
  if (!adminUser) return;

  const wrapper = document.getElementById('admin-wrapper');
  if (!wrapper) return;

  // Déterminer quelles sections sont accessibles selon le rôle
  const isPrincipal = adminUser.role_name === 'principal';

  let sectionsHTML = `
    <!-- Sidebar -->
    <div class="admin-sidebar">
      <div class="admin-brand-small">
        <img src="LYNAQE.png" alt="Logo" width="28" height="28" style="margin-right: 8px;">
        SUNU MOYENNE
      </div>
      <div class="sidebar-nav">
  `;

  // Items de menu communs (accessibles aux deux rôles)
  const commonSections = [
    { id: 'dashboard', label: 'Tableau de bord', icon: '📊' },
    { id: 'students', label: 'Élèves', icon: '👥' },
    { id: 'classes', label: 'Classes', icon: '📋' }
  ];

  // Items supplémentaires seulement pour ladmin principal
  const principalSections = [
    { id: 'admin-users', label: 'Administrateurs', icon: '👑' },
    { id: 'roles', label: 'Rôles & permissions', icon: '🔐' },
    { id: 'settings', label: 'Paramètres', icon: '⚙️' }
  ];

  // Ajouter les sections communes
  commonSections.forEach(section => {
    const isAccessible = true; // Toutes les sections sont accessibles au minimum
    sectionsHTML += `
      <a href="#" class="sidebar-nav-link" data-section="${section.id}" 
         ${!isAccessible ? 'style="color: var(--muted)"' : ''}>
        <span>${section.icon} ${section.label}</span>
      </a>
    `;
  });

  // Ajouter les sections principales uniquement
  if (isPrincipal) {
    principalSections.forEach(section => {
      sectionsHTML += `
        <a href="#" class="sidebar-nav-link" data-section="${section.id}">
          <span>${section.icon} ${section.label}</span>
        </a>
      `;
    });
  }

  sectionsHTML += `</div></div>`;

  // Section principale - contenu
  const sectionMap = {
    dashboard: `
      <section id="admin-dashboard" class="admin-section is-active">
        <div class="admin-card">
          <div class="admin-card-header">
            <h3>Bienvenue à l'administration</h3>
          </div>
          <div class="admin-grid-view">
            <div class="admin-grid-card">
              <div class="admin-grid-icon">📊</div>
              <div class="admin-grid-label">Effectif</div>
              <div class="admin-grid-value" id="dashboard-stats-total">Chargement...</div>
              <a href="#admin-students" class="admin-grid-link">Voir les détails</a>
            </div>
            <div class="admin-grid-card">
              <div class="admin-grid-icon">👥</div>
              <div class="admin-grid-label">Professeurs</div>
              <div class="admin-grid-value" id="dashboard-stats-teachers">Chargement...</div>
            </div>
            <div class="admin-grid-card">
              <div class="admin-grid-icon">📚</div>
              <div class="admin-grid-label">Matières</div>
              <div class="admin-grid-value" id="dashboard-stats-subjects">Chargement...</div>
            </div>
          </div>
        </div>

        <div class="admin-card" style="margin-top: 24px;">
          <div class="admin-card-header">
            <h3>Activité récente</h3>
          </div>
          <div id="admin-activity-list" class="admin-activity-list">
            <p>Chargement de l'activité récente...</p>
          </div>
        </div>
      </section>
    `,
    students: `
      <section id="admin-students" class="admin-section">
        <div class="admin-card">
          <div class="admin-card-header">
            <h3>Gestion des Élèves</h3>
            <button type="button" class="admin-card-add-btn" onclick="showAddStudentForm()">Ajouter un élève</button>
          </div>
          <div class="admin-card-content">
            <div class="admin-table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Nom</th>
                    <th>Prénom</th>
                    <th>Classe</th>
                    <th>Email</th>
                    <th>Rôle</th>
                    <th style="width: 140px;">Actions</th>
                  </tr>
                </thead>
                <tbody id="admin-students-table">
                  <!-- Liste chargée dynamiquement -->
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    `,
    teachers: `
      <section id="admin-teachers" class="admin-section">
        <div class="admin-card">
          <div class="admin-card-header">
            <h3>Gestion des Professeurs</h3>
            <button type="button" class="admin-card-add-btn" onclick="showCreateTeacherForm()">Ajouter un professeur</button>
          </div>
          <div class="admin-card-content">
            <div class="admin-table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Nom</th>
                    <th>Prénom</th>
                    <th>Matière</th>
                    <th>Classe</th>
                    <th style="width: 140px;">Actions</th>
                  </tr>
                </thead>
                <tbody id="admin-teachers-table">
                  <!-- Liste chargée dynamiquement -->
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      <!-- Modale de création de professeur -->
      <div id="create-teacher-modal" class="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title" aria-describedby="confirm-modal-message" hidden>
        <div class="confirm-modal-card">
          <div class="confirm-modal-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
              <line x1="12" y1="9" x2="12" y2="13"></line>
              <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
          </div>
          <h2 id="confirm-modal-title" class="confirm-modal-title" data-i18n="confirm_modal_title">Identifiants professeur créé</h2>
          <p id="confirm-modal-message" class="confirm-modal-message"></p>
          <div class="confirm-modal-actions">
            <button type="button" id="confirm-modal-cancel" class="ghost-button confirm-cancel-btn" data-i18n="confirm_modal_cancel">Annuler</button>
            <button type="button" id="confirm-modal-ok" class="confirm-ok-btn" data-i18n="confirm_modal_ok">Copier et fermer</button>
          </div>
          <div id="teacher-identifiants-content" style="margin: 20px 0; padding: 20px; background: var(--background-200); border-radius: 8; display: none;">
            <p><strong>Email :</strong> <span id="teacher-email-display" style="word-break: break-all;"></span></p>
            <p><strong>Mot de passe temporaire :</strong> <span id="teacher-password-display" style="word-break: break-all; font-family: monospace; background: var(--background-100); padding: 2px 4px;"></span></p>
            <div style="margin-top: 15px;">
              <button type="button" id="teacher-copy-email" class="btn-small" style="margin-right: 8px;">Copier l'email</button>
              <button type="button" id="teacher-copy-password" class="btn-small">Copier le mot de passe</button>
              <button type="button" id="teacher-send-email" class="btn-small" style="margin-left: 8px;">Envoyer par e-mail</button>
            </div>
          </div>
        </div>
      </div>
    `,
    classes: `
      <section id="admin-classes" class="admin-section">
        <div class="admin-card">
          <div class="admin-card-header">
            <h3>Gestion des Classes</h3>
            <button type="button" class="admin-card-add-btn">Créer une classe</button>
          </div>
          <div class="admin-card-content">
            <div class="admin-table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Nom</th>
                    <th>Niveau</th>
                    <th>Effectif</th>
                    <th style="width: 140px;">Actions</th>
                  </tr>
                </thead>
                <tbody id="admin-classes-table">
                  <!-- Liste chargée dynamiquement -->
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    `,
    'admin-users': `
      <section id="admin-users" class="admin-section">
        <div class="admin-card">
          <div class="admin-card-header">
            <h3>Gestion des Administrateurs</h3>
          </div>
          <div class="admin-card-content">
            <div class="admin-table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Nom</th>
                    <th>Email</th>
                    <th>Rôle</th>
                    <th>Statut</th>
                    <th>Dernière connexion</th>
                    <th style="width: 140px;">Actions</th>
                  </tr>
                </thead>
                <tbody id="admin-users-table">
                  <!-- Liste chargée dynamiquement -->
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    `,
    roles: `
      <section id="admin-roles" class="admin-section">
        <div class="admin-card">
          <div class="admin-card-header">
            <h3>Rôles & Permissions</h3>
          </div>
          <div class="admin-card-content">
            <p>Interface de gestion des rôles RBAC en cours de chargement...</p>
          </div>
        </div>
      </section>
    `,
    settings: `
      <section id="admin-settings" class="admin-section">
        <div class="admin-card">
          <div class="admin-card-header">
            <h3>Paramètres de l'établissement</h3>
          </div>
          <div class="admin-card-content">
            <form id="admin-settings-form">
              <div class="admin-form-group">
                <label>Nom de l'établissement</label>
                <input type="text" id="establishment-name" class="admin-input" value="LYNAQE Sédhiou" />
              </div>
              <div class="admin-form-group">
                <label>Adresse</label>
                <input type="text" id="establishment-address" class="admin-input" value="Sénégal" />
              </div>
              <div class="admin-form-group">
                <label>Téléphone</label>
                <input type="text" id="establishment-phone" class="admin-input" value="+221 ..." />
              </div>
              <div class="admin-form-group">
                <label>Email</label>
                <input type="text" id="establishment-email" class="admin-input" value="contact@sunu-moyenne.sn" />
              </div>
              <button type="submit" class="admin-btn-primary">Enregistrer</button>
            </form>
          </div>
        </div>
      </section>
    `,
    createAdmin: `
      <section id="create-admin" class="admin-section">
        <div class="admin-card">
          <div class="admin-card-header">
            <h3>Créer un nouvel administrateur</h3>
          </div>
          <div class="admin-card-content">
            <form id="create-admin-form">
              <div class="admin-form-group">
                <label>Adresse e-mail</label>
                <input type="email" id="new-admin-email" class="admin-input" required />
              </div>
              <div class="admin-form-group">
                <label>Nom et prénom</label>
                <input type="text" id="new-admin-fullname" class="admin-input" required />
              </div>
              <div class="admin-form-group">
                <label>Rôle</label>
                <select id="new-admin-role" class="admin-input">
                  <option value="2">Administrateur pédagogique</option>
                  <option value="1">Administrateur principal</option>
                </select>
              </div>
              <div class="admin-form-group">
                <label>Permissions</label>
                <small>Sélectionner les permissions accordées</small>
                <div id="new-admin-permissions" class="admin-permissions-checkboxes">
                  <!-- Permissions chargées dynamiquement -->
                </div>
              </div>
              <div class="admin-form-group">
                <label>Mot de passe temporaire</label>
                <input type="password" id="new-admin-temp-password" class="admin-input" readonly />
                <button type="button" class="btn-small" id="generate-temp-password">Générer</button>
              </div>
              <div style="margin: 20px 0;">
                <span id="temp-password-info" style="color: var(--primary-600); font-size: 0.875em; display: block; margin-top: 8px;">Un mot de passe de 8 caractères sera généré automatiquement.</span>
              </div>
            </form>
          </div>
          <div class="admin-card-footer">
            <button type="submit" class="admin-btn-primary" form="create-admin-form">Créer</button>
            <button type="button" class="admin-btn-secondary" onclick="closeCreateAdminForm()">Annuler</button>
          </div>
        </div>
      </section>
    `
  };

  // Déterminer quelle section afficher (par défaut dashboard)
  const currentSection = window.location.hash.replace('#', '') || 'dashboard';
  const SectionComponent = sectionMap[currentSection] || sectionMap.dashboard;

  wrapper.innerHTML = `
    ${sectionsHTML}
    <main class="admin-main">
      <div class="admin-toolbar">
        <h2>SUNU MOYENNE Administration</h2>
        <div class="admin-user-tools">
          <span class="admin-user-greeting">Bonjour, ${adminUser.full_name}</span>
          <button type="button" class="admin-btn" onclick="changePassword()">Changer mot de passe</button>
          <button type="button" class="admin-btn admin-btn-danger" onclick="logoutAdmin()">Déconnexion</button>
        </div>
      </div>
      <div id="admin-content">${SectionComponent}</div>
    </main>
  `;

  // Attacher les événements de navigation sidebar
  attachSidebarNavigation();

  // Attacher les événements du formulaire de paramètres
  attachSettingsForm();

  // Charger les données selon la section
  loadSectionData(currentSection);
}

/*
   Attacher les événements de navigation dans la sidebar
*/
function attachSidebarNavigation() {
  const links = document.querySelectorAll('.sidebar-nav-link');

  links.forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();

      // Mettre à jour l'état actif
      links.forEach(l => l.classList.remove('is-active'));
      link.classList.add('is-active');

      const sectionId = link.dataset.section;
      loadSectionData(sectionId);
    });
  });
}

/*
   Charger les données d'une section
*/


function escapeAdminHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function renderAdminUsersContent(data) {
  const users = Array.isArray(data?.users) ? data.users : [];

  const rows = users.map(user => {
    const canEdit = user.id !== 1; // Ne pas permettre la modification du principal par les autres
    const canReset = user.id !== 1; // Ne pas permettre la réinitialisation du mot de passe du principal
    const canDisable = user.id !== 1 && user.is_active; // On ne peut pas désactiver le principal
    
    return `
      <tr>
        <td>${escapeAdminHtml(user.full_name)}</td>
        <td>${escapeAdminHtml(user.email)}</td>
        <td>${escapeAdminHtml(user.role_name)}</td>
        <td>${user.is_active ? 'Actif' : 'Inactif'}</td>
        <td>${user.last_login ? escapeAdminHtml(new Date(user.last_login).toLocaleString('fr-FR')) : 'Jamais connecté'}</td>
        <td>${user.must_change_password ? 'À modifier' : 'Configuré'}</td>
        <td>
          ${!user.is_active ? '<span class="status-badge status-inactive">Désactivé</span>' : ''}
          ${canEdit ? '<button class="action-btn edit" title="Modifier">✎</button>' : ''}
          ${canReset ? '<button class="action-btn reset" title="Réinitialiser le mot de passe">🔄</button>' : ''}
          ${canDisable ? '<button class="action-btn disable" title="Désactiver">🔓</button>' : ''}
          ${user.id !== 1 ? '<button class="action-btn delete" title="Supprimer">🗑</button>' : ''}
        </td>
      </tr>
    `;
  }).join('');

  return `
    <div class="admin-card">
      <div class="admin-card-header">
        <h3>Gestion des administrateurs</h3>
      </div>
      <div class="admin-card-content">
        <div class="admin-table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Nom</th>
                <th>Email</th>
                <th>Rôle</th>
                <th>Statut</th>
                <th>Dernière connexion</th>
                <th>Mot de passe</th>
                <th style="width: 180px;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rows || '<tr><td colspan="7">Aucun administrateur trouvé.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}
function renderCreateAdminContent(data) {
  return `
    <div class="admin-card">
      <div class="admin-card-header">
        <h3>Créer un nouvel administrateur</h3>
      </div>
      <div class="admin-card-content">
        <div class="admin-table-wrapper">
          <form id="create-admin-form" onsubmit="handleCreateAdminSubmit(event)">
            <div class="admin-form-group">
              <label>Adresse e-mail</label>
              <input type="email" id="new-admin-email" class="admin-input" required />
            </div>
            <div class="admin-form-group">
              <label>Nom et prénom</label>
              <input type="text" id="new-admin-fullname" class="admin-input" required />
            </div>
            <div class="admin-form-group">
              <label>Rôle</label>
              <select id="new-admin-role" class="admin-input">
                <option value="2">Administrateur pédagogique</option>
                <option value="1">Administrateur principal</option>
              </select>
            </div>
            <div class="admin-form-group">
              <label>Permissions</label>
              <small>Sélectionner les permissions accordées</small>
              <div id="new-admin-permissions" class="admin-permissions-checkboxes">
                <!-- Permissions chargées dynamiquement -->
              </div>
            </div>
            <div class="admin-form-group">
              <label>Mot de passe temporaire</label>
              <input type="password" id="new-admin-temp-password" class="admin-input" readonly />
              <button type="button" class="btn-small" id="generate-temp-password">Générer</button>
            </div>
            <div style="margin: 10px 0; font-size: 0.875em; color: var(--primary-600);">
              Un mot de passe de 8 caractères sera généré automatiquement.
            </div>
          </form>
        </div>
        <div class="admin-card-footer">
          <button type="submit" class="admin-btn-primary">Créer</button>
          <button type="button" class="admin-btn-secondary" onclick="closeCreateAdminForm()">Annuler</button>
        </div>
      </div>
    </div>
  `;
}
function renderSectionContent(sectionId, data) {
  const contentArea = document.getElementById('admin-content');
  if (!contentArea) return;

  const sectionMap = {
    dashboard: renderDashboardContent,
    students: renderStudentsContent,
    classes: renderClassesContent,
    'admin-users': renderAdminUsersContent,
    'create-admin': renderCreateAdminContent
  };

  const renderer = sectionMap[sectionId];

  if (renderer) {
    contentArea.innerHTML = renderer(data);
    return;
  }

  if (sectionId === 'roles') {
    contentArea.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header">
          <h3>Rôles et permissions</h3>
        </div>
        <div class="admin-card-content">
          <p>La gestion des rôles et permissions n'est pas encore disponible.</p>
        </div>
      </div>
    `;
    return;
  }

  if (sectionId === 'settings') {
    contentArea.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header">
          <h3>Paramètres de l'établissement</h3>
        </div>
        <div class="admin-card-content">
          <p>La gestion des paramètres n'est pas encore disponible.</p>
        </div>
      </div>
    `;
    return;
  }

  contentArea.innerHTML = '<p>Section introuvable.</p>';
}

/*
   Charger les données du tableau de bord
*/
async function fetchAdminData(endpoint) {
  const response = await fetch(endpoint, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store'
  });

  const data = await response.json();

  if (!response.ok) {
    if (response.status === 403) {
      throw new Error('Vous ne disposez pas des permissions nécessaires.');
    }
    throw new Error(data.error || 'Erreur lors du chargement des données.');
  }

  return data;
}

async function loadDashboardData() {
  const data = await fetchAdminData('/api/admin/overview');

  return {
    totalStudents: Number(data.stats?.students || 0),
    totalTeachers: Number(data.stats?.teachers || 0),
    totalClasses: Number(data.stats?.classes || 0),
    totalSchoolYears: Number(data.stats?.school_years || 0)
  };
}

async function loadStudentsData() {
  const data = await fetchAdminData('/api/admin/students');
  return Array.isArray(data.students) ? data.students : [];
}

async function loadClassesData() {
  const data = await fetchAdminData('/api/admin/classes');
  return Array.isArray(data.classes) ? data.classes : [];
}

/*
   Rendre le contenu élèves
*/
function renderStudentsContent(data) {
  const rows = data.map(student => `
    <tr>
      <td>${student.matricule || '—'}</td>
      <td>${student.last_name || '—'}</td>
      <td>${student.first_name || '—'}</td>
      <td>${student.class_name || 'Non affecté'}</td>
      <td>${student.school_year || '—'}</td>
      <td>
        <span class="status-badge ${student.is_active ? 'active' : 'inactive'}">
          ${student.is_active ? 'Actif' : 'Inactif'}
        </span>
      </td>
    </tr>
  `).join('');

  return `
    <div class="admin-card">
      <div class="admin-card-header">
        <h3>Liste des élèves</h3>
        <span>${data.length} élève(s)</span>
      </div>

      <div class="admin-table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Matricule</th>
              <th>Nom</th>
              <th>Prénom</th>
              <th>Classe</th>
              <th>Année scolaire</th>
              <th>Statut</th>
            </tr>
          </thead>

          <tbody>
            ${rows}
            ${data.length === 0
              ? '<tr><td colspan="6" style="text-align:center;">Aucun élève enregistré.</td></tr>'
              : ''}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/*
   Rendre le contenu classes
*/
function renderClassesContent(data) {
  const rows = data.map(cls => `
    <tr>
      <td>${cls.name || '—'}</td>
      <td>${cls.level || '—'}</td>
      <td>${Number(cls.student_count || 0)}</td>
      <td>${cls.school_year || '—'}</td>
      <td>
        <span class="status-badge ${cls.is_active ? 'active' : 'inactive'}">
          ${cls.is_active ? 'Active' : 'Inactive'}
        </span>
      </td>
    </tr>
  `).join('');

  return `
    <div class="admin-card">
      <div class="admin-card-header">
        <h3>Liste des classes</h3>
        <span>${data.length} classe(s)</span>
      </div>

      <div class="admin-table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Nom de la classe</th>
              <th>Niveau</th>
              <th>Effectif</th>
              <th>Année scolaire</th>
              <th>Statut</th>
            </tr>
          </thead>

          <tbody>
            ${rows}
            ${data.length === 0
              ? '<tr><td colspan="5" style="text-align:center;">Aucune classe enregistrée.</td></tr>'
              : ''}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/*
   Afficher un message d'erreur
*/
function showError(message) {
  // Créer ou mettre à jour la zone d'erreur
  let errorDiv = document.getElementById('admin-error-message');
  if (!errorDiv) {
    errorDiv = document.createElement('div');
    errorDiv.id = 'admin-error-message';
    errorDiv.style.cssText = 'background: rgba(217, 60, 60, 0.1); border: 1px solid var(--red-600); border-radius: 8px; padding: 12px; margin-bottom: 20px; color: var(--red-600);';
    const toolbar = document.querySelector('.admin-toolbar');
    if (toolbar) toolbar.parentNode.insertBefore(errorDiv, toolbar.nextSibling);
  }
  errorDiv.textContent = message;

  // Supprimer après 5 secondes
  setTimeout(() => {
    if (errorDiv.parentNode) {
      errorDiv.parentNode.removeChild(errorDiv);
    }
  }, 5000);
}

/*
   Gérer le changement de mot de passe
*/
function changePassword() {
  if (!adminUser) return;

  const wrapper = document.getElementById('admin-wrapper');
  if (!wrapper) return;

  wrapper.innerHTML = `
    <div class="admin-change-password-screen">
      <div class="admin-login-card">
        <h2>Changer votre mot de passe</h2>
        <p>Bienvenue ${adminUser.full_name}</p>
        <p>Votre mot de passe initial doit être modifié.</p>
        <form id="admin-change-password-form">
          <div class="admin-form-group">
            <label>Ancien mot de passe</label>
            <input type="password" id="old-password" required />
          </div>
          <div class="admin-form-group">
            <label>Nouveau mot de passe</label>
            <input type="password" id="new-password" required minlength="12" maxlength="128" />
          </div>
          <div class="admin-form-group">
            <label>Confirmer le mot de passe</label>
            <input type="password" id="confirm-password" required minlength="12" />
          </div>
          <div style="margin: 20px 0;">
            <button type="submit" class="admin-btn-primary">Modifier mon mot de passe</button>
            <button type="button" class="admin-btn-secondary" onclick="initAdmin()">Annuler</button>
          </div>
        </form>
      </div>
    </div>
  `;

  // Attacher l'événement de soumission
  const form = document.getElementById('admin-change-password-form');
  if (form) {
    form.addEventListener('submit', handleChangePasswordSubmit);
  }
}

/*
   Gérer la soumission du changement de mot de passe
*/
async function handleChangePasswordSubmit(event) {
  event.preventDefault();

  const oldPassword = document.getElementById('old-password').value;
  const newPassword = document.getElementById('new-password').value;
  const confirmPassword = document.getElementById('confirm-password').value;

  if (newPassword !== confirmPassword) {
    showError('Les nouveaux mots de passe ne correspondent pas.');
    return;
  }

  if (newPassword.length < 12 || newPassword.length > 128) {
    showError('Le nouveau mot de passe doit contenir entre 12 et 128 caractères.');
    return;
  }

  if (!oldPassword) {
    showError('Saisis ton ancien mot de passe.');
    return;
  }

  const submitBtn = event.target.querySelector('button[type="submit"]');
  const originalText = submitBtn.textContent;

  submitBtn.disabled = true;
  submitBtn.textContent = 'Modification en cours...';

  try {
    const response = await fetch('/api/admin/change-password', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ oldPassword, newPassword })
    });

    const data = await response.json();

    if (!response.ok || !data.ok) {
      showError('Modification impossible : ' + (data.error || 'Erreur inconnue'));
      return;
    }

    alert('Ton mot de passe a été modifié avec succès.');
    await initAdmin();

  } catch (error) {
    console.error('Erreur changement mot de passe :', error);
    showError('Erreur serveur lors du changement de mot de passe.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = originalText;
  }
}
/*
 * Fermer le formulaire de création d administrateur
 */
function closeCreateAdminForm() {
  const wrapper = document.getElementById('admin-wrapper');
  if (!wrapper) return;
  
  // Recharger la section précédente ou le tableau de bord
  const currentSection = window.location.hash.replace('#', '') || 'dashboard';
  loadSectionData(currentSection);
  showAdminScreen();
}

/*
 * Générer un mot de passe temporaire
 */
function generateTempPassword() {
  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*';
  let password = '';
  for (let i = 0; i < 8; i++) {
    const randomIndex = Math.floor(Math.random() * charset.length);
    password += charset[randomIndex];
  }
  document.getElementById('new-admin-temp-password').value = password;
}

/*
 * Gérer la soumission du formulaire de création d administrateur
 */
async function handleCreateAdminSubmit(event) {
  event.preventDefault();
  
  const email = document.getElementById('new-admin-email').value.trim();
  const fullName = document.getElementById('new-admin-fullname').value.trim();
  const roleId = Number(document.getElementById('new-admin-role').value);
  
  if (!email || !fullName) {
    showError('Veuillez remplir tous les champs requis.');
    return;
  }
  
  // Récupérer les permissions sélectionnées
  const permissionInputs = document.querySelectorAll('#new-admin-permissions input:checked');
  const permissionIds = Array.from(permissionInputs).map(input => input.value);
  
  const submitBtn = event.target.querySelector('button[type="submit"]');
  const originalText = submitBtn.textContent;
  
  submitBtn.disabled = true;
  submitBtn.textContent = 'Création en cours...';
  
  try {
    const response = await fetch('/api/admin/users', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email, full_name: fullName, role_id: roleId })
    });
    
    const data = await response.json();
    
    if (!response.ok || !data.ok) {
      showError('Erreur lors de la création : ' + (data.error || 'Erreur inconnue'));
      return;
    }
    
    // Afficher le mot de passe temporaire
    const tempPassword = data.tempPassword;
    document.getElementById('new-admin-temp-password').value = tempPassword;
    showError('Administrateur créé avec succès. Mot de passe temporaire : ' + tempPassword + ' (à copier et à transmettre sécurisément)');
    
    // Fermer le formulaire et rafraîchir la liste
    closeCreateAdminForm();
    
    // Recharger la liste des administrateurs
    loadSectionData('admin-users');
    
  } catch (error) {
    console.error('Erreur création administrateur :', error);
    showError('Erreur serveur lors de la création.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = originalText;
  }
}

/*
 * Copier le texte dans le presse-papier
 */
function navigatorClipboardWriteText(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(text);
  }
  // Fallback pour les anciens navigateurs
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand('copy');
  } catch (e) {
    console.error('Impossible de copier', e);
  }
  document.body.removeChild(textarea);
}

/*
 * Afficher le formulaire de création de professeur
 */
function showCreateTeacherForm() {
  const wrapper = document.getElementById('admin-wrapper');
  if (!wrapper) return;

  wrapper.innerHTML = `
    <button type="button" onclick="loadSectionData('teachers')" class="admin-back-link">← Retour à la liste des professeurs</button>
    <div class="admin-card">
      <div class="admin-card-header">
        <h3>Créer un nouveau professeur</h3>
      </div>
      <div class="admin-card-content">
        <form id="create-teacher-form">
          <div class="admin-form-group">
            <label>Adresse e-mail</label>
            <input type="email" id="new-teacher-email" class="admin-input" required />
          </div>
          <div class="admin-form-group">
            <label>Nom et prénom</label>
            <input type="text" id="new-teacher-fullname" class="admin-input" required />
          </div>
          <div class="admin-form-group">
            <label>Téléphone</label>
            <input type="text" id="new-teacher-phone" class="admin-input" placeholder="+221 ..." />
          </div>
          <div style="margin: 20px 0;">
            <span style="color: var(--primary-600); font-size: 0.875em; display: block; margin-top: 8px;">Un mot de passe de 16 caractères sera généré automatiquement.</span>
          </div>
        </form>
      </div>
      <div class="admin-card-footer">
        <button type="submit" class="admin-btn-primary" onclick="handleCreateTeacherSubmit(event)">Créer</button>
        <button type="button" class="admin-btn-secondary" onclick="loadSectionData('teachers'); showAdminScreen();">Annuler</button>
      </div>
    </div>
  `;
}

/*
 * Gérer la soumission du formulaire de création de professeur
 */
async function handleCreateTeacherSubmit(event) {
  event.preventDefault();

  const email = document.getElementById('new-teacher-email').value.trim();
  const fullName = document.getElementById('new-teacher-fullname').value.trim();

  if (!email || !fullName) {
    showError('Veuillez remplir tous les champs requis.');
    return;
  }

  const submitBtn = event.target.querySelector('button[type="submit"]');
  const originalText = submitBtn.textContent;

  submitBtn.disabled = true;
  submitBtn.textContent = 'Création en cours...';

  try {
    const response = await fetch('/api/admin/teachers', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email, full_name: fullName })
    });

    const data = await response.json();

    if (!response.ok || !data.ok) {
      showError('Erreur lors de la création : ' + (data.error || 'Erreur inconnue'));
      return;
    }

    // Afficher les identifiants dans la modale
    const modal = document.getElementById('create-teacher-modal');
    const emailDisplay = document.getElementById('teacher-email-display');
    const passwordDisplay = document.getElementById('teacher-password-display');

    emailDisplay.textContent = data.teacher.email;
    passwordDisplay.textContent = data.temporary_password;

    // Afficher la modale avec les identifiants
    const modalContent = document.getElementById('teacher-identifiants-content');
    modalContent.style.display = 'block';

    modal.hidden = false;
    modal.style.display = 'block';

    // Mettre à jour le message
    const modalMessage = document.getElementById('confirm-modal-message');
    modalMessage.textContent = data.message || 'Compte professeur créé avec succès.';

  } catch (error) {
    console.error('Erreur création professeur :', error);
    showError('Erreur serveur lors de la création.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = originalText;
  }
}

/*
 * Copier l'email dans le presse-papier
 */
function teacherCopyEmail() {
  const email = document.getElementById('teacher-email-display').textContent;
  navigatorClipboardWriteText(email).then(() => {
    const btn = document.getElementById('teacher-copy-email');
    const originalText = btn.textContent;
    btn.textContent = 'Copié !';
    setTimeout(() => { btn.textContent = originalText; }, 2000);
  });
}

/*
 * Copier le mot de passe dans le presse-papier
 */
function teacherCopyPassword() {
  const password = document.getElementById('teacher-password-display').textContent;
  navigatorClipboardWriteText(password).then(() => {
    const btn = document.getElementById('teacher-copy-password');
    const originalText = btn.textContent;
    btn.textContent = 'Copié !';
    setTimeout(() => { btn.textContent = originalText; }, 2000);
  });
}

/*
 * Envoyer les identifiants par e-mail
 */
async function teacherSendEmail() {
  const email = document.getElementById('teacher-email-display').textContent;
  const password = document.getElementById('teacher-password-display').textContent;

  // Boîte de dialogue pour l'adresse de destination
  const destination = prompt('Entrez l\'adresse e-mail du destinataire :', '');
  if (!destination || destination.trim().length === 0) {
    showError('Adresse e-mail invalide.');
    return;
  }

  const submitBtn = event.target ? event.target.querySelector('button[type="submit"]') : null;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Envoi en cours...';
  }

  try {
    const response = await fetch('/api/teacher/email-credentials', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        teacher_email: email,
        temporary_password: password,
        destination_email: destination
      })
    });

    const data = await response.json();

    if (!response.ok || !data.ok) {
      showError('Erreur lors de l\'envoi de l\'e-mail : ' + (data.error || 'Erreur inconnue'));
      return;
    }

    showError('Les identifiants ont été envoyés avec succès à ' + destination);
  } catch (error) {
    console.error('Erreur envoi e-mail :', error);
    showError('Erreur serveur lors de l\'envoi de l\'e-mail.');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Envoyer par e-mail';
    }
  }
}

/*
 * Déconnexion de l'administrateur
 */
async function logoutAdmin() {
  try {
    const response = await fetch('/api/admin/logout', {
      method: 'POST',
      credentials: 'same-origin'
    });

    const data = await response.json();

    if (!response.ok || !data.ok) {
      showError('La déconnexion a échoué.');
      return;
    }

    adminUser = null;

    showLoginScreen();

  } catch (error) {
    console.error('Erreur de déconnexion :', error);
    showError('Impossible de contacter le serveur.');
  }
}

