/* SUNU MOYENNE — Assiduité, dossiers scolaires et validation pédagogique.
   Les routes sont appelées après authentification par server.js. */
const ID = '(\\d{1,18})';
const safeId = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };
const clean = (v, max = 500) => String(v ?? '').replace(/[\\u0000-\\u001f\\u007f]/g, ' ').trim().slice(0, max);
const validDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(String(v)));

export async function handleAdminSchoolManagement(h) {
  const { req, res, url, db, user, can, json, readJsonBody, audit } = h;
  const p = url.pathname;

  if (p === '/api/admin/attendance' && req.method === 'GET') {
    if (!can('students.view')) return json(res, 403, { error: 'droits_insuffisants' });
    const classId = safeId(url.searchParams.get('class_id'));
    const date = url.searchParams.get('date');
    if (!classId || !validDate(date)) return json(res, 400, { error: 'parametres_invalides' });
    const [classes] = await db.execute('SELECT id,school_year_id,name FROM classes WHERE id=? AND is_active=TRUE LIMIT 1', [classId]);
    if (!classes.length) return json(res, 404, { error: 'classe_introuvable' });
    const [rows] = await db.execute(`SELECT e.id AS enrollment_id,st.id AS student_id,st.first_name,st.last_name,
      COALESCE(a.status,'PRESENT') AS status,COALESCE(a.reason,'') AS reason
      FROM enrollments e JOIN students st ON st.id=e.student_id
      LEFT JOIN student_attendance a ON a.enrollment_id=e.id AND a.attendance_date=?
      WHERE e.class_id=? AND e.school_year_id=? AND e.status='ACTIVE' AND st.is_active=TRUE
      ORDER BY st.last_name,st.first_name`, [date, classId, classes[0].school_year_id]);
    return json(res, 200, { class: classes[0], date, students: rows });
  }

  if (p === '/api/admin/attendance/history' && req.method === 'GET') {
    if (!can('students.view')) return json(res, 403, { error: 'droits_insuffisants' });
    const classIdRaw = url.searchParams.get('class_id');
    const classId = classIdRaw ? safeId(classIdRaw) : null;
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    const search = clean(url.searchParams.get('search'), 120);
    const status = String(url.searchParams.get('status') || '').toUpperCase();
    const page = Math.max(1, Math.min(100000, Number(url.searchParams.get('page')) || 1));
    const pageSize = Math.max(10, Math.min(100, Number(url.searchParams.get('page_size')) || 25));
    if ((classIdRaw && !classId) || (from && !validDate(from)) || (to && !validDate(to)) ||
        (from && to && from > to) || (status && !['PRESENT','ABSENT','LATE','EXCUSED'].includes(status))) {
      return json(res, 400, { error: 'parametres_invalides' });
    }
    const where = [];
    const params = [];
    if (classId) { where.push('a.class_id=?'); params.push(classId); }
    if (from) { where.push('a.attendance_date>=?'); params.push(from); }
    if (to) { where.push('a.attendance_date<=?'); params.push(to); }
    if (status) { where.push('a.status=?'); params.push(status); }
    if (search) {
      where.push("(st.first_name LIKE ? OR st.last_name LIKE ? OR CONCAT(st.first_name,' ',st.last_name) LIKE ? OR CONCAT(st.last_name,' ',st.first_name) LIKE ?)");
      const term = '%' + search + '%'; params.push(term,term,term,term);
    }
    const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const [countRows] = await db.execute(`SELECT COUNT(*) AS total
      FROM student_attendance a
      JOIN enrollments e ON e.id=a.enrollment_id
      JOIN students st ON st.id=e.student_id
      JOIN classes c ON c.id=a.class_id
      ${clause}`, params);
    const total = Number(countRows[0]?.total || 0);
    const offset = (page - 1) * pageSize;
    const [rows] = await db.execute(`SELECT a.id,a.attendance_date,a.status,a.reason,a.created_at,a.updated_at,
      st.id AS student_id,st.first_name,st.last_name,c.id AS class_id,c.name AS class_name,
      COALESCE(au.full_name,te.full_name,'Administration') AS recorded_by
      FROM student_attendance a
      JOIN enrollments e ON e.id=a.enrollment_id
      JOIN students st ON st.id=e.student_id
      JOIN classes c ON c.id=a.class_id
      LEFT JOIN admin_users au ON au.id=a.recorded_by_admin
      LEFT JOIN teachers te ON te.id=a.recorded_by_teacher
      ${clause}
      ORDER BY a.attendance_date DESC,c.name,st.last_name,st.first_name
      LIMIT ? OFFSET ?`, [...params,pageSize,offset]);
    const [statusRows] = await db.execute(`SELECT a.status,COUNT(*) AS total
      FROM student_attendance a
      JOIN enrollments e ON e.id=a.enrollment_id
      JOIN students st ON st.id=e.student_id
      JOIN classes c ON c.id=a.class_id
      ${clause}
      GROUP BY a.status`, params);
    const summary = { PRESENT:0, ABSENT:0, LATE:0, EXCUSED:0 };
    for (const row of statusRows) summary[row.status] = Number(row.total);
    return json(res,200,{items:rows,total,page,page_size:pageSize,pages:Math.ceil(total/pageSize),summary});
  }

  if (p === '/api/admin/attendance' && req.method === 'PUT') {
    if (!can('students.edit')) return json(res, 403, { error: 'droits_insuffisants' });
    const body = await readJsonBody(req);
    const classId = safeId(body.class_id); const date = body.date;
    const records = Array.isArray(body.records) ? body.records : [];
    if (!classId || !validDate(date) || !records.length || records.length > 1000) return json(res, 400, { error: 'donnees_invalides' });
    const [classes] = await db.execute('SELECT id,school_year_id FROM classes WHERE id=? AND is_active=TRUE LIMIT 1', [classId]);
    if (!classes.length) return json(res, 404, { error: 'classe_introuvable' });
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      let saved = 0;
      for (const row of records) {
        const enrollmentId = safeId(row.enrollment_id);
        const status = String(row.status || 'PRESENT').toUpperCase();
        const reason = clean(row.reason, 500) || null;
        if (!enrollmentId || !['PRESENT','ABSENT','LATE','EXCUSED'].includes(status)) throw new Error('donnees_presence_invalides');
        const [valid] = await connection.execute(`SELECT id FROM enrollments WHERE id=? AND class_id=? AND school_year_id=? AND status='ACTIVE' LIMIT 1`, [enrollmentId, classId, classes[0].school_year_id]);
        if (!valid.length) throw new Error('inscription_introuvable');
        await connection.execute(`INSERT INTO student_attendance (enrollment_id,class_id,school_year_id,attendance_date,status,reason,recorded_by_admin)
          VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status),reason=VALUES(reason),recorded_by_admin=VALUES(recorded_by_admin),updated_at=CURRENT_TIMESTAMP`,
          [enrollmentId,classId,classes[0].school_year_id,date,status,reason,user.id]);
        saved++;
      }
      await connection.commit();
      await audit(db,user.id,'attendance_saved','attendance',req,{class_id:classId,date,records:saved});
      return json(res,200,{ok:true,saved});
    } catch (error) { await connection.rollback(); if (error.message === 'donnees_presence_invalides') return json(res,400,{error:error.message}); if (error.message === 'inscription_introuvable') return json(res,404,{error:error.message}); throw error; }
    finally { connection.release(); }
  }

  if (p === '/api/admin/pedagogical-control' && req.method === 'GET') {
    if (!(can('grades.view') || can('reports.view'))) return json(res,403,{error:'droits_insuffisants'});
    const yearId = safeId(url.searchParams.get('year_id'));
    if (!yearId) return json(res,400,{error:'annee_invalide'});
    const [rows] = await db.execute(`SELECT c.id AS class_id,c.name AS class_name,t.id AS term_id,t.name AS term_name,
      s.name AS subject_name,cs.id AS class_subject_id,cs.has_composition,COUNT(DISTINCT e.id) AS enrolled,
      COUNT(DISTINCT CASE WHEN g.devoir1 IS NOT NULL AND g.devoir2 IS NOT NULL AND (cs.has_composition=FALSE OR g.composition IS NOT NULL) THEN e.id END) AS completed,
      gs.status AS submission_status,gs.submitted_at,gs.reviewed_at,te.full_name AS teacher_name
      FROM class_subjects cs JOIN classes c ON c.id=cs.class_id JOIN subjects s ON s.id=cs.subject_id
      JOIN terms t ON t.id=cs.term_id AND t.school_year_id=c.school_year_id
      LEFT JOIN enrollments e ON e.class_id=c.id AND e.school_year_id=c.school_year_id AND e.status='ACTIVE'
      LEFT JOIN student_grades g ON g.enrollment_id=e.id AND g.class_subject_id=cs.id AND g.term_id=t.id
      LEFT JOIN grade_submissions gs ON gs.class_subject_id=cs.id AND gs.term_id=t.id
      LEFT JOIN teachers te ON te.id=cs.teacher_id
      WHERE c.school_year_id=? AND c.is_active=TRUE AND cs.is_active=TRUE
      GROUP BY c.id,c.name,t.id,t.name,s.name,cs.id,cs.has_composition,gs.status,gs.submitted_at,gs.reviewed_at,te.full_name
      ORDER BY c.name,t.name,s.name`,[yearId]);
    const items = rows.map((r) => ({...r,enrolled:Number(r.enrolled),completed:Number(r.completed),missing:Math.max(0,Number(r.enrolled)-Number(r.completed))}));
    return json(res,200,{items,summary:{assignments:items.length,complete:items.filter(x=>x.enrolled>0&&x.missing===0).length,missing:items.reduce((n,x)=>n+x.missing,0),submitted:items.filter(x=>x.submission_status==='SUBMITTED').length}});
  }

  const dossierMatch = p.match(new RegExp('^/api/admin/students/' + ID + '/dossier$'));
  if (dossierMatch && req.method === 'GET') {
    if (!can('students.view')) return json(res,403,{error:'droits_insuffisants'});
    const studentId = safeId(dossierMatch[1]);
    const [students] = await db.execute('SELECT id,first_name,last_name,gender,birth_date,guardian_name,guardian_phone,is_active,created_at FROM students WHERE id=? LIMIT 1',[studentId]);
    if (!students.length) return json(res,404,{error:'eleve_introuvable'});
    const [enrollments] = await db.execute(`SELECT e.id AS enrollment_id,e.status,e.enrolled_at,y.id AS school_year_id,y.label AS school_year,c.id AS class_id,c.name AS class_name
      FROM enrollments e JOIN school_years y ON y.id=e.school_year_id JOIN classes c ON c.id=e.class_id
      WHERE e.student_id=? ORDER BY y.label DESC`,[studentId]);
    const [grades] = await db.execute(`SELECT y.label AS school_year,c.name AS class_name,t.name AS term_name,s.name AS subject_name,
      cs.coefficient,cs.has_composition,g.devoir1,g.devoir2,g.composition,g.updated_at
      FROM student_grades g JOIN enrollments e ON e.id=g.enrollment_id JOIN school_years y ON y.id=e.school_year_id
      JOIN classes c ON c.id=e.class_id JOIN class_subjects cs ON cs.id=g.class_subject_id
      JOIN subjects s ON s.id=cs.subject_id JOIN terms t ON t.id=g.term_id
      WHERE e.student_id=? ORDER BY y.label DESC,t.name,s.name`,[studentId]);
    const [attendance] = await db.execute(`SELECT y.label AS school_year,COUNT(*) AS total,
      SUM(a.status='ABSENT') AS absent,SUM(a.status='LATE') AS late,SUM(a.status='EXCUSED') AS excused
      FROM student_attendance a JOIN enrollments e ON e.id=a.enrollment_id JOIN school_years y ON y.id=e.school_year_id
      WHERE e.student_id=? GROUP BY y.id,y.label ORDER BY y.label DESC`,[studentId]);
    return json(res,200,{student:students[0],enrollments,grades,attendance});
  }

  if (p === '/api/admin/grade-submissions' && req.method === 'GET') {
    if (!(can('grades.view') || can('reports.view'))) return json(res,403,{error:'droits_insuffisants'});
    const [rows] = await db.execute(`SELECT gs.id,gs.status,gs.submitted_at,gs.reviewed_at,gs.review_note,
      c.name AS class_name,s.name AS subject_name,t.name AS term_name,y.label AS school_year,te.full_name AS teacher_name
      FROM grade_submissions gs JOIN class_subjects cs ON cs.id=gs.class_subject_id
      JOIN classes c ON c.id=cs.class_id JOIN subjects s ON s.id=cs.subject_id JOIN terms t ON t.id=gs.term_id
      JOIN school_years y ON y.id=c.school_year_id JOIN teachers te ON te.id=gs.teacher_id
      ORDER BY gs.submitted_at DESC LIMIT 300`);
    return json(res,200,{submissions:rows});
  }

  const reviewMatch = p.match(new RegExp('^/api/admin/grade-submissions/' + ID + '$'));
  if (reviewMatch && req.method === 'PATCH') {
    if (!can('grades.edit')) return json(res,403,{error:'droits_insuffisants'});
    const id = safeId(reviewMatch[1]); const body = await readJsonBody(req);
    const status = String(body.status || '').toUpperCase(); const note = clean(body.review_note,500) || null;
    if (!['APPROVED','REJECTED'].includes(status)) return json(res,400,{error:'statut_invalide'});
    const [existing] = await db.execute('SELECT id,status FROM grade_submissions WHERE id=? LIMIT 1',[id]);
    if (!existing.length) return json(res,404,{error:'soumission_introuvable'});
    if (existing[0].status === 'APPROVED') return json(res,409,{error:'soumission_deja_validee'});
    await db.execute('UPDATE grade_submissions SET status=?,review_note=?,reviewed_by_admin=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?',[status,note,user.id,id]);
    await audit(db,user.id,status==='APPROVED'?'grades_approved':'grades_rejected','grade_submission',req,{submission_id:id});
    return json(res,200,{ok:true,status});
  }
  return false;
}

