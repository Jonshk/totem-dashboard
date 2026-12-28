'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const http=require('node:http');
const WebSocket=require('ws');
const {install}=require('../remote-pilot');

test('Control remoto: técnico sólo accede a sus tótems y se comprueba rol actual',async t=>{
  const app=express(), server=http.createServer(app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const port=server.address().port, origin='http://127.0.0.1:'+port;
  const users={1:{id:1,role:'admin'},2:{id:2,role:'technician'},3:{id:3,role:'client'}};
  const totems={1:{id:1,name:'Asignado',technician_id:2,zerotier_ip:'127.0.0.1',ssh_port:1},2:{id:2,name:'Otro',technician_id:4,zerotier_ip:'127.0.0.1',ssh_port:1}};
  const pool={query:async(sql,[id])=>({rows:[(sql.includes('FROM users')?users:totems)[id]].filter(Boolean)})};
  function user(req){return users[Number(req.headers['x-test-user'])];}
  const requireOperator=(req,res,next)=>{
    const u=user(req);
    if(!['admin','technician'].includes(u?.role))return res.sendStatus(403);
    req.session={user:u};next();
  };
  let sshCalls=0;
  install({app,server,sessionParser(req,res,next){
    // Session intentionally has stale technician role to simulate permission revocation.
    req.session={user:{id:2,role:'technician'}};next();
  },pool,requireOperator,port,sshOptions:async()=>{sshCalls++;throw Error('must not connect');}});
  const get=(id,u)=>fetch(origin+'/api/admin/totems/'+id+'/remote-info',{headers:{'x-test-user':String(u)}});
  let r=await get(1,2);assert.equal(r.status,200);assert.equal((await r.json()).name,'Asignado');
  assert.equal((await get(2,2)).status,404);
  assert.equal((await get(1,3)).status,403);
  assert.equal((await get(2,1)).status,200);
  users[2].role='client';
  const rejectUpgrade=id=>new Promise((resolve,reject)=>{
    const ws=new WebSocket('ws://127.0.0.1:'+port+'/ws/admin/remote/'+id,{headers:{Origin:origin}});
    ws.once('open',()=>{ws.close();reject(Error('Acceso indebido'));});
    ws.once('error',reject);
    ws.once('unexpected-response',(_req,response)=>{response.resume();resolve(response.statusCode);});
  });
  assert.equal(await rejectUpgrade(1),404);
  users[2].role='technician';
  assert.equal(await rejectUpgrade(2),404);
  assert.equal(sshCalls,0);
});
