'use strict';
// Local-only organization/account separation. Production schema is untouched.
async function migrateClients(db){
  await db.exec(`
    CREATE TABLE IF NOT EXISTS clients (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, location TEXT NOT NULL DEFAULT ''
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES clients(id) ON DELETE RESTRICT;
  `);
  const done=await db.query("SELECT value FROM settings WHERE key='client_entities_v1'");
  if(done.rows.length)return;
  // Preserve old IDs so every device/network retains exactly its existing owner.
  await db.exec(`BEGIN;
    INSERT INTO clients(id,name)
      SELECT id,display_name FROM users WHERE role='client'
      OR id IN (SELECT owner_client_id FROM totems WHERE owner_client_id IS NOT NULL)
      OR id IN (SELECT owner_client_id FROM networks WHERE owner_client_id IS NOT NULL);
    UPDATE users SET client_id=id WHERE role='client';
    ALTER TABLE totems DROP CONSTRAINT IF EXISTS totems_owner_client_id_fkey;
    ALTER TABLE networks DROP CONSTRAINT IF EXISTS networks_owner_client_id_fkey;
    ALTER TABLE totems ADD CONSTRAINT totems_owner_client_id_fkey FOREIGN KEY(owner_client_id) REFERENCES clients(id) ON DELETE RESTRICT;
    ALTER TABLE networks ADD CONSTRAINT networks_owner_client_id_fkey FOREIGN KEY(owner_client_id) REFERENCES clients(id) ON DELETE RESTRICT;
    SELECT setval(pg_get_serial_sequence('clients','id'),COALESCE(max(id),1),max(id) IS NOT NULL) FROM clients;
    INSERT INTO settings(key,value) VALUES('client_entities_v1','1');
    COMMIT;`);
}
function installClients({app,pool,requireAdmin,bcrypt,auditReq}){
  const route=fn=>async(req,res)=>{try{await fn(req,res)}catch(e){if(['23503','23001'].includes(e.code))return res.status(409).json({error:'Hay registros vinculados. Reasígnalos antes de eliminar.'});if(e.code==='23505')return res.status(409).json({error:'El usuario ya existe.'});return res.status(400).json({error:e.publicMessage||'No se pudo completar la operación.'});}};
  const fail=msg=>{throw Object.assign(Error(msg),{publicMessage:msg});};
  function value(v,max=160){return String(v??'').trim().slice(0,max);}
  async function orgId(v,required=false){
    if(v==null||v===''){if(required)fail('Selecciona el cliente del usuario.');return null;}
    const id=Number(v);
    if(!Number.isSafeInteger(id)||id<1)fail('Cliente no válido.');
    if(!(await pool.query('SELECT id FROM clients WHERE id=$1',[id])).rows.length)fail('Cliente no encontrado.');
    return id;
  }
  app.get('/api/admin/clients',requireAdmin,route(async(req,res)=>{
    const {rows}=await pool.query(`SELECT c.*, (SELECT count(*)::int FROM totems t WHERE t.owner_client_id=c.id) AS totem_count,
      (SELECT count(*)::int FROM users u WHERE u.client_id=c.id AND u.role='client') AS user_count,
      (SELECT count(*)::int FROM networks n WHERE n.owner_client_id=c.id) AS network_count FROM clients c ORDER BY c.name,c.id`);
    res.json(rows);
  }));
  app.post('/api/admin/clients',requireAdmin,route(async(req,res)=>{
    const name=value(req.body.name);if(!name)fail('Introduce el nombre del cliente.');
    const {rows}=await pool.query('INSERT INTO clients(name,location) VALUES($1,$2) RETURNING id',[name,value(req.body.location)]);
    await auditReq(req,'alta_cliente',true,'Cliente registrado');res.json({ok:true,id:rows[0].id});
  }));
  app.put('/api/admin/clients/:id',requireAdmin,route(async(req,res)=>{
    const id=await orgId(req.params.id,true),name=value(req.body.name);if(!name)fail('Introduce el nombre del cliente.');
    await pool.query('UPDATE clients SET name=$1,location=$2 WHERE id=$3',[name,value(req.body.location),id]);
    await auditReq(req,'editar_cliente',true,'Cliente actualizado');res.json({ok:true});
  }));
  app.delete('/api/admin/clients/:id',requireAdmin,route(async(req,res)=>{
    const id=await orgId(req.params.id,true);
    const linked=await pool.query('SELECT (SELECT count(*) FROM users WHERE client_id=$1)+(SELECT count(*) FROM totems WHERE owner_client_id=$1)+(SELECT count(*) FROM networks WHERE owner_client_id=$1) AS n',[id]);
    if(Number(linked.rows[0].n)>0)return res.status(409).json({error:'El cliente tiene usuarios, tótems o redes vinculados. Reasígnalos primero.'});
    await pool.query('DELETE FROM clients WHERE id=$1',[id]);await auditReq(req,'borrar_cliente',true,'Cliente eliminado');res.json({ok:true});
  }));
  app.get('/api/admin/users',requireAdmin,route(async(req,res)=>{
    const {rows}=await pool.query('SELECT u.id,u.username,u.display_name,u.role,u.client_id,c.name AS client_name,(SELECT count(*)::int FROM totems t WHERE t.technician_id=u.id) AS assigned_count FROM users u LEFT JOIN clients c ON c.id=u.client_id ORDER BY u.role,u.display_name');res.json(rows);
  }));
  async function userData(body,existing){
    const username=value(body.username,100),name=value(body.display_name),role=String(body.role||'');
    if(!username||!name||!['client','technician'].includes(role))fail('Completa nombre, usuario y rol.');
    const client=role==='client'?await orgId(body.client_id,true):null;
    const pass=body.password||'';
    if(typeof pass!=='string'||(!existing&&pass.length<4)||(pass&&(pass.length<4||Buffer.byteLength(pass)>72)))fail('Contraseña de 4 a 72 caracteres.');
    return [username,name,role,client,pass];
  }
  app.post('/api/admin/users',requireAdmin,route(async(req,res)=>{
    const [username,name,role,client,pass]=await userData(req.body);
    const {rows}=await pool.query('INSERT INTO users(username,display_name,role,client_id,password_hash) VALUES($1,$2,$3,$4,$5) RETURNING id',[username,name,role,client,bcrypt.hashSync(pass,10)]);
    await auditReq(req,'alta_usuario',true,'Usuario registrado');res.json({ok:true,id:rows[0].id});
  }));
  app.put('/api/admin/users/:id',requireAdmin,route(async(req,res)=>{
    const id=Number(req.params.id),{rows}=await pool.query("SELECT id,role FROM users WHERE id=$1 AND role IN ('client','technician')",[id]);if(!rows.length)fail('Usuario no editable.');
    const [username,name,role,client,pass]=await userData(req.body,rows[0]);
    if(rows[0].role==='technician'&&role!=='technician'&&(await pool.query('SELECT id FROM totems WHERE technician_id=$1 LIMIT 1',[id])).rows.length)fail('Reasigna los tótems del técnico antes de cambiar su rol.');
    if(pass)await pool.query('UPDATE users SET username=$1,display_name=$2,role=$3,client_id=$4,password_hash=$5 WHERE id=$6',[username,name,role,client,bcrypt.hashSync(pass,10),id]);
    else await pool.query('UPDATE users SET username=$1,display_name=$2,role=$3,client_id=$4 WHERE id=$5',[username,name,role,client,id]);
    await auditReq(req,'editar_usuario',true,'Usuario actualizado');res.json({ok:true});
  }));
  app.delete('/api/admin/users/:id',requireAdmin,route(async(req,res)=>{
    const id=Number(req.params.id);const r=await pool.query("DELETE FROM users WHERE id=$1 AND role IN ('client','technician') RETURNING id",[id]);if(!r.rows.length)fail('Usuario no eliminable.');
    await auditReq(req,'borrar_usuario',true,'Usuario eliminado');res.json({ok:true});
  }));
  return {orgId};
}
module.exports={migrateClients,installClients};
