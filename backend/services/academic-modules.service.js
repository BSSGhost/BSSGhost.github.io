import { getResultsPilotage } from './results-pilotage.service.js';

const clean = (value, max = 5000) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const positiveId = (value) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
let schemaReady = null;

async function ensureAcademicTables(db) {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.execute(`CREATE TABLE IF NOT EXISTS school_exams (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        title VARCHAR(180) NOT NULL,
        description TEXT NULL,
        class_id BIGINT UNSIGNED NULL,
        subject_id BIGINT UNSIGNED NULL,
        term_id BIGINT UNSIGNED NULL,
        exam_date DATE NOT NULL,
        start_time TIME NULL,
        end_time TIME NULL,
        room VARCHAR(120) NULL,
        proctor_teacher_id BIGINT UNSIGNED NULL,
        status ENUM('PLANNED','PUBLISHED','CANCELLED') NOT NULL DEFAULT 'PLANNED',
        created_by BIGINT UNSIGNED NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_school_exams_date (exam_date,status),
        KEY idx_school_exams_class (class_id,exam_date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
      await db.execute(`CREATE TABLE IF NOT EXISTS school_announcements (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        title VARCHAR(180) NOT NULL,
        body TEXT NOT NULL,
        audience ENUM('ALL','STUDENTS','TEACHERS','ADMINS') NOT NULL DEFAULT 'ALL',
        priority ENUM('NORMAL','IMPORTANT','URGENT') NOT NULL DEFAULT 'NORMAL',
        is_published BOOLEAN NOT NULL DEFAULT FALSE,
        published_at DATETIME NULL,
        expires_at DATETIME NULL,
        created_by BIGINT UNSIGNED NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_school_announcements_public (is_published,published_at,expires_at),
        KEY idx_school_announcements_audience (audience)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
      const [proctorColumn] = await db.execute(`SELECT COUNT(*) AS total FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='school_exams' AND COLUMN_NAME='proctor_teacher_id'`);
      if (!Number(proctorColumn[0]?.total || 0)) {
        await db.execute('ALTER TABLE school_exams ADD COLUMN proctor_teacher_id BIGINT UNSIGNED NULL AFTER room');
      }
      const [announcementCategory] = await db.execute("SELECT COUNT(*) AS total FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='school_announcements' AND COLUMN_NAME='category'");
      if (!Number(announcementCategory[0]?.total || 0)) {
        await db.execute("ALTER TABLE school_announcements ADD COLUMN category ENUM('GENERAL','COMPOSITION','MEETING','CLASS_COUNCIL','RESULTS') NOT NULL DEFAULT 'GENERAL' AFTER body");
      }
    })().catch((error) => { schemaReady = null; throw error; });
  }
  await schemaReady;
}

function allowedManager(user, can) {
  return user?.role_name === 'principal' || can('settings.edit') || can('grades.edit');
}

