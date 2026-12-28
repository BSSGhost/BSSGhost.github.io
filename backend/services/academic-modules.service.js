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


let calendarSchemaReady = null;
async function ensureCalendarTable(db) {
  if (!calendarSchemaReady) {
    calendarSchemaReady = db.execute(`CREATE TABLE IF NOT EXISTS school_calendar_events (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      title VARCHAR(180) NOT NULL,
      description TEXT NULL,
      event_type ENUM('HOMEWORK','COMPOSITION','EXAM','CLASS_COUNCIL','MEETING','SCHOOL_EVENT') NOT NULL DEFAULT 'SCHOOL_EVENT',
      starts_at DATETIME NOT NULL,
      ends_at DATETIME NULL,
      all_day BOOLEAN NOT NULL DEFAULT FALSE,
      location VARCHAR(180) NULL,
      class_id BIGINT UNSIGNED NULL,
      audience ENUM('ALL','TEACHERS','STUDENTS','ADMINS') NOT NULL DEFAULT 'ALL',
      status ENUM('DRAFT','PUBLISHED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
      created_by BIGINT UNSIGNED NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id), KEY idx_calendar_start (starts_at,status), KEY idx_calendar_audience (audience,status), KEY idx_calendar_class (class_id,starts_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`).then(() => true).catch((error) => { calendarSchemaReady = null; throw error; });
  }
  await calendarSchemaReady;
}

