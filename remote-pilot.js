'use strict';
const { WebSocketServer, createWebSocketStream } = require('ws');
const { Client } = require('ssh2');
const crypto = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const net = require('node:net');
const express = require('express');

function hostKeys(host, port) {
  if (net.isIP(host) !== 4 || !Number.isInteger(port) || port < 1 || port > 65535) return new Set();
  const lookup = port === 22 ? host : '[' + host + ']:' + port;
  let out;
  try {
    out=execFileSync('ssh-keygen',['-F', lookup, '-f', path.join(os.homedir(),'.ssh','known_hosts')], {encoding:'utf8',timeout:3000,stdio:['ignore','pipe','ignore']});
  } catch { return new Set(); }
  return new Set(out.split(/\r?\n/).flatMap(line => {
    if (!line || line.startsWith('#') || line.startsWith('@')) return [];
    const items=line.trim().split(/\s+/);
    if (items.length < 3 || !/^(?:ssh-|ecdsa-)/.test(items[1])) return [];
    return [crypto.createHash('sha256').update(Buffer.from(items[2],'base64')).digest('hex')];
  }));
}

function install({app,server,sessionParser,pool,requireAdmin,requireOperator=requireAdmin,port,sshOptions,audit=async()=>{}}) {
  const vendor = path.dirname(path.dirname(require.resolve('@novnc/novnc')));
  app.use('/vendor/novnc', requireOperator, express.static(vendor));
  const origins = new Set(['http://127.0.0.1:'+port, 'http://localhost:'+port]);
  async function getTotem(id) {
    if (!/^\d{1,9}$/.test(String(id))) return null;
    const {rows}=await pool.query('SELECT * FROM totems WHERE id=$1',[Number(id)]);
    return rows[0] || null;
  }
  const permitted=(user,t)=>user?.role==='admin' || (user?.role==='technician' && t?.technician_id!=null && String(t.technician_id)===String(user.id));
  async function getUser(id) {
    if(id==null)return null;
    const {rows}=await pool.query('SELECT id,role FROM users WHERE id=$1',[id]);
    return rows[0]||null;
  }
  app.get('/api/admin/totems/:id/remote-info', requireOperator, async (req,res) => {
    try {
      const t=await getTotem(req.params.id);
      if (!t || !permitted(req.session?.user,t)) return res.status(404).json({error:'Tótem no encontrado'});
      const keys=hostKeys(t.zerotier_ip,Number(t.ssh_port));
      return res.json({id:t.id,name:t.name,ip:t.zerotier_ip,sshPort:t.ssh_port,knownHost:keys.size>0});
    } catch { return res.status(500).json({error:'No se pudo consultar el tótem'}); }
  });

  const wss=new WebSocketServer({noServer:true,maxPayload:4*1024*1024,perMessageDeflate:false});
  const active=new Map();
  function reject(socket,status='403 Forbidden') {
    socket.end('HTTP/1.1 '+status+'\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  }
  server.on('upgrade',(req,socket,head) => {
    socket.on('error',()=>socket.destroy());
    const match=/^\/ws\/admin\/remote\/(\d{1,9})$/.exec(req.url||'');
    if (!match || !origins.has(req.headers.origin)) return reject(socket);
    sessionParser(req, {}, async err => {
      try {
        if (err || !['admin','technician'].includes(req.session?.user?.role)) return reject(socket);
        const t=await getTotem(match[1]);
        if (!t || !permitted(await getUser(req.session.user.id),t)) return reject(socket,'404 Not Found');
        const keys=hostKeys(t.zerotier_ip,Number(t.ssh_port));
        if (!keys.size) return reject(socket);
        const config=sshOptions ? await sshOptions(t) : {host:t.zerotier_ip,port:Number(t.ssh_port),username:t.ssh_user,password:t.ssh_password};
        if (!config || typeof config !== 'object') return reject(socket);
        const id=req.sessionID+':'+t.id;
        if (active.has(id) || active.size>=4) return reject(socket,'409 Conflict');
        wss.handleUpgrade(req,socket,head,ws=>{
          active.set(id,ws);
          let channel, duplex, stopped=false, openTimer, auditTimer;
          const client=new Client();
          const log=(action,ok=true,message='')=>{
            Promise.resolve().then(()=>audit({userId:req.session.user.id,user:req.session.user.username,totemId:t.id,device:t.name,action,ok,message})).catch(()=>{});
          };
          const close=(code=1011,reason='Fin de conexión')=>{
            if (stopped) return;
            stopped=true;
            clearTimeout(openTimer); clearInterval(auditTimer);
            if(active.get(id)===ws) active.delete(id);
            if (duplex && !duplex.destroyed) duplex.destroy();
            if(channel && !channel.destroyed) channel.destroy();
            client.end();
            if(ws.readyState===1) ws.close(code,reason);
            if(code!==1000) log('remote.failure',false,reason);
            log('remote.close',code===1000,reason);
          };
          log('remote.start');
          ws.on('error',()=>close());
          ws.on('close',code=>close(code===1000?1000:1011,code===1000?'Fin de conexión':'Conexión interrumpida'));
          // Do not receive screen-control messages before SSH channel creation.
          ws.on('message',function beforeReady(){ if(!channel) close(1008,'Canal no preparado'); });
          client.on('error',()=>close(1011,'SSH no disponible o clave de host distinta'));
          client.on('close',()=>close(1011,'SSH cerrado'));
          client.on('end',()=>close(1011,'SSH cerrado'));
          openTimer=setTimeout(()=>close(1011,'Tiempo de espera agotado'),20000);
          auditTimer=setInterval(()=>{
            req.sessionStore.get(req.sessionID,async (err,current)=>{
              try {
                const latest=await getTotem(t.id);
                if(err || !latest || !current?.user || !permitted(await getUser(current.user.id),latest) || (current.cookie?.expires && new Date(current.cookie.expires)<new Date())) return close(1008,'Sesión o permiso revocado');
                if(latest.zerotier_ip!==t.zerotier_ip || Number(latest.ssh_port)!==Number(t.ssh_port)) close(1008,'Configuración modificada');
              } catch { close(1008,'Permiso no verificable'); }
            });
          },10000);
          client.once('ready',()=>{
            if(stopped) return;
            // Fixed destination on the selected totem. Never accept arbitrary host/port from browser.
            client.forwardOut('127.0.0.1',0,'127.0.0.1',5900,(err,stream)=>{
              if(err) return close(1011,'TightVNC no disponible');
              if(stopped){stream.destroy();return;}
              channel=stream;
              clearTimeout(openTimer);
              duplex=createWebSocketStream(ws,{encoding:null});
              duplex.on('error',()=>close());
              channel.on('error',()=>close());
              channel.on('close',()=>close(1011,'TightVNC cerrado'));
              channel.on('end',()=>close(1011,'TightVNC cerrado'));
              duplex.pipe(channel); channel.pipe(duplex);
              log('remote.connect');
            });
          });
          try {
            client.connect({
              ...config, host:t.zerotier_ip, port:Number(t.ssh_port),
              hostVerifier:key=>keys.has(crypto.createHash('sha256').update(key).digest('hex')),
              readyTimeout:15000,keepaliveInterval:20000,keepaliveCountMax:3
            });
          } catch { close(); }
        });
      } catch { reject(socket,'500 Internal Server Error'); }
    });
  });
}
module.exports={install,hostKeys};