export async function handleAdminAcademicModules(h) {
  const { req, res, url, db, user, can, json, readJsonBody, audit } = h;
  const p = url.pathname;
  if (!p.startsWith('/api/admin/academic-dashboard') && !p.startsWith('/api/admin/exams') && !p.startsWith('/api/admin/announcements')) return false;
  await ensureAcademicTables(db);

  if (p === '/api/admin/academic-dashboard' && req.method === 'GET') {
    if (!(can('reports.view') || can('grades.view'))) return json(res,403,{error:'droits_insuffisants'});
    const data = await getResultsPilotage(db, {
      year_id: url.searchParams.get('year_id') || undefined,
      period: url.searchParams.get('period') || 'annual',
      page: 1,
      page_size: 1000
    });
    if (data.empty) return json(res,200,{empty:true,year:data.year || null,stats:null,at_risk:[],subjects:[],classes:[]});
    const atRisk = (data.support || []).slice(0,100).map((row) => ({
      student_id:row.student_id, first_name:row.first_name, last_name:row.last_name,
      class_name:row.class_name, average:row.general_average, level:row.level,
      difficulties:row.difficulties || []
    }));
    const subjects = (data.subjects || []).map((row) => ({
      name:row.name, average:row.average, below_threshold:row.below_threshold,
      evaluated:row.evaluated, classes:row.classes || []
    })).sort((a,b) => (a.average ?? 99) - (b.average ?? 99));
    return json(res,200,{
      empty:false, year:data.year, period:data.period, stats:data.stats,
      at_risk:atRisk, subjects, classes:data.classes || [],
      evolution:data.evolution || []
    });
  }

  if (p === '/api/admin/exams' && req.method === 'GET') {
    if (!(can('classes.view') || can('grades.view') || can('reports.view'))) return json(res,403,{error:'droits_insuffisants'});
    const [rows] = await db.execute(`SELECT e.id,e.title,e.description,e.class_id,e.subject_id,e.term_id,
      DATE_FORMAT(e.exam_date,'%Y-%m-%d') AS exam_date,e.start_time,e.end_time,e.room,e.proctor_teacher_id,e.status,e.created_at,
      c.name AS class_name,s.name AS subject_name,t.name AS term_name,y.label AS school_year,te.full_name AS proctor_name
      FROM school_exams e
      LEFT JOIN classes c ON c.id=e.class_id
      LEFT JOIN subjects s ON s.id=e.subject_id
      LEFT JOIN terms t ON t.id=e.term_id
      LEFT JOIN school_years y ON y.id=t.school_year_id
      LEFT JOIN teachers te ON te.id=e.proctor_teacher_id
      ORDER BY e.exam_date DESC,e.start_time DESC,e.id DESC LIMIT 500`);
    return json(res,200,{exams:rows});
  }

  if (p === '/api/admin/exams' && req.method === 'POST') {
    if (!allowedManager(user,can)) return json(res,403,{error:'droits_insuffisants'});
    const body = await readJsonBody(req);
    const title=clean(body.title,180), description=clean(body.description,4000) || null;
    const examDate=String(body.exam_date || '');
    const classId=body.class_id ? positiveId(body.class_id) : null;
    const subjectId=body.subject_id ? positiveId(body.subject_id) : null;
    const termId=body.term_id ? positiveId(body.term_id) : null;
    const room=clean(body.room,120) || null;
    const proctorId=body.proctor_teacher_id ? positiveId(body.proctor_teacher_id) : null;
    const startTime=String(body.start_time || '') || null, endTime=String(body.end_time || '') || null;
    if(!title || !/^\d{4}-\d{2}-\d{2}$/.test(examDate) || (body.class_id && !classId) || (body.subject_id && !subjectId) || (body.term_id && !termId) || (body.proctor_teacher_id && !proctorId)) return json(res,400,{error:'donnees_invalides'});
    if(startTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) return json(res,400,{error:'heure_invalide'});
    if(endTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)) return json(res,400,{error:'heure_invalide'});
    if(classId){const [valid]=await db.execute('SELECT id FROM classes WHERE id=? LIMIT 1',[classId]);if(!valid.length)return json(res,400,{error:'classe_introuvable'});}
    if(subjectId){const [valid]=await db.execute('SELECT id FROM subjects WHERE id=? LIMIT 1',[subjectId]);if(!valid.length)return json(res,400,{error:'matiere_introuvable'});}
    if(termId){const [valid]=await db.execute('SELECT id FROM terms WHERE id=? LIMIT 1',[termId]);if(!valid.length)return json(res,400,{error:'semestre_introuvable'});}
    if(proctorId){const [valid]=await db.execute('SELECT id FROM teachers WHERE id=? AND is_active=TRUE LIMIT 1',[proctorId]);if(!valid.length)return json(res,400,{error:'surveillant_introuvable'});}
    const [result]=await db.execute(`INSERT INTO school_exams(title,description,class_id,subject_id,term_id,exam_date,start_time,end_time,room,proctor_teacher_id,created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`,[title,description,classId,subjectId,termId,examDate,startTime,endTime,room,proctorId,user.id]);
    await audit(db,user.id,'exam_created','school_exam',req,{exam_id:result.insertId,title});
    return json(res,201,{ok:true,id:result.insertId});
  }

  const examMatch=p.match(/^\/api\/admin\/exams\/(\d+)$/);
  if(examMatch && req.method==='PATCH'){
    if(!allowedManager(user,can))return json(res,403,{error:'droits_insuffisants'});
    const id=positiveId(examMatch[1]), body=await readJsonBody(req), status=String(body.status||'').toUpperCase();
    if(!['PLANNED','PUBLISHED','CANCELLED'].includes(status))return json(res,400,{error:'statut_invalide'});
    const [result]=await db.execute('UPDATE school_exams SET status=? WHERE id=?',[status,id]);
    if(!result.affectedRows)return json(res,404,{error:'examen_introuvable'});
    await audit(db,user.id,'exam_status_updated','school_exam',req,{exam_id:id,status});
    return json(res,200,{ok:true});
  }
  if(examMatch && req.method==='DELETE'){
    if(!allowedManager(user,can))return json(res,403,{error:'droits_insuffisants'});
    const id=positiveId(examMatch[1]);
    const [result]=await db.execute('DELETE FROM school_exams WHERE id=?',[id]);
    if(!result.affectedRows)return json(res,404,{error:'examen_introuvable'});
    await audit(db,user.id,'exam_deleted','school_exam',req,{exam_id:id});
    return json(res,200,{ok:true});
  }

  if (p === '/api/admin/announcements' && req.method === 'GET') {
    if (!allowedManager(user,can)) return json(res,403,{error:'droits_insuffisants'});
    const [rows]=await db.execute(`SELECT id,title,body,category,audience,priority,is_published,published_at,expires_at,created_at
      FROM school_announcements ORDER BY created_at DESC LIMIT 300`);
    return json(res,200,{announcements:rows});
  }
  if (p === '/api/admin/announcements' && req.method === 'POST') {
    if (!allowedManager(user,can)) return json(res,403,{error:'droits_insuffisants'});
    const body=await readJsonBody(req), title=clean(body.title,180), content=clean(body.body,8000);
    const audience=String(body.audience||'ALL').toUpperCase(), priority=String(body.priority||'NORMAL').toUpperCase();
    const category=String(body.category||'GENERAL').toUpperCase();
    const published=body.is_published===true;
    const expiresAt=body.expires_at ? String(body.expires_at) : null;
    if(!title || !content || !['ALL','STUDENTS','TEACHERS','ADMINS'].includes(audience) || !['NORMAL','IMPORTANT','URGENT'].includes(priority) || !['GENERAL','COMPOSITION','MEETING','CLASS_COUNCIL','RESULTS'].includes(category))return json(res,400,{error:'donnees_invalides'});
    if(expiresAt && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt))return json(res,400,{error:'date_expiration_invalide'});
    const [result]=await db.execute(`INSERT INTO school_announcements(title,body,category,audience,priority,is_published,published_at,expires_at,created_by)
      VALUES(?,?,?,?,?,?,IF(?=1,NOW(),NULL),?,?)`,[title,content,category,audience,priority,published?1:0,published?1:0,expiresAt,user.id]);
    await audit(db,user.id,'announcement_created','school_announcement',req,{announcement_id:result.insertId,audience,published});
    return json(res,201,{ok:true,id:result.insertId});
  }
  const announcementMatch=p.match(/^\/api\/admin\/announcements\/(\d+)$/);
  if(announcementMatch && req.method==='PATCH'){
    if(!allowedManager(user,can))return json(res,403,{error:'droits_insuffisants'});
    const id=positiveId(announcementMatch[1]), body=await readJsonBody(req);
    if(typeof body.is_published==='boolean' && !body.title){
      const [result]=await db.execute('UPDATE school_announcements SET is_published=?,published_at=IF(?=1,COALESCE(published_at,NOW()),NULL) WHERE id=?',[body.is_published?1:0,body.is_published?1:0,id]);
      if(!result.affectedRows)return json(res,404,{error:'annonce_introuvable'});
      await audit(db,user.id,'announcement_status_updated','school_announcement',req,{announcement_id:id,is_published:body.is_published});
      return json(res,200,{ok:true});
    }
    const title=clean(body.title,180), content=clean(body.body,8000);
    const audience=String(body.audience||'TEACHERS').toUpperCase(), priority=String(body.priority||'NORMAL').toUpperCase();
    const category=String(body.category||'GENERAL').toUpperCase(), published=body.is_published===true;
    const expiresAt=body.expires_at ? String(body.expires_at) : null;
    if(!title || !content || !['ALL','STUDENTS','TEACHERS','ADMINS'].includes(audience) || !['NORMAL','IMPORTANT','URGENT'].includes(priority) || !['GENERAL','COMPOSITION','MEETING','CLASS_COUNCIL','RESULTS'].includes(category))return json(res,400,{error:'donnees_invalides'});
    if(expiresAt && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt))return json(res,400,{error:'date_expiration_invalide'});
    const [result]=await db.execute('UPDATE school_announcements SET title=?,body=?,category=?,audience=?,priority=?,is_published=?,published_at=IF(?=1,COALESCE(published_at,NOW()),NULL),expires_at=? WHERE id=?',
      [title,content,category,audience,priority,published?1:0,published?1:0,expiresAt,id]);
    if(!result.affectedRows)return json(res,404,{error:'annonce_introuvable'});
    await audit(db,user.id,'announcement_updated','school_announcement',req,{announcement_id:id,is_published:published,audience,category});
    return json(res,200,{ok:true});
  }
  if(announcementMatch && req.method==='DELETE'){
    if(!allowedManager(user,can))return json(res,403,{error:'droits_insuffisants'});
    const id=positiveId(announcementMatch[1]);
    const [result]=await db.execute('DELETE FROM school_announcements WHERE id=?',[id]);
    if(!result.affectedRows)return json(res,404,{error:'annonce_introuvable'});
    await audit(db,user.id,'announcement_deleted','school_announcement',req,{announcement_id:id});
    return json(res,200,{ok:true});
  }
  return json(res,405,{error:'methode_non_autorisee'});
}

