/* SUNU MOYENNE — Suppression définitive d'un élève, d'un professeur, d'une classe ou d'une matière.
   Branché depuis server.js, qui fournit l'authentification, les permissions et le contrôle d'origine.

   Deux routes (réservées aux droits « *.delete », donnés à l'administrateur principal) :
     GET    /api/admin/{students|teachers|classes|subjects}/:id/delete-impact  → ce qui sera supprimé
     DELETE /api/admin/{students|teachers|classes|subjects}/:id   corps {"confirm": true}

   Le schéma utilise ON DELETE RESTRICT : on supprime donc explicitement les données liées, des plus
   dépendantes aux moins dépendantes, dans UNE transaction (tout ou rien).
   La suppression est irréversible. Elle est tracée dans le journal d'activité de l'administrateur
   (nom et volumes supprimés, jamais de données sensibles). */

const ROUTE = /^\/api\/admin\/(students|teachers|classes|subjects)\/(\d{1,18})(\/delete-impact)?$/;

async function withTx(db, fn) {
  const conn = await db.getConnection();
  try { await conn.beginTransaction(); const out = await fn(conn); await conn.commit(); return out; }
  catch (error) { try { await conn.rollback(); } catch {} throw error; }
  finally { conn.release(); }
}

const count = async (conn, sql, params) => { const [rows] = await conn.execute(sql, params); return Number(rows[0]?.n || 0); };
const removed = async (conn, sql, params) => { const [result] = await conn.execute(sql, params); return Number(result?.affectedRows || 0); };

/* Table facultative (emplois du temps) : si la migration n'est pas installée, il n'y a rien à supprimer. */
async function optional(fn) {
  try { return await fn(); }
  catch (error) { if (error?.code === 'ER_NO_SUCH_TABLE' || /no such table/i.test(String(error?.message))) return 0; throw error; }
}

const GRADES_OF_ENROLLMENTS = (column) => `SELECT id FROM enrollments WHERE ${column}=?`;

