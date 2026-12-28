const express = require('express');
const http = require('http');
const crypto = require('crypto');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { NodeSSH } = require('node-ssh');
const net = require('net');
const path = require('path');
const { pool, initDb } = require('./db');

// Red de seguridad: un error asincrono suelto (ej. un socket SSH que se
// cierra de golpe) no debe tumbar todo el dashboard. Lo registramos y
// seguimos funcionando en vez de crashear el proceso completo.
process.on('uncaughtException', (err) => {
  console.error('Error no capturado (el servidor sigue funcionando):', err.message);
});
process.on('unhandledRejection', (err) => {
  console.error('Promesa rechazada sin capturar (el servidor sigue funcionando):', err);
});

const app = express();
const LOCAL_PILOT = process.env.LOCAL_PILOT === '1';
const vault = LOCAL_PILOT ? require('./pilot-vault') : null;
const safeEncrypt = value=>LOCAL_PILOT?vault.encrypt(value):value;
const secretSettings = new Set(['zt_api_token','default_ssh_password']);
const safeTotem = ({ssh_password,ssh_key_path,ssh_key_passphrase,...rest})=>({
  ...rest, ...(LOCAL_PILOT ? {ssh_key_configured:!!ssh_key_path,ssh_password_configured:!!ssh_password} : {})
});
async function audit({userId=null,user='Sistema',totemId=null,device='',action,ok,message=''}) {
  if(!LOCAL_PILOT)return;
  // Do not store raw command output, passwords, SSH connection objects or traces.
  const limit=(v,n)=>String(v??'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,n);
  try{await pool.query('INSERT INTO ops_audit (user_id,user_name,totem_id,device,action,ok,message) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [userId,limit(user,100),totemId,limit(device,120),limit(action,64),!!ok,limit(message,240)]);}catch{console.error('No se pudo registrar la actuación');}
}
function auditReq(req,action,ok,message='',t=null) {
 const u=req.session?.user||{};return audit({userId:u.id,user:u.username,totemId:t?.id,device:t?.name,action,ok,message});
}
const PORT = Number(process.env.PORT || (LOCAL_PILOT ? 3100 : 3000));
if (LOCAL_PILOT) {
  app.use((req, res, next) => {
    if (!['127.0.0.1:' + PORT, 'localhost:' + PORT].includes(req.headers.host)) {
      return res.status(403).send('Piloto exclusivamente local');
    }
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
}
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
const sessionParser = session({
  name: LOCAL_PILOT ? 'gvam-pilot.sid' : 'connect.sid',
  secret: process.env.SESSION_SECRET || (LOCAL_PILOT ? crypto.randomBytes(32).toString('hex') : 'CAMBIA-ESTO-por-una-frase-larga-y-secreta'),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'strict', maxAge: 1000 * 60 * 60 * 8 }
});
app.use(sessionParser);
const server = http.createServer(app);

// -----------------------------------------------------------------------
// Comandos permitidos (whitelist). El cliente NUNCA manda texto libre:
// solo elige una de estas claves, y aqui se traduce al comando real.
// -----------------------------------------------------------------------
const ACCIONES = {
  reiniciar_totem:   { label: 'Reiniciar tótem',            cmd: 'shutdown /r /t 5',                                   admin_only: false, destructive: true },
  apagar_totem:      { label: 'Apagar tótem',                cmd: 'shutdown /s /t 5',                                  admin_only: false, destructive: true },
  reiniciar_chrome:  { label: 'Reiniciar Chrome (kiosco)',   cmd: 'taskkill /F /IM chrome.exe',                        admin_only: false, destructive: true },
  ver_estado:        { label: 'Ver estado del equipo',       cmd: 'echo %COMPUTERNAME% && whoami && date /t && time /t', admin_only: false, destructive: false },
  ver_ip:            { label: 'Ver IP y red',                cmd: 'ipconfig',                                          admin_only: true,  destructive: false },
  ver_procesos:      { label: 'Ver procesos activos',        cmd: 'tasklist',                                          admin_only: true,  destructive: false },
  ver_disco:         { label: 'Espacio en disco',             cmd: 'wmic logicaldisk get size,freespace,caption',       admin_only: true,  destructive: false },
  reiniciar_ssh:     { label: 'Reiniciar servicio SSH',       cmd: 'net stop sshd && net start sshd',                   admin_only: true,  destructive: true },
};

// -----------------------------------------------------------------------
// Middlewares de auth
// -----------------------------------------------------------------------
async function requireLogin(req,res,next) {
  if (!req.session.user) return res.status(401).json({error:'No autenticado'});
  if(LOCAL_PILOT){
    try{
      const {rows}=await pool.query('SELECT u.id,u.username,u.role,u.display_name,u.client_id,c.name AS client_name FROM users u LEFT JOIN clients c ON c.id=u.client_id WHERE u.id=$1',[req.session.user.id]);
      if(!rows[0]){req.session.destroy(()=>{});return res.status(401).json({error:'Sesión terminada'});}
      req.session.user=rows[0];
    }catch{return res.status(503).json({error:'Base de datos no disponible'});}
  }
  next();
}
function requireAdmin(req,res,next){
  return requireLogin(req,res,()=>req.session.user.role==='admin'?next():res.status(403).json({error:'Solo admin'}));
}
function requireOperator(req,res,next){
  return requireLogin(req,res,()=>LOCAL_PILOT && ['admin','technician'].includes(req.session.user.role)?next():res.status(403).json({error:'Solo administradores y técnicos asignados'}));
}

// -----------------------------------------------------------------------
// AUTH
// -----------------------------------------------------------------------
const loginAttempts=new Map();
app.post('/api/login', async (req, res) => {
  const { username, password } = req.body||{};
  if(typeof username!=='string'||typeof password!=='string')return res.status(400).json({error:'Datos no válidos'});
  if(LOCAL_PILOT){
    const now=Date.now(); for(const [k,v] of loginAttempts)if(now-v.since>60000)loginAttempts.delete(k);
    const k=req.ip, current=loginAttempts.get(k)||{since:now,n:0};
    if(current.n>=12)return res.status(429).json({error:'Demasiados intentos. Espera un minuto.'});
    current.n++;loginAttempts.set(k,current);
  }
  const { rows } = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
  const user = rows[0];
  if (!user || !bcrypt.compareSync(password || '', user.password_hash)) {
    if(LOCAL_PILOT)await audit({user:username,action:'login',ok:false,message:'Acceso rechazado'});
    return res.status(401).json({ error: 'Usuario o clave incorrectos' });
  }
  req.session.regenerate(async err => {
    if (err) return res.status(500).json({ error: 'Error de sesión' });
    req.session.user = { id: user.id, username: user.username, role: user.role, display_name: user.display_name, ...(LOCAL_PILOT?{client_id:user.client_id}:{}) };
    loginAttempts.delete(req.ip);
    await auditReq(req,'login',true,'Acceso autorizado');
    res.json({ ok: true, user: req.session.user, pilot:LOCAL_PILOT });
  });
});

app.post('/api/logout', async (req, res) => {
  if(req.session.user)await auditReq(req,'logout',true,'Sesión cerrada');
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/me', requireLogin, (req, res) => res.json(req.session.user));

app.post('/api/me/password', requireLogin, async (req, res) => {
  const { current_password, new_password } = req.body;
  if (!current_password || !new_password) return res.status(400).json({ error: 'Faltan datos' });
  if (new_password.length < 4) return res.status(400).json({ error: 'La nueva contraseña es demasiado corta' });

  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.session.user.id]);
  const user = rows[0];
  if (!user || !bcrypt.compareSync(current_password, user.password_hash)) {
    return res.status(401).json({ error: 'La contraseña actual no es correcta' });
  }
  const hash = bcrypt.hashSync(new_password, 10);
  if (LOCAL_PILOT && user.role === 'admin') {
    if (Buffer.byteLength(new_password)>72) return res.status(400).json({error:'Máximo 72 bytes'});
    try { require('./pilot-auth').saveHash(hash); } catch { return res.status(500).json({error:'No se pudo guardar la contraseña local'}); }
  }
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.session.user.id]);
  res.json({ ok: true });
});

// -----------------------------------------------------------------------
// TOTEMS: listar (cliente ve solo los suyos, admin los ve todos)
// -----------------------------------------------------------------------
app.get('/api/totems', requireLogin, async (req, res) => {
  const { rows } = req.session.user.role === 'admin'
    ? await pool.query('SELECT * FROM totems ORDER BY id')
    : await pool.query(LOCAL_PILOT && req.session.user.role==='technician' ? 'SELECT * FROM totems WHERE technician_id = $1 ORDER BY id' : 'SELECT * FROM totems WHERE owner_client_id = $1 ORDER BY id', [LOCAL_PILOT && req.session.user.role==='client' ? req.session.user.client_id : req.session.user.id]);

  // No enviar nunca la contraseña SSH al navegador
  const safe = LOCAL_PILOT && req.session.user.role==='client' ? rows.map(({id,name,location})=>({id,name,location})) : rows.map(safeTotem);
  res.json(safe);
});

// Comprobar si un totem esta online (TCP connect al puerto SSH, rapido y sin credenciales)
app.get('/api/totems/:id/status', requireLogin, async (req, res) => {
  const totem = await getTotemForUser(req, req.params.id);
  if (!totem) return res.status(404).json({ error: 'No encontrado' });

  const socket = new net.Socket();
  const timeout = 2500;
  let done = false;
  socket.setTimeout(timeout);
  socket.on('connect', () => { done = true; socket.destroy(); res.json({ online: true }); });
  socket.on('timeout', () => { if (!done) { done = true; socket.destroy(); res.json({ online: false }); } });
  socket.on('error', () => { if (!done) { done = true; res.json({ online: false }); } });
  socket.connect(totem.ssh_port, totem.zerotier_ip);
});

// Lista de acciones disponibles (para pintar los botones)
app.get('/api/acciones', requireLogin, (req, res) => {
  const esAdmin = req.session.user.role === 'admin';
  const lista = Object.entries(ACCIONES)
    .filter(([key, v]) => (!LOCAL_PILOT || key!=='reiniciar_ssh') && (esAdmin || !v.admin_only))
    .map(([key, v]) => ({ key, label: v.label, destructive: v.destructive }));
  res.json(lista);
});

// Ejecutar una accion sobre un totem (via SSH, en el servidor)
app.post('/api/totems/:id/accion', requireLogin, async (req, res) => {
  const totem = await getTotemForUser(req, req.params.id);
  if (!totem) return res.status(404).json({ error: 'No encontrado' });

  const accion = ACCIONES[req.body.accion];
  if (!Object.prototype.hasOwnProperty.call(ACCIONES, req.body.accion)) return res.status(400).json({ error: 'Acción no permitida' });
  if (accion.admin_only && req.session.user.role !== 'admin') return res.status(403).json({ error: 'Solo admin' });
  if(LOCAL_PILOT && req.body.accion==='reiniciar_ssh')return res.status(400).json({error:'Reinicio SSH no habilitado en el piloto'});
  if(LOCAL_PILOT && accion.destructive && req.body.confirmed!==true)return res.status(400).json({error:'Debes confirmar la acción'});

  const ssh = new NodeSSH();
  try {
    await ssh.connect(LOCAL_PILOT ? await vault.sshOptions(totem) : {
      host: totem.zerotier_ip,
      port: totem.ssh_port,
      username: totem.ssh_user,
      password: totem.ssh_password,
      readyTimeout: 15000,
    });
    // Si la conexion se corta de golpe (ej. el propio comando reinicia sshd),
    // el socket puede emitir 'error' despues de que ya respondimos. Sin este
    // listener, ese error tumba TODO el proceso Node. Lo capturamos y listo.
    if (ssh.connection) {
      ssh.connection.on('error', (e) => {
        console.error('Aviso: error de socket SSH tras la respuesta (ignorado):', e.message);
      });
    }
    const clientPilot=LOCAL_PILOT&&req.session.user.role==='client';
    const result = await ssh.execCommand(clientPilot&&req.body.accion==='ver_estado'?'echo %COMPUTERNAME% && date /t && time /t':accion.cmd);
    if(LOCAL_PILOT)try{monitor?.noteSSH?.(totem);}catch{}
    ssh.dispose();
    await auditReq(req,req.body.accion,result.code===0,result.code===0?'Comando ejecutado':'Comando devolvió error',totem);
    res.json(clientPilot?{ok:result.code===0,stdout:req.body.accion==='ver_estado'&&result.code===0?require('./ssh-diagnostics').cleanOutput(result.stdout):'',stderr:''}:{ok:result.code===0,stdout:result.stdout,stderr:result.stderr});
  } catch (err) {
    ssh.dispose();await auditReq(req,req.body.accion,false,'Fallo de conexión o ejecución',totem);
    res.status(500).json({ error: LOCAL_PILOT?'No se pudo conectar por SSH: revisa acceso y huella del host':'No se pudo conectar por SSH: ' + err.message });
  }
});

async function getTotemForUser(req, id) {
  const { rows } = await pool.query('SELECT * FROM totems WHERE id = $1', [id]);
  const totem = rows[0];
  if (!totem) return null;
  if (req.session.user.role === 'admin') return totem;
  if(LOCAL_PILOT && req.session.user.role==='technician')return totem.technician_id===req.session.user.id?totem:null;
  if (LOCAL_PILOT) return req.session.user.role==='client' && req.session.user.client_id!=null && totem.owner_client_id===req.session.user.client_id ? totem:null;
  if (totem.owner_client_id === req.session.user.id) return totem;
  return null;
}

// -----------------------------------------------------------------------
// ADMIN: gestionar clientes y totems
// -----------------------------------------------------------------------
app.get('/api/admin/clientes', requireAdmin, async (req, res) => {
  if(LOCAL_PILOT)return res.status(410).json({error:'Usa Clientes y Usuarios por separado.'});
  const { rows } = await pool.query("SELECT id, username, display_name, role FROM users WHERE role IN ('client','technician') ORDER BY id");
  res.json(rows);
});

app.post('/api/admin/clientes', requireAdmin, async (req, res) => {
  if(LOCAL_PILOT)return res.status(410).json({error:'Usa Clientes y Usuarios por separado.'});
  const { username, password, display_name } = req.body;
  const role=LOCAL_PILOT && req.body.role==='technician'?'technician':'client';
  if (!username || !password || !display_name) return res.status(400).json({ error: 'Faltan datos' });
  const hash = bcrypt.hashSync(password, 10);
  try {
    const { rows } = await pool.query(
      "INSERT INTO users (username, password_hash, role, display_name) VALUES ($1, $2, $3, $4) RETURNING id",
      [username, hash, role, display_name]
    );
    res.json({ ok: true, id: rows[0].id });
  } catch (e) {
    res.status(400).json({ error: 'No se pudo crear (¿usuario duplicado?)' });
  }
});

app.put('/api/admin/clientes/:id', requireAdmin, async (req, res) => {
  if(LOCAL_PILOT)return res.status(410).json({error:'Usa Clientes y Usuarios por separado.'});
  const { username, password, display_name } = req.body;
  if (!username || !display_name) return res.status(400).json({ error: 'Faltan datos' });
  try {
    if (password && password.trim() !== '') {
      const hash = bcrypt.hashSync(password, 10);
      await pool.query(
        "UPDATE users SET username=$1, display_name=$2, password_hash=$3 WHERE id=$4 AND role IN ('client','technician')",
        [username, display_name, hash, req.params.id]
      );
    } else {
      await pool.query(
        "UPDATE users SET username=$1, display_name=$2 WHERE id=$3 AND role IN ('client','technician')",
        [username, display_name, req.params.id]
      );
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: 'No se pudo actualizar (¿usuario duplicado?)' });
  }
});

app.delete('/api/admin/clientes/:id', requireAdmin, async (req, res) => {
  if(LOCAL_PILOT)return res.status(410).json({error:'Usa Clientes y Usuarios por separado.'});
  await pool.query("DELETE FROM users WHERE id = $1 AND role IN ('client','technician')", [req.params.id]);
  await pool.query("UPDATE totems SET owner_client_id = NULL WHERE owner_client_id = $1", [req.params.id]);
  await pool.query("UPDATE networks SET owner_client_id = NULL WHERE owner_client_id = $1", [req.params.id]);
  res.json({ ok: true });
});

const pilotClients=LOCAL_PILOT?require('./pilot-clients').installClients({app,pool,requireAdmin,bcrypt,auditReq}):null;
async function roleId(value,role){
  if(value==null||value==='')return null;
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n<1)throw Error('Asignación no válida');
  const {rows}=await pool.query('SELECT id FROM users WHERE id=$1 AND role=$2',[n,role]);
  if(!rows.length)throw Error('Asignación no válida');
  return n;
}
async function pilotTotemBody(body,actual=null){
  const ip=String(body.zerotier_ip||'').trim();
  const port=Number(body.ssh_port||22);
  if(net.isIP(ip)!==4 || !Number.isInteger(port)||port<1||port>65535)throw Error('IP IPv4 o puerto SSH no válido');
  const name=String(body.name||'').trim();
  const user=String(body.ssh_user||'Admin').trim();
  const network=String(body.zt_network_id||'').trim();
  if(!name||!user||!network)throw Error('Faltan datos del tótem');
  const {rows}=await pool.query('SELECT id FROM networks WHERE zt_network_id=$1',[network]);
  if(!rows.length)throw Error('Red no registrada');
  const owner=await pilotClients.orgId(body.owner_client_id);
  const tech=await roleId(body.technician_id,'technician');
  const method=body.ssh_auth_method==='key'?'key':'password';
  let password='',keyPath='',passphrase='';
  if(method==='key'){
    if(body.ssh_key_path){vault.privateKeyFile(String(body.ssh_key_path));keyPath=vault.encrypt(body.ssh_key_path);}
    else if(actual?.ssh_auth_method==='key')keyPath=actual.ssh_key_path||'';
    if(!keyPath)throw Error('Indica una clave privada de tu carpeta .ssh');
    if(body.ssh_key_passphrase)passphrase=vault.encrypt(body.ssh_key_passphrase);
    else if(!body.ssh_key_path&&actual?.ssh_auth_method==='key')passphrase=actual.ssh_key_passphrase||'';
  } else {
    if(body.ssh_password)password=vault.encrypt(body.ssh_password);
    else if(actual?.ssh_auth_method==='password')password=actual.ssh_password;
    if(!password)throw Error('Debes introducir una contraseña SSH');
  }
  return [name,String(body.location||''),ip,user,password,port,owner,network,tech,method,keyPath,passphrase];
}
app.post('/api/admin/totems', requireAdmin, async (req, res) => {
  if(LOCAL_PILOT){
    try{
      const values=await pilotTotemBody(req.body);
      const {rows}=await pool.query('INSERT INTO totems (name,location,zerotier_ip,ssh_user,ssh_password,ssh_port,owner_client_id,zt_network_id,technician_id,ssh_auth_method,ssh_key_path,ssh_key_passphrase) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id',values);
      await auditReq(req,'alta_totem',true,'Tótem registrado',{id:rows[0].id,name:values[0]});
      return res.json({ok:true,id:rows[0].id});
    }catch(e){return res.status(400).json({error:'No se pudo registrar. Comprueba red, IP, credencial SSH y asignaciones.'});}
  }
  const { name, location, zerotier_ip, ssh_user, ssh_password, ssh_port, owner_client_id, zt_network_id } = req.body;
  if (!name || !zerotier_ip || !ssh_password) return res.status(400).json({ error: 'Faltan datos' });
  if (!zt_network_id) return res.status(400).json({ error: 'Debes indicar a que red pertenece este totem' });
  const { rows } = await pool.query(
    `INSERT INTO totems (name, location, zerotier_ip, ssh_user, ssh_password, ssh_port, owner_client_id, zt_network_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [name, location || '', zerotier_ip, ssh_user || 'Admin', ssh_password, ssh_port || 22, owner_client_id || null, zt_network_id]
  );
  res.json({ ok: true, id: rows[0].id });
});

app.put('/api/admin/totems/:id', requireAdmin, async (req, res) => {
  if(LOCAL_PILOT){
    try{
      const {rows}=await pool.query('SELECT * FROM totems WHERE id=$1',[req.params.id]);
      if(!rows[0])return res.status(404).json({error:'Tótem no encontrado'});
      const values=await pilotTotemBody(req.body,rows[0]);
      await pool.query('UPDATE totems SET name=$1,location=$2,zerotier_ip=$3,ssh_user=$4,ssh_password=$5,ssh_port=$6,owner_client_id=$7,zt_network_id=$8,technician_id=$9,ssh_auth_method=$10,ssh_key_path=$11,ssh_key_passphrase=$12 WHERE id=$13',[...values,req.params.id]);
      await auditReq(req,'editar_totem',true,'Configuración actualizada',{id:rows[0].id,name:values[0]});
      return res.json({ok:true});
    }catch(e){return res.status(400).json({error:'No se pudo actualizar. Comprueba red, IP, credencial SSH y asignaciones.'});}
  }
  const { name, location, zerotier_ip, ssh_user, ssh_password, ssh_port, owner_client_id, zt_network_id } = req.body;
  if (!name || !zerotier_ip) return res.status(400).json({ error: 'Faltan datos' });
  if (!zt_network_id) return res.status(400).json({ error: 'Debes indicar a que red pertenece este totem' });

  const { rows } = await pool.query('SELECT * FROM totems WHERE id = $1', [req.params.id]);
  const actual = rows[0];
  if (!actual) return res.status(404).json({ error: 'No encontrado' });

  // Si no mandan contraseña nueva, se conserva la que ya tenia
  const passwordFinal = ssh_password && ssh_password.trim() !== '' ? ssh_password : actual.ssh_password;

  await pool.query(
    `UPDATE totems SET name=$1, location=$2, zerotier_ip=$3, ssh_user=$4, ssh_password=$5, ssh_port=$6, owner_client_id=$7, zt_network_id=$8
     WHERE id = $9`,
    [name, location || '', zerotier_ip, ssh_user || 'Admin', passwordFinal, ssh_port || 22, owner_client_id || null, zt_network_id, req.params.id]
  );
  res.json({ ok: true });
});

app.delete('/api/admin/totems/:id', requireAdmin, async (req, res) => {
  await pool.query('DELETE FROM totems WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

// -----------------------------------------------------------------------
// SETTINGS: token de la API de ZeroTier + credenciales SSH por defecto
// -----------------------------------------------------------------------
async function getSetting(key, fallback = '') {
  const { rows } = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
  return rows[0] ? (LOCAL_PILOT && secretSettings.has(key)?vault.decrypt(rows[0].value):rows[0].value) : fallback;
}
async function setSetting(key, value) {
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, LOCAL_PILOT && secretSettings.has(key)?safeEncrypt(value):value]
  );
}

app.get('/api/admin/settings', requireAdmin, async (req, res) => {
  res.json({
    zt_api_token_set: !!(await getSetting('zt_api_token')),
    default_ssh_user: await getSetting('default_ssh_user', 'Admin'),
    default_ssh_password_set: !!(await getSetting('default_ssh_password')),
  });
});

app.post('/api/admin/settings', requireAdmin, async (req, res) => {
  const { zt_api_token, default_ssh_user, default_ssh_password } = req.body;
  if (zt_api_token) await setSetting('zt_api_token', zt_api_token);
  if (default_ssh_user) await setSetting('default_ssh_user', default_ssh_user);
  if (default_ssh_password) await setSetting('default_ssh_password', default_ssh_password);
  res.json({ ok: true });
});

// -----------------------------------------------------------------------
// NETWORKS: redes de ZeroTier conocidas, cada una opcionalmente
// asignada a un cliente
// -----------------------------------------------------------------------
app.get('/api/admin/networks', requireAdmin, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM networks ORDER BY id');
  res.json(rows);
});

app.post('/api/admin/networks', requireAdmin, async (req, res) => {
  const { zt_network_id, name, owner_client_id } = req.body;
  if (!zt_network_id || !name) return res.status(400).json({ error: 'Faltan datos' });
  if(LOCAL_PILOT && !/^[a-f0-9]{16}$/i.test(zt_network_id))return res.status(400).json({error:'Network ID debe tener 16 caracteres hexadecimales.'});
  try {
    const owner=LOCAL_PILOT?await pilotClients.orgId(owner_client_id):owner_client_id||null;
    const { rows } = await pool.query(
      'INSERT INTO networks (zt_network_id, name, owner_client_id) VALUES ($1, $2, $3) RETURNING id',
      [zt_network_id, name, owner]
    );
    res.json({ ok: true, id: rows[0].id });
  } catch (e) {
    res.status(400).json({ error: 'Esa red ya estaba dada de alta' });
  }
});

app.put('/api/admin/networks/:id', requireAdmin, async (req, res) => {
  const { zt_network_id, name, owner_client_id } = req.body;
  if (!zt_network_id || !name) return res.status(400).json({ error: 'Faltan datos' });
  if(LOCAL_PILOT && !/^[a-f0-9]{16}$/i.test(zt_network_id))return res.status(400).json({error:'Network ID debe tener 16 caracteres hexadecimales.'});
  try {
    const owner=LOCAL_PILOT?await pilotClients.orgId(owner_client_id):owner_client_id||null;
    if(LOCAL_PILOT && (await pool.query('SELECT t.id FROM totems t JOIN networks n ON n.zt_network_id=t.zt_network_id WHERE n.id=$1 AND n.zt_network_id<>$2 LIMIT 1',[req.params.id,zt_network_id])).rows.length)return res.status(409).json({error:'No cambies el ID de una red con tótems vinculados.'});
    await pool.query(
      'UPDATE networks SET zt_network_id = $1, name = $2, owner_client_id = $3 WHERE id = $4',
      [zt_network_id, name, owner, req.params.id]
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: 'No se pudo actualizar (¿Network ID duplicado?)' });
  }
});

app.delete('/api/admin/networks/:id', requireAdmin, async (req, res) => {
  if(LOCAL_PILOT&&(await pool.query('SELECT t.id FROM totems t JOIN networks n ON n.zt_network_id=t.zt_network_id WHERE n.id=$1 LIMIT 1',[req.params.id])).rows.length)return res.status(409).json({error:'La red contiene tótems. Reasígnalos antes de eliminarla.'});
  await pool.query('DELETE FROM networks WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

// Sincronizar: pide a la API de ZeroTier los miembros de la red y
// crea/actualiza los totems correspondientes automaticamente.
app.post('/api/admin/networks/:id/sync', requireAdmin, async (req, res) => {
  const { rows: netRows } = await pool.query('SELECT * FROM networks WHERE id = $1', [req.params.id]);
  const netw = netRows[0];
  if (!netw) return res.status(404).json({ error: 'Red no encontrada' });

  const token = await getSetting('zt_api_token');
  if (!token) return res.status(400).json({ error: 'Falta configurar el token de la API de ZeroTier en Ajustes' });

  const defaultUser = await getSetting('default_ssh_user', 'Admin');
  const defaultPass = await getSetting('default_ssh_password');
  if (!defaultPass) return res.status(400).json({ error: 'Falta configurar la contraseña SSH por defecto en Ajustes' });

  try {
    const r = await fetch(`https://api.zerotier.com/api/v1/network/${netw.zt_network_id}/member`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!r.ok) return res.status(502).json({ error: 'ZeroTier API respondio ' + r.status });
    const miembros = await r.json();

    let creados = 0, actualizados = 0;
    for (const m of miembros) {
      if (!m.config || !m.config.authorized) continue; // solo autorizados
      const ip = (m.config.ipAssignments && m.config.ipAssignments[0]) || null;
      if (!ip) continue; // sin IP asignada, no se puede conectar aun
      const nombre = m.name || m.nodeId;

      const { rows: existRows } = await pool.query('SELECT id FROM totems WHERE zt_device_id = $1', [m.nodeId]);
      if (existRows[0]) {
        await pool.query(
          'UPDATE totems SET name = $1, zerotier_ip = $2, owner_client_id = $3 WHERE id = $4',
          [nombre, ip, netw.owner_client_id, existRows[0].id]
        );
        actualizados++;
      } else {
        await pool.query(
          `INSERT INTO totems (name, location, zerotier_ip, ssh_user, ssh_password, owner_client_id, zt_network_id, zt_device_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [nombre, netw.name, ip, defaultUser, safeEncrypt(defaultPass), netw.owner_client_id, netw.zt_network_id, m.nodeId]
        );
        creados++;
      }
    }
    res.json({ ok: true, creados, actualizados, total: miembros.length });
  } catch (err) {
    res.status(500).json({ error: 'Error al sincronizar: ' + err.message });
  }
});


app.get('/api/admin/remote-pilot', requireAdmin, (req,res) => res.json({enabled: LOCAL_PILOT}));
let monitor;
if (LOCAL_PILOT) {
  const sshOptions=vault.sshOptions;
  monitor=require('./ops-monitor').installMonitoring({app,pool,requireOperator,sshOptions,audit,enabled:true});
  require('./ops-actions').installActions({app,pool,requireOperator,requireAdmin,sshOptions,audit,monitor});
  require('./remote-pilot').install({app,server,sessionParser,pool,requireAdmin,requireOperator,port:PORT,sshOptions,audit});
  const requireClient=(req,res,next)=>req.session.user.role==='client'&&req.session.user.client_id!=null?next():res.status(403).json({error:'Solo clientes'});
  app.get('/api/client/overview',requireLogin,requireClient,async(req,res)=>{
    try{
      const {rows}=await pool.query('SELECT * FROM totems WHERE owner_client_id=$1 ORDER BY id',[req.session.user.client_id]);
      const devices=rows.map(t=>{
        const d=monitor.getSnapshot(t),m=d.metrics||{};
        return {id:t.id,name:t.name,location:t.location||'',state:d.maintenance?'maintenance':d.ssh.status,connected:d.ssh.status==='online',application:d.chrome,checkedAt:d.checkedAt,lastSeen:d.lastSeen,metrics:{cpuPct:m.cpuPct??null,ramPct:m.ramPct??null,diskFreePct:m.diskFreePct??null,uptimeSeconds:m.uptimeSeconds??null,lastBoot:m.lastBoot??null}};
      });
      res.json({devices});
    }catch{res.status(500).json({error:'No se pudo consultar el estado de los dispositivos'});}
  });
  app.get('/api/client/history',requireLogin,requireClient,async(req,res)=>{
    try{
      const args=[req.session.user.client_id];
      let extra='';
      if(req.query.totemId!==undefined){const id=Number(req.query.totemId);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Identificador no válido'});if(!await getTotemForUser(req,id))return res.status(404).json({error:'No encontrado'});args.push(id);extra=' AND t.id=$2';}
      const {rows}=await pool.query("SELECT a.at,t.id AS totem_id,t.name AS device,a.action,a.ok FROM ops_audit a JOIN totems t ON a.totem_id=t.id JOIN users u ON a.user_id=u.id WHERE t.owner_client_id=$1 AND u.client_id=$1 AND u.role='client' AND a.action IN ('reiniciar_totem','apagar_totem','reiniciar_chrome','ver_estado')"+extra+" ORDER BY a.id DESC LIMIT 100",args);
      res.json(rows.map(r=>({...r,label:ACCIONES[r.action]?.label||'Operación'})));
    }catch{res.status(500).json({error:'No se pudo consultar el historial'});}
  });
  app.get('/api/ops/history',requireOperator,async(req,res)=>{
    try{
      const args=[];
      const clauses=[];
      if(req.session.user.role==='technician'){
        args.push(req.session.user.id);
        clauses.push('(t.technician_id=$'+args.length+' OR (a.totem_id IS NULL AND a.user_id=$'+args.length+'))');
      }
      if(req.query.totemId){
        const id=Number(req.query.totemId);
        if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Identificador no válido'});
        args.push(id);clauses.push('a.totem_id=$'+args.length);
      }
      const {rows}=await pool.query('SELECT a.at,a.user_name AS "user",a.totem_id,a.device,a.action,a.ok,a.message FROM ops_audit a LEFT JOIN totems t ON a.totem_id=t.id '+(clauses.length?'WHERE '+clauses.join(' AND '):'')+' ORDER BY a.id DESC LIMIT 200',args);
      res.json(rows);
    }catch{res.status(500).json({error:'No se pudo consultar el historial'});}
  });
}


// Espera a que Postgres este listo (util en Docker Compose al arrancar
// los dos contenedores a la vez) antes de crear las tablas y arrancar.
async function start() {
  const maxIntentos = 20;
  for (let i = 1; i <= maxIntentos; i++) {
    try {
      await pool.query('SELECT 1');
      break;
    } catch (e) {
      console.log(`Esperando a PostgreSQL... (intento ${i}/${maxIntentos})`);
      await new Promise((r) => setTimeout(r, 1500));
      if (i === maxIntentos) throw e;
    }
  }
  await initDb();
  server.listen(PORT, LOCAL_PILOT ? '127.0.0.1' : '0.0.0.0', () => console.log(`Dashboard de totems escuchando en http://127.0.0.1:${PORT}`));
}

if(LOCAL_PILOT){
  let stopping=false;
  async function stop(){
    if(stopping)return;stopping=true;
    monitor?.stop();
    server.close(()=>{});
    try{await pool.end()}catch{}
    process.exit(0);
  }
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
start().catch(e=>{console.error('No se pudo iniciar el portal:',e.message);process.exit(1)});