export async function handlePublicAnnouncements({db,res,json}) {
  await ensureAcademicTables(db);
  const [rows]=await db.execute(`SELECT id,title,body,audience,priority,published_at,expires_at
    FROM school_announcements
    WHERE is_published=TRUE AND audience IN ('ALL','STUDENTS')
      AND (expires_at IS NULL OR expires_at>=CURRENT_DATE())
    ORDER BY CASE priority WHEN 'URGENT' THEN 0 WHEN 'IMPORTANT' THEN 1 ELSE 2 END,published_at DESC
    LIMIT 50`);
  return json(res,200,{announcements:rows});
}


export async function handleTeacherAnnouncements({req,res,db,teacher,json}) {
  const path=req.url?.split('?')[0] || '';
  if (!path.startsWith('/api/teacher/announcements')) return false;
  await ensureAcademicTables(db);
  await db.execute('CREATE TABLE IF NOT EXISTS school_announcement_reads (announcement_id BIGINT UNSIGNED NOT NULL, teacher_id BIGINT UNSIGNED NOT NULL, read_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (announcement_id,teacher_id), KEY idx_announcement_reads_teacher (teacher_id,read_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
  const match=path.match(/^\/api\/teacher\/announcements\/(\d+)\/read$/);
  if(match && req.method==='POST'){
    const id=positiveId(match[1]);
    const [visible]=await db.execute("SELECT id FROM school_announcements WHERE id=? AND is_published=TRUE AND audience IN ('ALL','TEACHERS') AND (expires_at IS NULL OR expires_at>=CURRENT_DATE()) LIMIT 1",[id]);
    if(!visible.length)return json(res,404,{error:'annonce_introuvable'});
    await db.execute('INSERT INTO school_announcement_reads(announcement_id,teacher_id) VALUES(?,?) ON DUPLICATE KEY UPDATE read_at=VALUES(read_at)',[id,teacher.id]);
    return json(res,200,{ok:true});
  }
  if(path==='/api/teacher/announcements' && req.method==='GET'){
    const [rows]=await db.execute("SELECT a.id,a.title,a.body,a.category,a.priority,a.published_at,a.expires_at,CASE WHEN r.announcement_id IS NULL THEN 0 ELSE 1 END AS is_read FROM school_announcements a LEFT JOIN school_announcement_reads r ON r.announcement_id=a.id AND r.teacher_id=? WHERE a.is_published=TRUE AND a.audience IN ('ALL','TEACHERS') AND (a.expires_at IS NULL OR a.expires_at>=CURRENT_DATE()) ORDER BY CASE a.priority WHEN 'URGENT' THEN 0 WHEN 'IMPORTANT' THEN 1 ELSE 2 END,a.published_at DESC LIMIT 100",[teacher.id]);
    return json(res,200,{announcements:rows,unread_count:rows.filter(row=>!Number(row.is_read)).length});
  }
  return false;
}

export async function handlePublicExams({db,res,json}) {
  await ensureAcademicTables(db);
  const [rows]=await db.execute(`SELECT e.id,e.title,e.description,DATE_FORMAT(e.exam_date,'%Y-%m-%d') AS exam_date,
      e.start_time,e.end_time,e.room,te.full_name AS proctor_name,c.name AS class_name,s.name AS subject_name,t.name AS term_name
    FROM school_exams e
    LEFT JOIN classes c ON c.id=e.class_id
    LEFT JOIN subjects s ON s.id=e.subject_id
    LEFT JOIN terms t ON t.id=e.term_id
    LEFT JOIN teachers te ON te.id=e.proctor_teacher_id
    WHERE e.status='PUBLISHED' AND e.exam_date>=CURRENT_DATE()
    ORDER BY e.exam_date,e.start_time LIMIT 100`);
  return json(res,200,{exams:rows});
}