const ENTITIES = {
  students: {
    perm: 'students.delete', resource: 'student', notFound: 'eleve_introuvable',
    async find(db, id) {
      const [rows] = await db.execute('SELECT id,first_name,last_name FROM students WHERE id=? LIMIT 1', [id]);
      return rows.length ? { name: `${rows[0].first_name} ${rows[0].last_name}`.trim() } : null;
    },
    async impact(conn, id) {
      return {
        enrollments: await count(conn, 'SELECT COUNT(*) AS n FROM enrollments WHERE student_id=?', [id]),
        grades: await count(conn, `SELECT COUNT(*) AS n FROM student_grades WHERE enrollment_id IN (${GRADES_OF_ENROLLMENTS('student_id')})`, [id])
      };
    },
    async remove(conn, id) {
      const grades = await removed(conn, `DELETE FROM student_grades WHERE enrollment_id IN (${GRADES_OF_ENROLLMENTS('student_id')})`, [id]);
      const enrollments = await removed(conn, 'DELETE FROM enrollments WHERE student_id=?', [id]);
      await conn.execute('DELETE FROM students WHERE id=?', [id]);
      return { enrollments, grades };
    }
  },

  teachers: {
    perm: 'teachers.delete', resource: 'teacher', notFound: 'professeur_introuvable',
    async find(db, id) {
      const [rows] = await db.execute('SELECT id,full_name FROM teachers WHERE id=? LIMIT 1', [id]);
      return rows.length ? { name: rows[0].full_name } : null;
    },
    async impact(conn, id) {
      return {
        assignments: await count(conn, 'SELECT COUNT(*) AS n FROM class_subjects WHERE teacher_id=?', [id]),
        class_access: await count(conn, 'SELECT COUNT(*) AS n FROM teacher_class_access WHERE teacher_id=?', [id]),
        activity_logs: await count(conn, 'SELECT COUNT(*) AS n FROM teacher_activity_logs WHERE teacher_id=?', [id])
      };
    },
    async remove(conn, id) {
      const impact = await this.impact(conn, id);
      await conn.execute('DELETE FROM teacher_sessions WHERE teacher_id=?', [id]);
      await conn.execute('DELETE FROM teacher_class_access WHERE teacher_id=?', [id]);
      await conn.execute('DELETE FROM teacher_activity_logs WHERE teacher_id=?', [id]);
      /* Les notes et les matières restent : seule la référence au professeur disparaît. */
      await conn.execute('UPDATE class_subjects SET teacher_id=NULL WHERE teacher_id=?', [id]);
      await conn.execute('UPDATE student_grades SET updated_by_teacher_id=NULL WHERE updated_by_teacher_id=?', [id]);
      await conn.execute('DELETE FROM teachers WHERE id=?', [id]);
      return impact;
    }
  },

  classes: {
    perm: 'classes.delete', resource: 'class', notFound: 'classe_introuvable',
    async find(db, id) {
      const [rows] = await db.execute('SELECT id,name FROM classes WHERE id=? LIMIT 1', [id]);
      return rows.length ? { name: rows[0].name } : null;
    },
    async impact(conn, id) {
      return {
        enrollments: await count(conn, 'SELECT COUNT(*) AS n FROM enrollments WHERE class_id=?', [id]),
        subjects: await count(conn, 'SELECT COUNT(*) AS n FROM class_subjects WHERE class_id=?', [id]),
        grades: await count(conn, `SELECT COUNT(*) AS n FROM student_grades
          WHERE enrollment_id IN (${GRADES_OF_ENROLLMENTS('class_id')})
             OR class_subject_id IN (SELECT id FROM class_subjects WHERE class_id=?)`, [id, id]),
        timetables: await optional(() => count(conn, 'SELECT COUNT(*) AS n FROM timetables WHERE class_id=?', [id])),
        teacher_access: await count(conn, 'SELECT COUNT(*) AS n FROM teacher_class_access WHERE class_id=?', [id])
      };
    },
    async remove(conn, id) {
      const impact = await this.impact(conn, id);
      await optional(() => removed(conn, 'DELETE FROM timetables WHERE class_id=?', [id])); /* séances et documents en cascade */
      await conn.execute(`DELETE FROM student_grades WHERE enrollment_id IN (${GRADES_OF_ENROLLMENTS('class_id')})
        OR class_subject_id IN (SELECT id FROM class_subjects WHERE class_id=?)`, [id, id]);
      await conn.execute('DELETE FROM enrollments WHERE class_id=?', [id]); /* les élèves eux-mêmes ne sont pas supprimés */
      await conn.execute('DELETE FROM class_subjects WHERE class_id=?', [id]);
      await conn.execute('DELETE FROM teacher_class_access WHERE class_id=?', [id]);
      await conn.execute('DELETE FROM classes WHERE id=?', [id]);
      return impact;
    }
  },

  subjects: {
    perm: 'subjects.delete', resource: 'subject', notFound: 'matiere_introuvable',
    async find(db, id) {
      const [rows] = await db.execute('SELECT id,name FROM subjects WHERE id=? LIMIT 1', [id]);
      return rows.length ? { name: rows[0].name } : null;
    },
    async impact(conn, id) {
      return {
        assignments: await count(conn, 'SELECT COUNT(*) AS n FROM class_subjects WHERE subject_id=?', [id]),
        grades: await count(conn, 'SELECT COUNT(*) AS n FROM student_grades WHERE class_subject_id IN (SELECT id FROM class_subjects WHERE subject_id=?)', [id])
      };
    },
    async remove(conn, id) {
      const impact = await this.impact(conn, id);
      await conn.execute('DELETE FROM student_grades WHERE class_subject_id IN (SELECT id FROM class_subjects WHERE subject_id=?)', [id]);
      await conn.execute('DELETE FROM class_subjects WHERE subject_id=?', [id]);
      await conn.execute('DELETE FROM subjects WHERE id=?', [id]); /* séances d'emploi du temps : référence mise à NULL */
      return impact;
    }
  }
};

export async function handleAdminDeletions(h) {
  const { req, res, url, db, user, can, json, readJsonBody, audit } = h;
  const match = url.pathname.match(ROUTE);
  if (!match) return false;
  const isImpact = Boolean(match[3]);
  if (req.method !== (isImpact ? 'GET' : 'DELETE')) return false;

  const cfg = ENTITIES[match[1]];
  const id = Number(match[2]);
  if (!Number.isSafeInteger(id) || id < 1) { json(res, 400, { error: 'identifiant_invalide' }); return true; }
  if (!can(cfg.perm)) {
    json(res, 403, { error: 'droits_insuffisants', message: 'Seul l’administrateur principal peut supprimer définitivement des données.' });
    return true;
  }
  const target = await cfg.find(db, id);
  if (!target) { json(res, 404, { error: cfg.notFound }); return true; }

  if (isImpact) {
    json(res, 200, { ok: true, entity: match[1], name: target.name, impact: await cfg.impact(db, id) });
    return true;
  }

  const body = await readJsonBody(req);
  if (body?.confirm !== true) {
    json(res, 400, { error: 'confirmation_requise', message: 'La suppression définitive doit être confirmée.' });
    return true;
  }

  let impact;
  try { impact = await withTx(db, (conn) => cfg.remove(conn, id)); }
  catch (error) {
    if (error?.code === 'ER_ROW_IS_REFERENCED_2' || error?.code === 'ER_ROW_IS_REFERENCED') {
      json(res, 409, { error: 'suppression_impossible', message: 'Des données liées empêchent cette suppression. Aucune donnée n’a été modifiée.' });
      return true;
    }
    throw error;
  }
  await audit(db, user.id, `${cfg.resource}_deleted`, cfg.resource, req, { [`${cfg.resource}_id`]: id, name: target.name, deleted: impact });
  json(res, 200, { ok: true, deleted: impact });
  return true;
}