async function ensureCalendarNotificationsTable(db) {
  await db.execute(`CREATE TABLE IF NOT EXISTS school_calendar_notifications (
    event_id BIGINT UNSIGNED NOT NULL,
    recipient_type ENUM('ADMIN','TEACHER') NOT NULL,
    recipient_id BIGINT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at DATETIME NULL,
    PRIMARY KEY (event_id,recipient_type,recipient_id),
    KEY idx_calendar_notifications_recipient (recipient_type,recipient_id,read_at,created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}
async function dispatchCalendarNotifications(db,eventId,creatorId) {
  await ensureCalendarNotificationsTable(db);
  const [events]=await db.execute("SELECT id,audience,class_id,status,created_by FROM school_calendar_events WHERE id=? LIMIT 1",[eventId]);
  const event=events[0];
  if(!event || event.status!=='PUBLISHED') return;
  await db.execute(`INSERT IGNORE INTO school_calendar_notifications(event_id,recipient_type,recipient_id)
    SELECT ?, 'ADMIN', u.id FROM admin_users u WHERE u.is_active=TRUE AND u.id<>?`,[eventId,creatorId||event.created_by||0]);
  if(event.audience==='ALL'||event.audience==='TEACHERS'){
    const sql=event.class_id
      ? `INSERT IGNORE INTO school_calendar_notifications(event_id,recipient_type,recipient_id)
         SELECT ?, 'TEACHER', t.id FROM teachers t
         JOIN teacher_class_access a ON a.teacher_id=t.id AND a.class_id=? AND a.is_active=TRUE
         WHERE t.is_active=TRUE`
      : `INSERT IGNORE INTO school_calendar_notifications(event_id,recipient_type,recipient_id)
         SELECT ?, 'TEACHER', t.id FROM teachers t WHERE t.is_active=TRUE`;
    await db.execute(sql,event.class_id?[eventId,event.class_id]:[eventId]);
  }
}

const calendarTypes = new Set(['HOMEWORK','COMPOSITION','EXAM','CLASS_COUNCIL','MEETING','SCHOOL_EVENT']);
const calendarAudiences = new Set(['ALL','TEACHERS','STUDENTS','ADMINS']);
const validCalendarDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(new Date(String(value) + 'T00:00:00Z').getTime());
function calendarDateTime(date, time) { return date + ' ' + (time || '00:00') + ':00'; }

function allowedManager(user, can) {
  return user?.role_name === 'principal' || can('settings.edit') || can('grades.edit');
}

export async function handleAdminAcademicModules(h) {
  const { req, res, url, db, user, can, json, readJsonBody, audit } = h;
  const p = url.pathname;
  if (!p.startsWith('/api/admin/academic-dashboard') && !p.startsWith('/api/admin/exams') && !p.startsWith('/api/admin/announcements') && !p.startsWith('/api/admin/calendar-events') && !p.startsWith('/api/admin/calendar-notifications')) return false;
  await ensureAcademicTables(db);
  if (p.startsWith('/api/admin/calendar-events') || p.startsWith('/api/admin/calendar-notifications')) { await ensureCalendarTable(db); await ensureCalendarNotificationsTable(db); }

  if (p === '/api/admin/calendar-notifications' && req.method === 'GET') {
    const [rows]=await db.execute(`SELECT n.event_id AS id,n.created_at,n.read_at,e.title,e.description,e.event_type,e.starts_at,e.ends_at,e.all_day,e.location,e.class_id,c.name AS class_name
      FROM school_calendar_notifications n JOIN school_calendar_events e ON e.id=n.event_id LEFT JOIN classes c ON c.id=e.class_id
      WHERE n.recipient_type='ADMIN' AND n.recipient_id=? ORDER BY n.created_at DESC LIMIT 100`,[user.id]);
    return json(res,200,{notifications:rows,unread_count:rows.filter(row=>!row.read_at).length});
  }
  const adminCalendarRead=p.match(/^\\/api\\/admin\\/calendar-notifications\\/(\\d+)\\/read$/);
  if(adminCalendarRead && req.method==='POST'){
    const id=positiveId(adminCalendarRead[1]);
    const [result]=await db.execute("UPDATE school_calendar_notifications SET read_at=COALESCE(read_at,NOW()) WHERE event_id=? AND recipient_type='ADMIN' AND recipient_id=?",[id,user.id]);
    if(!result.affectedRows)return json(res,404,{error:'notification_introuvable'});
    return json(res,200,{ok:true});
  }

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


  if (p === '/api/admin/calendar-events' && req.method === 'GET') {
    if (!allowedManager(user,can)) return json(res,403,{error:'droits_insuffisants'});
    const [rows] = await db.execute(`SELECT e.id,e.title,e.description,e.event_type,e.starts_at,e.ends_at,e.all_day,e.location,e.class_id,e.audience,e.status,e.created_at,c.name AS class_name
      FROM school_calendar_events e LEFT JOIN classes c ON c.id=e.class_id
      WHERE e.starts_at >= DATE_SUB(CURRENT_DATE(), INTERVAL 90 DAY) AND e.starts_at < DATE_ADD(CURRENT_DATE(), INTERVAL 18 MONTH)
      ORDER BY e.starts_at ASC LIMIT 800`);
    return json(res,200,{events:rows});
  }
  if (p === '/api/admin/calendar-events' && req.method === 'POST') {
    if (!allowedManager(user,can)) return json(res,403,{error:'droits_insuffisants'});
    const body=await readJsonBody(req);
    const title=clean(body.title,180), description=clean(body.description,5000)||null;
    const type=String(body.event_type||'SCHOOL_EVENT').toUpperCase(), audience=String(body.audience||'ALL').toUpperCase();
    const startDate=String(body.start_date||''), endDate=String(body.end_date||'')||startDate;
    const startTime=String(body.start_time||''), endTime=String(body.end_time||'');
    const allDay=body.all_day===true, location=clean(body.location,180)||null;
    const classId=body.class_id?positiveId(body.class_id):null, status=String(body.status||'PUBLISHED').toUpperCase();
    if(!title||!validCalendarDate(startDate)||!validCalendarDate(endDate)||endDate<startDate||!calendarTypes.has(type)||!calendarAudiences.has(audience)||!['DRAFT','PUBLISHED','CANCELLED'].includes(status)||(body.class_id&&!classId)) return json(res,400,{error:'donnees_invalides'});
    if((startTime&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime))||(endTime&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime))) return json(res,400,{error:'heure_invalide'});
    if(classId){const [valid]=await db.execute('SELECT id FROM classes WHERE id=? LIMIT 1',[classId]);if(!valid.length)return json(res,400,{error:'classe_introuvable'});}
    const startsAt=calendarDateTime(startDate,allDay?'00:00':startTime);
    const endsAt=allDay?calendarDateTime(endDate,'23:59'):endTime?calendarDateTime(endDate,endTime):null;
    if(endsAt&&new Date(endsAt.replace(' ','T')+'Z')<new Date(startsAt.replace(' ','T')+'Z')) return json(res,400,{error:'plage_horaire_invalide'});
    const [result]=await db.execute('INSERT INTO school_calendar_events(title,description,event_type,starts_at,ends_at,all_day,location,class_id,audience,status,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[title,description,type,startsAt,endsAt,allDay?1:0,location,classId,audience,status,user.id]);
    await audit(db,user.id,'calendar_event_created','school_calendar_event',req,{event_id:result.insertId,event_type:type,status});
    if(status==='PUBLISHED') await dispatchCalendarNotifications(db,result.insertId,user.id);
    return json(res,201,{ok:true,id:result.insertId});
  }
  const calendarMatch=p.match(/^\/api\/admin\/calendar-events\/(\d+)$/);
  if(calendarMatch&&req.method==='PATCH'){
    if(!allowedManager(user,can))return json(res,403,{error:'droits_insuffisants'});
    const id=positiveId(calendarMatch[1]),body=await readJsonBody(req);
    if(body.status!==undefined){const status=String(body.status).toUpperCase();if(!['DRAFT','PUBLISHED','CANCELLED'].includes(status))return json(res,400,{error:'statut_invalide'});const [result]=await db.execute('UPDATE school_calendar_events SET status=? WHERE id=?',[status,id]);if(!result.affectedRows)return json(res,404,{error:'evenement_introuvable'});if(status==='PUBLISHED')await dispatchCalendarNotifications(db,id,user.id);await audit(db,user.id,'calendar_event_status_updated','school_calendar_event',req,{event_id:id,status});return json(res,200,{ok:true});}
    const title=clean(body.title,180),description=clean(body.description,5000)||null,type=String(body.event_type||'SCHOOL_EVENT').toUpperCase(),audience=String(body.audience||'ALL').toUpperCase(),startDate=String(body.start_date||''),endDate=String(body.end_date||'')||startDate,startTime=String(body.start_time||''),endTime=String(body.end_time||''),allDay=body.all_day===true,location=clean(body.location,180)||null,classId=body.class_id?positiveId(body.class_id):null,status=String(body.status||'DRAFT').toUpperCase();
    if(!title||!validCalendarDate(startDate)||!validCalendarDate(endDate)||endDate<startDate||!calendarTypes.has(type)||!calendarAudiences.has(audience)||!['DRAFT','PUBLISHED','CANCELLED'].includes(status)||(body.class_id&&!classId))return json(res,400,{error:'donnees_invalides'});
    if((startTime&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime))||(endTime&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)))return json(res,400,{error:'heure_invalide'});
    if(classId){const [valid]=await db.execute('SELECT id FROM classes WHERE id=? LIMIT 1',[classId]);if(!valid.length)return json(res,400,{error:'classe_introuvable'});}
    const startsAt=calendarDateTime(startDate,allDay?'00:00':startTime),endsAt=allDay?calendarDateTime(endDate,'23:59'):endTime?calendarDateTime(endDate,endTime):null;
    const [result]=await db.execute('UPDATE school_calendar_events SET title=?,description=?,event_type=?,starts_at=?,ends_at=?,all_day=?,location=?,class_id=?,audience=?,status=? WHERE id=?',[title,description,type,startsAt,endsAt,allDay?1:0,location,classId,audience,status,id]);
    if(!result.affectedRows)return json(res,404,{error:'evenement_introuvable'});if(status==='PUBLISHED')await dispatchCalendarNotifications(db,id,user.id);await audit(db,user.id,'calendar_event_updated','school_calendar_event',req,{event_id:id,status});return json(res,200,{ok:true});
  }
  if(calendarMatch&&req.method==='DELETE'){
    if(!allowedManager(user,can))return json(res,403,{error:'droits_insuffisants'});
    const id=positiveId(calendarMatch[1]),[result]=await db.execute('DELETE FROM school_calendar_events WHERE id=?',[id]);if(!result.affectedRows)return json(res,404,{error:'evenement_introuvable'});await audit(db,user.id,'calendar_event_deleted','school_calendar_event',req,{event_id:id});return json(res,200,{ok:true});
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

export async function handleTeacherCalendar({req,res,db,teacher,json}) {
  const path=req.url?.split('?')[0]||'';
  if(!path.startsWith('/api/teacher/calendar'))return false;
  await ensureCalendarTable(db);
  await ensureCalendarNotificationsTable(db);
  const readMatch=path.match(/^\\/api\\/teacher\\/calendar-notifications\\/(\\d+)\\/read$/);
  if(readMatch&&req.method==='POST'){
    const id=positiveId(readMatch[1]);
    const [result]=await db.execute("UPDATE school_calendar_notifications SET read_at=COALESCE(read_at,NOW()) WHERE event_id=? AND recipient_type='TEACHER' AND recipient_id=?",[id,teacher.id]);
    if(!result.affectedRows)return json(res,404,{error:'notification_introuvable'});
    return json(res,200,{ok:true});
  }
  if(path==='/api/teacher/calendar-notifications'&&req.method==='GET'){
    const [rows]=await db.execute(`SELECT n.event_id AS id,n.created_at,n.read_at,e.title,e.description,e.event_type,e.starts_at,e.ends_at,e.all_day,e.location,e.class_id,c.name AS class_name
      FROM school_calendar_notifications n JOIN school_calendar_events e ON e.id=n.event_id LEFT JOIN classes c ON c.id=e.class_id
      WHERE n.recipient_type='TEACHER' AND n.recipient_id=? ORDER BY n.created_at DESC LIMIT 100`,[teacher.id]);
    return json(res,200,{notifications:rows,unread_count:rows.filter(row=>!row.read_at).length});
  }
  if(req.method!=='GET'||path!=='/api/teacher/calendar')return false;
  const [rows]=await db.execute(`SELECT e.id,e.title,e.description,e.event_type,e.starts_at,e.ends_at,e.all_day,e.location,c.name AS class_name
    FROM school_calendar_events e LEFT JOIN classes c ON c.id=e.class_id
    WHERE e.status='PUBLISHED' AND e.audience IN ('ALL','TEACHERS') AND e.starts_at>=DATE_SUB(CURRENT_DATE(),INTERVAL 30 DAY)
      AND e.starts_at<DATE_ADD(CURRENT_DATE(),INTERVAL 18 MONTH)
      AND (e.class_id IS NULL OR EXISTS (SELECT 1 FROM teacher_class_access a WHERE a.class_id=e.class_id AND a.teacher_id=? AND a.is_active=TRUE))
    ORDER BY e.starts_at ASC LIMIT 500`,[teacher.id]);
  return json(res,200,{events:rows});
}
export async function handlePublicCalendar({db,res,json}) {
  await ensureCalendarTable(db);
  const [rows]=await db.execute(`SELECT e.id,e.title,e.description,e.event_type,e.starts_at,e.ends_at,e.all_day,e.location,c.name AS class_name
    FROM school_calendar_events e LEFT JOIN classes c ON c.id=e.class_id
    WHERE e.status='PUBLISHED' AND e.audience IN ('ALL','STUDENTS') AND e.class_id IS NULL AND e.starts_at>=DATE_SUB(CURRENT_DATE(),INTERVAL 7 DAY)
      AND e.starts_at<DATE_ADD(CURRENT_DATE(),INTERVAL 12 MONTH)
    ORDER BY e.starts_at ASC LIMIT 500`);
  return json(res,200,{events:rows});
}
