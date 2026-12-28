'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const net=require('node:net');
const {Server}=require('ssh2');
const WebSocket=require('ws');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(){
 const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;
}
function wsConnect(url,headers){
 return new Promise((resolve,reject)=>{
  const ws=new WebSocket(url,{headers});
  ws.once('open',()=>resolve(ws));
  ws.once('error',reject);
  ws.once('unexpected-response',(_req,res)=>{res.resume();reject(new Error(String(res.statusCode)))});
 });
}
function nextMessage(ws){return new Promise((resolve,reject)=>{let timer=setTimeout(()=>reject(Error('RFB sin respuesta')),4000);ws.once('message',m=>{clearTimeout(timer);resolve(m)});ws.once('error',e=>{clearTimeout(timer);reject(e)});});}
test('Piloto aislado: login, admin, origin y túnel SSH a RFB de prueba', {timeout:30000}, async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'gvam-pilot-test-'));
 fs.mkdirSync(path.join(home,'.ssh'));
 const key=path.join(home,'.ssh','fake_host');
 execFileSync('ssh-keygen',['-q','-t','ed25519','-N','','-f',key]);
 const fakePassword='fixture-only';
 let forwards=0, input='';
 const ssh=new Server({hostKeys:[fs.readFileSync(key)]},client=>{
   client.on('authentication',ctx=>ctx.method==='password' && ctx.username==='fixture' && ctx.password===fakePassword ? ctx.accept() : ctx.reject(['password']));
   client.on('error',()=>{});
   client.on('session',(accept)=>{const session=accept();session.on('exec',(accept,reject,info)=>{
     if(info.command!=='echo %COMPUTERNAME% && date /t && time /t')return reject();
     const stream=accept();stream.write('Fixture machine status');stream.exit(0);stream.end();
   });});
   client.on('tcpip',(accept,reject,info)=>{
     if(info.destIP!=='127.0.0.1'||info.destPort!==5900)return reject();
     forwards++;
     const ch=accept();ch.on('error',()=>{});
     ch.on('data',d=>{input+=d.toString();ch.write(Buffer.from('fixture-echo'));});
     setTimeout(()=>ch.write(Buffer.from('RFB 003.008\n')),80);
   });
 });
 await new Promise(r=>ssh.listen(0,'127.0.0.1',r));
 const port=ssh.address().port, httpPort=await freePort();
 const pub=fs.readFileSync(key+'.pub','utf8').trim().split(/\s+/).slice(0,2).join(' ');
 fs.writeFileSync(path.join(home,'.ssh','known_hosts'),'[127.0.0.1]:'+port+' '+pub+'\n');
 const proc=spawn(process.execPath,['pilot.js'],{cwd:path.join(__dirname,'..'),env:{...process.env,HOME:home,USERPROFILE:home,PILOT_PORT:String(httpPort),PILOT_CONFIG_DIR:home,PILOT_MONITOR_DISABLED:"1",PILOT_ADMIN_PASSWORD:'fixture-portal-password'},stdio:['ignore','pipe','pipe']});
 let output='';
 proc.stdout.on('data',d=>output+=d.toString());proc.stderr.on('data',d=>output+=d.toString());
 t.after(()=>{proc.kill();ssh.close();fs.rmSync(home,{recursive:true,force:true});});
 for(let i=0;i<80&&!output.includes('escuchando');i++)await delay(100);
 assert.ok(output.includes('escuchando'),'El piloto debe iniciar');
 const base='http://127.0.0.1:'+httpPort;
 const adminPass='fixture-portal-password';
 assert.ok(!output.includes(adminPass));
 assert.notEqual(fs.readFileSync(path.join(home,'.pilot-admin-hash'),'utf8').trim(),adminPass);
 const api=async(method,url,body,cookie)=>fetch(base+url,{method,headers:{'Content-Type':'application/json',...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 let r=await api('POST','/api/login',{username:'admin',password:adminPass});
 assert.equal(r.status,200);const admin=r.headers.get('set-cookie').split(';')[0];
 assert.equal((await api('GET','/api/admin/remote-pilot',null,admin)).status,200);
 assert.equal((await api('GET','/vendor/novnc/core/rfb.js',null,admin)).status,200);
 assert.equal((await api('GET','/vendor/novnc/core/rfb.js',null,null)).status,401);
 r=await api('POST','/api/admin/networks',{zt_network_id:'0000000000000000',name:'Fixture'},admin);assert.equal(r.status,200,await r.text());
 r=await api('POST','/api/admin/totems',{name:'Fixture',zerotier_ip:'127.0.0.1',ssh_user:'fixture',ssh_password:fakePassword,ssh_port:port,zt_network_id:'0000000000000000'},admin);
 assert.equal(r.status,200);const id=(await r.json()).id;
 r=await api('GET','/api/admin/totems/'+id+'/remote-info',null,admin);assert.equal(r.status,200);let info=await r.json();assert.equal(info.knownHost,true);assert.ok(!JSON.stringify(info).includes(fakePassword));
 const url='ws://127.0.0.1:'+httpPort+'/ws/admin/remote/'+id;
 await assert.rejects(wsConnect(url,{Origin:base}),/403/);
 await assert.rejects(wsConnect(url,{Origin:'https://example.invalid',Cookie:admin}),/403/);
 r=await api('POST','/api/admin/clients',{name:'Fixture Center'},admin);assert.equal(r.status,200);const clientId=(await r.json()).id;
 r=await api('POST','/api/admin/users',{username:'fixture-client',password:'fixture-client-password',display_name:'Fixture Client',role:'client',client_id:clientId},admin);assert.equal(r.status,200);
 r=await api('POST','/api/admin/users',{username:'fixture-second',password:'fixture-second-password',display_name:'Second User',role:'client',client_id:clientId},admin);assert.equal(r.status,200);const secondId=(await r.json()).id;
 r=await api('POST','/api/login',{username:'fixture-second',password:'fixture-second-password'});assert.equal(r.status,200);const second=r.headers.get('set-cookie').split(';')[0];
 r=await api('POST','/api/admin/clients',{name:'Different Center'},admin);assert.equal(r.status,200);const otherId=(await r.json()).id;
 r=await api('POST','/api/admin/users',{username:'fixture-other',password:'fixture-other-password',display_name:'Other User',role:'client',client_id:otherId},admin);assert.equal(r.status,200);
 r=await api('POST','/api/login',{username:'fixture-other',password:'fixture-other-password'});assert.equal(r.status,200);const other=r.headers.get('set-cookie').split(';')[0];
 r=await api('POST','/api/login',{username:'fixture-client',password:'fixture-client-password'});assert.equal(r.status,200);const user=r.headers.get('set-cookie').split(';')[0];
 await assert.rejects(wsConnect(url,{Origin:base,Cookie:user}),/403/);
 const ws=await wsConnect(url,{Origin:base,Cookie:admin});
 const m=await nextMessage(ws);assert.equal(m.toString(),'RFB 003.008\n');
 const response=nextMessage(ws);ws.send(Buffer.from('RFB 003.008\n'));
 assert.equal((await response).toString(),'fixture-echo');
 assert.equal(forwards,1);assert.equal(input,'RFB 003.008\n');
 await new Promise(resolve=>{ws.once('close',resolve);ws.close()});
 await delay(100);
 // Second session after disconnection succeeds without exposing credentials.
 const ws2=await wsConnect(url,{Origin:base,Cookie:admin}); assert.equal((await nextMessage(ws2)).toString(),'RFB 003.008\n');
 await new Promise(resolve=>{ws2.once('close',resolve);ws2.close()});assert.equal(forwards,2);
 // Client assignment and independent technician assignment remain distinct.
 r=await api('POST','/api/admin/users',{username:'fixture-tech',password:'fixture-tech-password',display_name:'Fixture Technician',role:'technician'},admin);assert.equal(r.status,200);const techId=(await r.json()).id;
 r=await api('PUT','/api/admin/totems/'+id,{name:'Fixture',zerotier_ip:'127.0.0.1',ssh_user:'fixture',ssh_port:port,zt_network_id:'0000000000000000',owner_client_id:clientId,technician_id:techId},admin);assert.equal(r.status,200);
 r=await api('GET','/api/totems',null,user);const own=await r.json();assert.equal(own.length,1);assert.equal(own[0].id,id);assert.ok(!JSON.stringify(own).includes(fakePassword));
 r=await api('GET','/api/client/overview',null,user);assert.equal(r.status,200);const clientOverview=await r.json();assert.equal(clientOverview.devices.length,1);assert.equal(clientOverview.devices[0].id,id);assert.deepEqual(Object.keys(clientOverview.devices[0]).sort(),['application','checkedAt','connected','id','lastSeen','location','metrics','name','state']);assert.doesNotMatch(JSON.stringify(clientOverview),/127\.0\.0\.1|ssh_password|ssh_user|fixture-only/);
 assert.equal((await (await api('GET','/api/client/overview',null,other)).json()).devices.length,0);
 assert.equal((await api('GET','/api/client/overview',null,admin)).status,403);
 assert.equal((await api('GET','/api/client/history?totemId='+id,null,other)).status,404);
 assert.equal((await api('GET','/api/client/history',null,admin)).status,403);
 assert.deepEqual(await (await api('GET','/api/client/history?totemId='+id,null,user)).json(),[]);
 r=await api('POST','/api/totems/'+id+'/accion',{accion:'ver_estado',confirmed:true},user);assert.equal(r.status,200);assert.equal((await r.json()).ok,true);
 const ownHistory=await (await api('GET','/api/client/history?totemId='+id,null,user)).json();assert.equal(ownHistory.length,1);assert.equal(ownHistory[0].action,'ver_estado');assert.equal(ownHistory[0].ok,true);assert.doesNotMatch(JSON.stringify(ownHistory),/fixture-client|fixture-only/);
 assert.equal((await (await api('GET','/api/client/history',null,second)).json()).length,1);assert.deepEqual(await (await api('GET','/api/client/history',null,other)).json(),[]);
 assert.equal((await api('GET','/api/ops/overview',null,user)).status,403);
 assert.equal((await api('GET','/api/admin/clients',null,user)).status,403);
 assert.equal((await api('GET','/api/admin/users',null,user)).status,403);
 const me=await (await api('GET','/api/me',null,user)).json();assert.equal(me.client_name,'Fixture Center');
 assert.deepEqual(Object.keys(own[0]).sort(),['id','location','name']);
 assert.ok(!(await (await api('GET','/api/acciones',null,user)).json()).some(a=>a.key==='ver_ip'));
 assert.equal((await api('POST','/api/totems/'+id+'/accion',{accion:'ver_ip',confirmed:true},user)).status,403);
 const clientHtml=await (await api('GET','/client.html',null,user)).text();assert.match(clientHtml,/client-summary/);assert.doesNotMatch(clientHtml,/ops-nav|admin-panels|Instalar VNC/);
 const clientList=await (await api('GET','/api/admin/clients',null,admin)).json();assert.equal(clientList.find(c=>c.id===clientId).user_count,2);
 assert.ok((await (await api('GET','/api/admin/users',null,admin)).json()).some(u=>u.client_id===clientId));
 assert.equal((await (await api('GET','/api/totems',null,second)).json()).length,1);
 assert.equal((await (await api('GET','/api/totems',null,other)).json()).length,0);
 assert.equal((await api('GET','/api/totems/'+id+'/status',null,other)).status,404);
 assert.equal((await api('DELETE','/api/admin/clients/'+clientId,null,admin)).status,409);
 assert.equal((await api('DELETE','/api/admin/users/'+secondId,null,admin)).status,200);
 assert.equal((await (await api('GET','/api/totems',null,user)).json()).length,1);
 r=await api('POST','/api/login',{username:'fixture-tech',password:'fixture-tech-password'});assert.equal(r.status,200);const tech=r.headers.get('set-cookie').split(';')[0];
 r=await api('GET','/api/ops/overview',null,tech);assert.equal(r.status,200);assert.equal((await r.json()).devices.length,1);
 assert.equal((await api('GET','/api/admin/clients',null,tech)).status,403);
 r=await api('GET','/ops.html',null,admin);assert.equal(r.status,200);const opsHtml=await r.text();assert.match(opsHtml,/id="ops-nav"/);assert.doesNotMatch(opsHtml,/Panel clásico|CONEXIÓN SEGURA/);
 r=await api('POST','/api/ops/totems/'+id+'/maintenance',{enabled:true},tech);assert.equal(r.status,200);
 r=await api('GET','/api/ops/history',null,admin);assert.equal(r.status,200);assert.ok((await r.json()).some(x=>x.action==='mantenimiento'));
 // Shut down cleanly, then inspect the independent database on disk.
 const exited=new Promise(resolve=>proc.once('exit',resolve));proc.kill('SIGTERM');await exited;
 const {PGlite}=require('@electric-sql/pglite');
 const disk=new PGlite(path.join(home,'.pilot-db'));
 try{
   const stored=(await disk.query('SELECT ssh_password,owner_client_id,technician_id,maintenance FROM totems WHERE id=$1',[id])).rows[0];
   assert.ok(stored.ssh_password.startsWith('gvam:v1:'));assert.ok(!stored.ssh_password.includes(fakePassword));
   assert.equal(stored.owner_client_id,clientId);assert.equal(stored.technician_id,techId);assert.equal(stored.maintenance,true);
   const audit=(await disk.query('SELECT count(*)::int AS n FROM ops_audit')).rows[0];assert.ok(audit.n>=4);
 }finally{await disk.close();}

});
