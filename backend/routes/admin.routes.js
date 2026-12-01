/*
  ADMIN ROUTES — SUNU MOYENNE
  Routes API pour l'espace administration.
  Toutes les routes sont préfixées par /api/admin.
  Chaque route vérifie : authentification + rôle + permission.
*/

import express from 'express';
import {
  loginAdmin,
  logoutAdmin,
  getMe,
  changePassword,
  createAdmin,
  updateAdmin,
  disableAdmin,
  enableAdmin,
  listAdmins,
  generateTempPasswordData
} from '../services/admin.service.js';
import {
  authenticate,
  checkPermission,
  checkRole,
  protectAdmin
} from '../middleware/adminAuth.js';

// Import recordAuditAction from auth service for use in routes
import { recordAuditAction } from '../services/auth.service.js';

const router = express.Router();

// === AUTHENTIFICATION ===

// POST /api/admin/login
// Connexion administrateur
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'données_incompletes', message: 'Email et mot de passe requis' });
    }

    const result = await loginAdmin(email, password);

    if (result.must_change_password) {
      return res.status(200).json({
        must_change_password: true,
        user: {
          id: result.user.id,
          email: result.user.email,
          full_name: result.user.full_name
        }
      });
    }

    res.status(200).json({
      ok: true,
      user: {
        id: result.user.id,
        email: result.user.email,
        full_name: result.user.full_name,
        role_id: result.user.role_id
      },
      token: result.token
    });
  } catch (error) {
    console.error('Erreur login admin:', error);
    const status = error.message === 'identifiants_invalides' ? 401 : 500;
    return res.status(status).json(status === 401
      ? { error: 'identifiants_invalides', message: 'Adresse ou mot de passe incorrect.' }
      : { error: 'serveur_indisponible' });
  }
});