export async function handleTeacherSchoolManagement(h) {
  const { req,res,url,db,teacher,json,readJsonBody,auditTeacher } = h;
  const p = url.pathname;
  if (p === '/api/teacher/grade-submissions' && req.method === 'GET') {
    const [rows] = await db.execute(`SELECT gs.id,gs.status,gs.submitted_at,gs.reviewed_at,gs.review_note,
      c.name AS class_name,s.name AS subject_name,t.name AS term_name,y.label AS school_year
      FROM grade_submissions gs JOIN class_subjects cs ON cs.id=gs.class_subject_id
      JOIN classes c ON c.id=cs.class_id JOIN subjects s ON s.id=cs.subject_id
      JOIN terms t ON t.id=gs.term_id JOIN school_years y ON y.id=c.school_year_id
      WHERE gs.teacher_id=? ORDER BY gs.submitted_at DESC LIMIT 100`,[teacher.id]);
    return json(res,200,{submissions:rows});
  }
  if (p === '/api/teacher/grade-submissions' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const classId = safeId(body.class_id), classSubjectId = safeId(body.class_subject_id), termId = safeId(body.term_id);
    if (!classId || !classSubjectId || !termId) return json(res,400,{error:'parametres_invalides'});
    const [assignment] = await db.execute(`SELECT cs.id,cs.has_composition,c.name AS class_name,s.name AS subject_name
      FROM class_subjects cs JOIN classes c ON c.id=cs.class_id JOIN subjects s ON s.id=cs.subject_id
      JOIN terms t ON t.id=cs.term_id AND t.school_year_id=c.school_year_id
      WHERE cs.id=? AND cs.class_id=? AND cs.teacher_id=? AND cs.is_active=TRUE AND t.id=? AND t.is_closed=FALSE LIMIT 1`,
      [classSubjectId,classId,teacher.id,termId]);
    if (!assignment.length) return json(res,403,{error:'affectation_introuvable'});
    const [existing] = await db.execute('SELECT id,status FROM grade_submissions WHERE class_subject_id=? AND term_id=? LIMIT 1',[classSubjectId,termId]);
    if (existing[0]?.status === 'APPROVED') return json(res,409,{error:'notes_deja_validees'});
    const [counts] = await db.execute(`SELECT COUNT(*) AS enrolled,
      COUNT(CASE WHEN g.devoir1 IS NOT NULL AND g.devoir2 IS NOT NULL AND (?=FALSE OR g.composition IS NOT NULL) THEN 1 END) AS completed
      FROM enrollments e LEFT JOIN student_grades g ON g.enrollment_id=e.id AND g.class_subject_id=? AND g.term_id=?
      WHERE e.class_id=? AND e.status='ACTIVE'`,[Boolean(assignment[0].has_composition),classSubjectId,termId,classId]);
    const enrolled = Number(counts[0].enrolled), completed = Number(counts[0].completed);
    if (!enrolled || completed !== enrolled) return json(res,409,{error:'notes_incompletes',message:`Saisie incomplète : ${completed}/${enrolled} élèves ont toutes leurs notes.`,completed,enrolled});
    await db.execute(`INSERT INTO grade_submissions (class_subject_id,term_id,teacher_id,status,submitted_at)
      VALUES (?,?,?,'SUBMITTED',CURRENT_TIMESTAMP)
      ON DUPLICATE KEY UPDATE teacher_id=VALUES(teacher_id),status='SUBMITTED',submitted_at=CURRENT_TIMESTAMP,review_note=NULL,reviewed_by_admin=NULL,reviewed_at=NULL`,
      [classSubjectId,termId,teacher.id]);
    await auditTeacher(db,teacher.id,'grades_submitted','grade_submission',req,{class_id:classId,class_subject_id:classSubjectId,term_id:termId});
    return json(res,200,{ok:true,status:'SUBMITTED',completed,enrolled});
  }
  return false;
}
