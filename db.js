const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pilot = process.env.LOCAL_PILOT === '1';
// A local pilot intentionally starts with an empty, temporary database.
const PilotPool = pilot ? require('pg-mem').newDb().adapters.createPg().Pool : Pool;
const pool = new PilotPool(pilot ? {} : { connectionString: process.env.DATABASE_URL });

async function initDb() {
  await pool.query(`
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
  `);

  const { rows } = await pool.query("SELECT id FROM users WHERE role='admin' LIMIT 1");
  if (rows.length === 0) {
    const initial = pilot ? process.env.PILOT_ADMIN_PASSWORD : 'cambiar123';
    if (!initial) throw new Error('Falta contraseña inicial del piloto');
    const hash = bcrypt.hashSync(initial, 10);
    await pool.query(
      "INSERT INTO users (username, password_hash, role, display_name) VALUES ($1, $2, 'admin', $3)",
      ['admin', hash, 'Administrador GVAM']
    );
    console.log(pilot ? '>> Usuario admin de prueba creado. Datos en memoria.' : '>> Usuario admin creado: cambiar la contraseña inicial.');
  }
}

module.exports = { pool, initDb };