// POST /api/admin/logout
// Déconnexion administrateur
router.post('/logout', authenticate, async (req, res) => {
  try {
    const result = await logoutAdmin();
    res.clearCookie('admin_session');
    return res.status(200).json(result);
  } catch (error) {
    return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// GET /api/admin/me
// Récupérer le profil de ladmin connecté
router.get('/me', authenticate, async (req, res) => {
  try {
    const adminId = req.admin.id;
    const result = await getMe(adminId);
    return res.status(200).json(result);
  } catch (error) {
    console.error('Erreur route administration:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// POST /api/admin/change-password
// Changer le mot de passe (première connexion ou changement)
router.post('/change-password', authenticate, async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    const adminId = req.admin.id;

    if (!oldPassword || !newPassword) {
      return res.status(400).json({ error: 'données_incompletes', message: 'Ancien et nouveau mot de passe requis' });
    }

    const result = await changePassword(adminId, oldPassword, newPassword);
    return res.status(200).json(result);
  } catch (error) {
    const status = error.message === 'ancien_mot_de_passe_invalide' ? 400 : 500;
    return res.status(status).json(status === 400
      ? { error: 'ancien_mot_de_passe_invalide' }
      : { error: 'serveur_indisponible' });
  }
});

// === ADMINISTRATEURS (principal seulement) ===

function principalOnly(req, res, next) {
  if (req.admin.role !== 'principal') {
    return res.status(403).json({ error: 'droits_insuffisants', message: 'Seul l administrateur principal peut effectuer cette action' });
  }
  next();
}

// GET /api/admin/users
// Lister tous les administrateurs (principal seulement)
router.get('/users', authenticate, principalOnly, async (req, res) => {
  try {
    const result = await listAdmins();
    return res.status(200).json(result);
  } catch (error) {
    console.error('Erreur route administration:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// GET /api/admin/users/:id
// Consulter les détails d'un administrateur (principal seulement)
router.get('/users/:id', authenticate, principalOnly, async (req, res) => {
  try {
    const adminId = parseInt(req.params.id, 10);
    const db = req.pool;
    
    // Vérifier que ladmin protégé (principal) n'est pas consulté par quelqu'un d'autre
    const [admin] = await db.execute(
      `SELECT id, email, full_name, role_id, is_active, must_change_password, created_at FROM admin_users WHERE id = ?`,
      [adminId]
    );
    
    if (admin.length === 0) {
      return res.status(404).json({ error: 'admin_introuvable' });
    }
    
    // Sécurité : on peut consulter n'importe quel admin, mais pas modifier le principal par erreur
    const [role] = await db.execute('SELECT id, name FROM roles WHERE id = ?', [admin[0].role_id]);
    
    const [rolePermissions] = await db.execute(
      `SELECT permission_id FROM role_permissions WHERE role_id = ?`,
      [admin[0].role_id]
    );
    
    const permissionIds = rolePermissions.map(rp => rp.permission_id);
    const [permissions] = await db.execute(
      `SELECT name, category FROM permissions WHERE id IN (?)`,
      [permissionIds]
    );
    
    return res.status(200).json({
      id: admin[0].id,
      email: admin[0].email,
      full_name: admin[0].full_name,
      role: role[0] || { name: 'inconnu' },
      is_active: admin[0].is_active,
      must_change_password: admin[0].must_change_password,
      created_at: admin[0].created_at,
      permissions: permissions.map(p => p.name)
    });
  } catch (error) {
    console.error('Erreur route administration:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// POST /api/admin/users/:id/reset-password
// Réinitialiser le mot de passe d'un administrateur (principal seulement)
router.post('/users/:id/reset-password', authenticate, principalOnly, async (req, res) => {
  try {
    const adminId = parseInt(req.params.id, 10);
    const modifierId = req.admin.id;
    
    // Empêcher la réinitialisation du mot de passe du principal par un autre admin
    if (adminId === 1) {
      return res.status(403).json({ error: 'impossible_reinitialiser_principal', message: 'Impossible de réinitialiser le mot de passe de ladministrateur principal' });
    }
    
    const db = req.pool;
    
    // Générer un nouveau mot de passe temporaire
    const tempPasswordData = await generateTempPasswordData(8);
    const newTempPassword = tempPasswordData.password;
    const newTempPasswordHash = tempPasswordData.hash;
    
    // Mettre à jour le mot de passe et forcer le changement à la prochaine connexion
    await db.execute(
      `UPDATE admin_users SET password_hash = ?, must_change_password = TRUE WHERE id = ?`,
      [newTempPasswordHash, adminId]
    );
    
    // Enregistrer dans le journal dactivité
    await recordAuditAction(
      { admin: { id: modifierId } },
      'admin_password_reset',
      'admin_users',
      adminId,
      { reset_by: modifierId, new_temp_password: newTempPassword }
    );
    
    return res.status(200).json({
      ok: true,
      tempPassword: newTempPassword,
      message: 'Mot de passe réinitialisé avec succès. Un nouveau mot de passe temporaire a été généré.'
    });
  } catch (error) {
    console.error('Erreur réinitialisation mot de passe:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// PUT /api/admin/users/:id
// Modifier un administrateur (principal seulement)
router.put('/users/:id', authenticate, principalOnly, async (req, res) => {
  try {
    const adminId = parseInt(req.params.id, 10);
    const updates = req.body;
    const modifierId = req.admin.id;

    const result = await updateAdmin(adminId, updates, modifierId);
    return res.status(200).json(result);
  } catch (error) {
    const status = error.message === 'droits_insuffisants_modifier_principal' ? 403 : 500;
    return res.status(status).json(status === 403
      ? { error: 'droits_insuffisants_modifier_principal' }
      : { error: 'serveur_indisponible' });
  }
});

// PUT /api/admin/users/:id/disable
// Désactiver un administrateur (principal seulement)
router.put('/users/:id/disable', authenticate, principalOnly, async (req, res) => {
  try {
    const adminId = parseInt(req.params.id, 10);
    const modifierId = req.admin.id;

    if (adminId === 1) {
      return res.status(403).json({ error: 'impossible_desactiver_principal', message: 'Impossible de désactiver l administrateur principal' });
    }

    const result = await disableAdmin(adminId, modifierId);
    return res.status(200).json(result);
  } catch (error) {
    console.error('Erreur route administration:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// PUT /api/admin/users/:id/enable
// Réactiver un administrateur désactivé (principal seulement)
router.put('/users/:id/enable', authenticate, principalOnly, async (req, res) => {
  try {
    const adminId = parseInt(req.params.id, 10);
    const modifierId = req.admin.id;

    const result = await enableAdmin(adminId, modifierId);
    return res.status(200).json(result);
  } catch (error) {
    console.error('Erreur route administration:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// POST /api/admin/users
// Créer un nouvel administrateur (principal seulement)
router.post('/users', authenticate, principalOnly, async (req, res) => {
  try {
    const { email, full_name, role_id } = req.body;
    const creatorId = req.admin.id;

    if (!email || !full_name || !role_id) {
      return res.status(400).json({ error: 'données_incompletes', message: 'Email, nom et rôle requis' });
    }

    const result = await createAdmin({ email, full_name, role_id }, creatorId);
    return res.status(201).json(result);
  } catch (error) {
    const status = error.message === 'email_deja_pris' ? 409 : error.message === 'droits_insuffisants' ? 403 : 500;
    return res.status(status).json(status === 409
      ? { error: 'email_deja_pris' }
      : status === 403
        ? { error: 'droits_insuffisants' }
        : { error: 'serveur_indisponible' });
  }
});

// PUT /api/admin/users/:id
// Modifier un administrateur (principal seulement)
router.put('/users/:id', authenticate, principalOnly, async (req, res) => {
  try {
    const adminId = parseInt(req.params.id, 10);
    const updates = req.body;
    const modifierId = req.admin.id;

    const result = await updateAdmin(adminId, updates, modifierId);
    return res.status(200).json(result);
  } catch (error) {
    const status = error.message === 'droits_insuffisants_modifier_principal' ? 403 : 500;
    return res.status(status).json(status === 403
      ? { error: 'droits_insuffisants_modifier_principal' }
      : { error: 'serveur_indisponible' });
  }
});

// PUT /api/admin/users/:id/disable
// Désactiver un administrateur (principal seulement)
router.put('/users/:id/disable', authenticate, principalOnly, async (req, res) => {
  try {
    const adminId = parseInt(req.params.id, 10);
    const modifierId = req.admin.id;

    if (adminId === 1) {
      return res.status(403).json({ error: 'impossible_desactiver_principal', message: 'Impossible de désactiver l administrateur principal' });
    }

    const result = await disableAdmin(adminId, modifierId);
    return res.status(200).json(result);
  } catch (error) {
    console.error('Erreur route administration:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// PUT /api/admin/users/:id/enable
// Réactiver un administrateur désactivé (principal seulement)
router.put('/users/:id/enable', authenticate, principalOnly, async (req, res) => {
  try {
    const adminId = parseInt(req.params.id, 10);
    const modifierId = req.admin.id;

    const result = await enableAdmin(adminId, modifierId);
    return res.status(200).json(result);
  } catch (error) {
    console.error('Erreur route administration:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// === SECURITÉ / AUDIT ===

// GET /api/admin/audit/logs
// Obtenir le journal dactivité (principal avec filtres)
router.get('/audit/logs', authenticate, principalOnly, async (req, res) => {
  try {
    const db = req.pool;
    const { admin, action, resource, startDate, endDate } = req.query;

    let query = 'SELECT al.*, u.full_name as admin_name FROM audit_logs al LEFT JOIN admin_users u ON al.admin_user_id = u.id WHERE 1=1';
    const params = [];

    if (admin) {
      query += ' AND al.admin_user_id = ?';
      params.push(admin);
    }
    if (action) {
      query += ' AND al.action = ?';
      params.push(action);
    }
    if (resource) {
      query += ' AND al.resource = ?';
      params.push(resource);
    }
    if (startDate) {
      query += ' AND al.created_at >= ?';
      params.push(startDate);
    }
    if (endDate) {
      query += ' AND al.created_at <= ?';
      params.push(endDate);
    }

    query += ' ORDER BY al.created_at DESC LIMIT 100';

    const [logs] = await db.execute(query, params);
    return res.status(200).json(logs);
  } catch (error) {
    console.error('Erreur route administration:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});

// POST /api/admin/audit/clear
// Vider le journal dactivité (principal seulement - danger)
router.post('/audit/clear', authenticate, principalOnly, async (req, res) => {
  try {
    const db = req.pool;
    await db.execute('TRUNCATE TABLE audit_logs');
    return res.status(200).json({ ok: true, message: 'Journal dactivité vidé' });
  } catch (error) {
    console.error('Erreur route administration:', error); return res.status(500).json({ error: 'serveur_indisponible' });
  }
});
// === CONSULTATION DES ÉLÈVES D'UNE CLASSE ===

// GET /api/admin/classes/:classId/students
// Récupérer les élèves déjà inscrits dans une classe
router.get(
  '/classes/:classId/students',
  authenticate,
  checkPermission('students.view'),
  async (req, res) => {
    try {
      const db = req.pool;
      const classId = Number(req.params.classId);

      if (!Number.isInteger(classId) || classId <= 0) {
        return res.status(400).json({
          error: 'classe_invalide',
          message: 'Identifiant de classe invalide.'
        });
      }

      // Vérifier que la classe existe et est active
      const [classes] = await db.execute(
        `SELECT id
         FROM classes
         WHERE id = ? AND is_active = TRUE
         LIMIT 1`,
        [classId]
      );

      if (classes.length === 0) {
        return res.status(404).json({
          error: 'classe_introuvable',
          message: 'Cette classe est introuvable ou inactive.'
        });
      }

      // Récupérer les élèves actuellement inscrits dans cette classe
      const [students] = await db.execute(
        `SELECT
           s.id,
           s.matricule,
           s.first_name,
           s.last_name,
           s.gender
         FROM students s
         INNER JOIN enrollments e ON e.student_id = s.id
         WHERE e.class_id = ?
           AND e.status = 'ACTIVE'
           AND s.is_active = TRUE
         ORDER BY s.last_name ASC, s.first_name ASC`,
        [classId]
      );

      return res.status(200).json({
        ok: true,
        students
      });

    } catch (error) {
      console.error('Erreur récupération élèves classe:', error);

      return res.status(500).json({
        error: 'serveur_indisponible',
        message: 'Impossible de récupérer les élèves de cette classe.'
      });
    }
  }
);

export default router;