/* Retrait du module Assiduité et installation de la validation pédagogique.
   PowerShell : $env:SCHOOL_MANAGEMENT_ALLOW_DB="sunu_moyenne"; $env:CONFIRM_SCHOOL_MANAGEMENT_INSTALL="YES"; npm run install-school-management */
import 'dotenv/config';
import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { getDbSslConfig } from '../db-ssl.js';
const fail=(m)=>{console.error('ARRÊT : '+m);process.exit(1);};
const dbName=String(process.env.DB_NAME||'').trim();
if(!process.env.DB_HOST||!process.env.DB_USER||!dbName)fail('Configuration MySQL incomplète (DB_HOST, DB_USER, DB_NAME).');
if(['mysql','sys','information_schema','performance_schema','defaultdb'].includes(dbName.toLowerCase()))fail('Base système ou par défaut refusée.');
if(process.env.SCHOOL_MANAGEMENT_ALLOW_DB!==dbName)fail(`Confirme la base exacte avec $env:SCHOOL_MANAGEMENT_ALLOW_DB="${dbName}".`);
if(process.env.CONFIRM_SCHOOL_MANAGEMENT_INSTALL!=='YES')fail('Confirmation manquante : $env:CONFIRM_SCHOOL_MANAGEMENT_INSTALL="YES".');
const sql=await readFile(new URL('../database/migrations/school-management.sql',import.meta.url),'utf8');
const statements=sql.split(';').map(s=>s.replace(/^\s*--.*$/gm,'').trim()).filter(Boolean);
if(statements.length!==2||!statements.some(s=>/^DROP TABLE IF EXISTS student_attendance$/i.test(s))||!statements.some(s=>/^CREATE TABLE IF NOT EXISTS grade_submissions/i.test(s)))fail('Migration inattendue : aucune écriture effectuée.');
const ssl=await getDbSslConfig();
const db=await mysql.createConnection({host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD||'',database:dbName,...(ssl?{ssl}:{})});
try{
 const [[meta]]=await db.query('SELECT DATABASE() AS db');
 if(meta.db!==dbName)fail('La connexion ne pointe pas vers la base confirmée.');
 const required=['admin_users','teachers','school_years','classes','enrollments','class_subjects'];
 const [tables]=await db.query(`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()`);
 const names=new Set(tables.map(x=>x.name)); const missing=required.filter(x=>!names.has(x));
 if(missing.length)fail('Prérequis absents : '+missing.join(', ')+'. Aucune écriture effectuée.');
 for(const statement of statements)await db.query(statement);
 const [check]=await db.query(`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('student_attendance','grade_submissions')`);
 const namesAfter=new Set(check.map(x=>x.name));
 if(namesAfter.has('student_attendance')||!namesAfter.has('grade_submissions'))fail('Vérification incomplète : student_attendance doit être absente et grade_submissions présente.');
 console.log(`Migration terminée et vérifiée dans ${dbName} : student_attendance supprimée, grade_submissions conservée.`);
}finally{await db.end();}
