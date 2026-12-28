const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pilot = process.env.LOCAL_PILOT === '1';
// Persistent embedded Postgres for the local pilot. It never uses DATABASE_URL.
const path = require('node:path');
const localDb = pilot ? new (require('@electric-sql/pglite').PGlite)(path.join(process.env.PILOT_CONFIG_DIR || __dirname,'.pilot-db')) : null;
const pool = pilot ? { query:(sql, params)=>localDb.query(sql,params||[]), end:()=>localDb.close() } : new Pool({ connectionString: process.env.DATABASE_URL });

async function initDb() {
  const schema = `
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'client',
      display_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS totems (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      location TEXT,
      zerotier_ip TEXT NOT NULL,
      ssh_user TEXT NOT NULL DEFAULT 'Admin',
      ssh_password TEXT NOT NULL,
      ssh_port INTEGER NOT NULL DEFAULT 22,
      owner_client_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      zt_network_id TEXT,
      zt_device_id TEXT
    );

    CREATE TABLE IF NOT EXISTS networks (
      id SERIAL PRIMARY KEY,
      zt_network_id TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      owner_client_id INTEGER REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `;
  if(pilot){
    await localDb.exec(schema);
    await localDb.exec(`
      ALTER TABLE totems ADD COLUMN IF NOT EXISTS technician_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE totems ADD COLUMN IF NOT EXISTS maintenance BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE totems ADD COLUMN IF NOT EXISTS ssh_auth_method TEXT NOT NULL DEFAULT 'password';
      ALTER TABLE totems ADD COLUMN IF NOT EXISTS ssh_key_path TEXT;
      ALTER TABLE totems ADD COLUMN IF NOT EXISTS ssh_key_passphrase TEXT;
      CREATE TABLE IF NOT EXISTS ops_audit (
        id SERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        user_id INTEGER, user_name TEXT NOT NULL, totem_id INTEGER, device TEXT NOT NULL,
        action TEXT NOT NULL, ok BOOLEAN NOT NULL, message TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ops_audit_totem_at ON ops_audit(totem_id, at);
    `);
    await require("./pilot-clients").migrateClients(localDb);
  }else await pool.query(schema);

  const { rows } = await pool.query("SELECT id FROM users WHERE role='admin' LIMIT 1");
  if (rows.length === 0) {
    const hash = pilot ? process.env.PILOT_ADMIN_HASH : bcrypt.hashSync('cambiar123', 10);
    if (!hash) throw new Error('Falta contraseña inicial del piloto');
    await pool.query(
      "INSERT INTO users (username, password_hash, role, display_name) VALUES ($1, $2, 'admin', $3)",
      ['admin', hash, 'Administrador GVAM']
    );
    console.log(pilot ? '>> Usuario admin de prueba creado. Datos persistentes locales.' : '>> Usuario admin creado: cambiar la contraseña inicial.');
  } else if(pilot && process.env.PILOT_ADMIN_HASH) {
    await pool.query("UPDATE users SET password_hash=$1 WHERE username='admin' AND role='admin'", [process.env.PILOT_ADMIN_HASH]);
  }
}

module.exports = { pool, initDb };
