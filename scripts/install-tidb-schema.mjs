import 'dotenv/config';
import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { getDbSslConfig } from '../db-ssl.js';

const EXPECTED_DB = 'sunu_moyenne';
const EXPECTED_TABLES = [
  'roles',
  'permissions',
  'role_permissions',
  'admin_users',
  'admin_sessions',
  'audit_logs',
  'school_years',
  'classes',
  'students',
  'enrollments',
  'teachers',
  'subjects',
  'terms',
  'class_subjects',
  'student_grades',
  'teacher_sessions',
  'teacher_class_access',
  'teacher_activity_logs'
];

function splitStatements(source) {
  return source
    .replace(/^\s*--.*$/gm, '')
    .split(';')
    .map(statement => statement.trim())
    .filter(Boolean);
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Configuration manquante : ${name}`);
  return value;
}

if (process.env.DB_NAME !== EXPECTED_DB) {
  throw new Error(`ARRÊT : DB_NAME doit être exactement "${EXPECTED_DB}".`);
}

if (process.env.CONFIRM_TIDB_SCHEMA_INSTALL !== 'YES') {
  throw new Error(
    'ARRÊT : définis CONFIRM_TIDB_SCHEMA_INSTALL=YES pour confirmer cette installation.'
  );
}

const adminSql = await readFile(
  new URL('../database/migrations/admin-system.sql', import.meta.url),
  'utf8'
);
const schoolSql = await readFile(
  new URL('../database/migrations/school-core.sql', import.meta.url),
  'utf8'
);

const statements = [
  ...splitStatements(adminSql),
  ...splitStatements(schoolSql)
];
const createStatements = statements.filter(statement =>
  /^CREATE TABLE IF NOT EXISTS\s+/i.test(statement)
);

if (createStatements.length !== EXPECTED_TABLES.length) {
  throw new Error(
    `ARRÊT : ${EXPECTED_TABLES.length} créations de tables attendues, ${createStatements.length} trouvées.`
  );
}

const ssl = await getDbSslConfig();
let db;

try {
  db = await mysql.createConnection({
    host: requireEnv('DB_HOST'),
    port: Number(requireEnv('DB_PORT')),
    user: requireEnv('DB_USER'),
    password: requireEnv('DB_PASSWORD'),
    database: EXPECTED_DB,
    multipleStatements: false,
    ssl: ssl || { rejectUnauthorized: true },
    connectTimeout: 15000
  });

  const [identityRows] = await db.query(
    'SELECT DATABASE() AS db, CURRENT_USER() AS account, VERSION() AS server_version'
  );
  const identity = identityRows[0];

  if (identity.db !== EXPECTED_DB) {
    throw new Error(
      `ARRÊT : base connectée inattendue ("${identity.db || 'aucune'}").`
    );
  }

  const [tableRows] = await db.query(
    `SELECT TABLE_NAME
       FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = ?
        AND TABLE_TYPE = 'BASE TABLE'`,
    [EXPECTED_DB]
  );

  const existing = new Set(tableRows.map(row => row.TABLE_NAME));
  const allowed = new Set(['migrations', ...EXPECTED_TABLES]);
  const unexpected = [...existing].filter(name => !allowed.has(name));

  if (unexpected.length) {
    throw new Error(
      `ARRÊT : tables non prévues détectées : ${unexpected.join(', ')}. Aucune modification lancée.`
    );
  }

  if (existing.has('migrations')) {
    const [migrationRows] = await db.query(
      'SELECT COUNT(*) AS total FROM migrations'
    );
    console.log(
      `Table migrations conservée (${migrationRows[0].total} enregistrement(s)).`
    );
  } else {
    console.log('Aucune table migrations trouvée ; aucune table ne sera supprimée.');
  }

  console.log('Base confirmée :', identity.db);
  console.log('Compte TiDB :', identity.account);
  console.log('Version serveur :', identity.server_version);
  console.log('Tables métier déjà présentes :',
    [...existing].filter(name => EXPECTED_TABLES.includes(name)).length);
  console.log('Début de l’installation additive...');

  for (let index = 0; index < statements.length; index++) {
    await db.execute(statements[index]);
    console.log(`Instruction ${index + 1}/${statements.length} exécutée.`);
  }

  const [finalRows] = await db.query(
    `SELECT TABLE_NAME
       FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = ?
        AND TABLE_TYPE = 'BASE TABLE'`,
    [EXPECTED_DB]
  );
  const finalTables = new Set(finalRows.map(row => row.TABLE_NAME));
  const missing = EXPECTED_TABLES.filter(name => !finalTables.has(name));

  if (missing.length) {
    throw new Error(
      `Installation incomplète. Tables manquantes : ${missing.join(', ')}.`
    );
  }

  const [roles] = await db.query('SELECT COUNT(*) AS total FROM roles');
  const [permissions] = await db.query('SELECT COUNT(*) AS total FROM permissions');
  const [admins] = await db.query('SELECT COUNT(*) AS total FROM admin_users');
  const [migrationRows] = await db.query(
    'SELECT COUNT(*) AS total FROM migrations'
  );

  console.log('----------------------------------------');
  console.log('INSTALLATION DU SCHÉMA TERMINÉE');
  console.log('Tables métier vérifiées :', EXPECTED_TABLES.length);
  console.log('Rôles :', roles[0].total);
  console.log('Permissions :', permissions[0].total);
  console.log('Administrateurs initiaux :', admins[0].total);
  console.log('Entrées migrations préservées :', migrationRows[0].total);
  console.log('----------------------------------------');
} catch (error) {
  console.error('ÉCHEC :', error.code || error.message);
  console.error(
    'Les instructions DDL peuvent être validées une par une. En cas d’échec, ne supprime aucune table : relance le diagnostic des tables avant toute reprise.'
  );
  process.exitCode = 1;
} finally {
  if (db) await db.end();
}
