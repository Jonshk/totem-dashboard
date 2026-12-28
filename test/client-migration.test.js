'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {migrateClients}=require('../pilot-clients');
test('migration preserves old center access and assignments, runs once',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`CREATE TABLE users(id SERIAL PRIMARY KEY,display_name TEXT,role TEXT);
    CREATE TABLE totems(id SERIAL PRIMARY KEY,owner_client_id INTEGER REFERENCES users(id) ON DELETE SET NULL);
    CREATE TABLE networks(id SERIAL PRIMARY KEY,owner_client_id INTEGER REFERENCES users(id) ON DELETE SET NULL);
    CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO users(id,display_name,role) VALUES(1,'Admin','admin'),(7,'Centro anterior','client'),(9,'Técnico','technician');
    INSERT INTO totems(owner_client_id) VALUES(7),(NULL);
    INSERT INTO networks(owner_client_id) VALUES(7);`);
  await migrateClients(db);await migrateClients(db);
  assert.deepEqual((await db.query('SELECT id,name FROM clients ORDER BY id')).rows,[{id:7,name:'Centro anterior'}]);
  assert.equal((await db.query('SELECT client_id FROM users WHERE id=7')).rows[0].client_id,7);
  assert.equal((await db.query('SELECT owner_client_id FROM totems WHERE id=1')).rows[0].owner_client_id,7);
  assert.equal((await db.query('SELECT owner_client_id FROM networks WHERE id=1')).rows[0].owner_client_id,7);
  const c=(await db.query("INSERT INTO clients(name) VALUES('Nuevo') RETURNING id")).rows[0].id;assert.ok(c>7);
  await assert.rejects(db.query('DELETE FROM clients WHERE id=7'));
  await db.query('DELETE FROM users WHERE id=7');
  assert.equal((await db.query('SELECT owner_client_id FROM totems WHERE id=1')).rows[0].owner_client_id,7);
 }finally{await db.close();}
});
