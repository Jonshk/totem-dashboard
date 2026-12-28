'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {installActions,installCommand,ACTIONS}=require('../ops-actions');
const sample={id:1,name:'Test',technician_id:9,ssh_password:'SSHsecret'};
function fixture(role='admin',options={}){
 const routes={},events=[],calls=[];
 const app={get:(p,m,h)=>routes['GET '+p]=h,post:(p,m,h)=>routes['POST '+p]=h};
 const pool={query:async(q,[id])=>({rows:id===1?[sample]:id===2?[{id:2,name:'Other',technician_id:99}]:[]})};
 installActions({app,pool,requireAdmin:()=>{},requireOperator:()=>{},audit:async info=>events.push(info),
 sshOptions:async ()=>options.noPin?{}:{hostVerifier:()=>true},
 sshFactory:()=>({connect:async()=>{},execCommand:async command=>{calls.push(command);return options.result||{code:0,stdout:'OK'};},dispose:()=>{}})});
 async function request(method,path,body={},params={}){
   let status=200,json;const res={status(n){status=n;return this;},json(v){json=v;}};
   await routes[method+' '+path]({session:{user:{role,id:9,username:'test'}},body,params},res);
   return {status,json};
 }
 return {request,events,calls};
}
test('bulk requires allowlisted commands and strict confirmation',async()=>{
 const f=fixture();
 for(const body of [{ids:[1],action:'__proto__'},{ids:[1,1],action:'ver_estado'},{ids:[1,'1'],action:'ver_estado'},{ids:[1],action:'reiniciar_totem',confirmed:'true'},{ids:[1],action:'echo hi'}]){
  assert.equal((await f.request('POST','/api/ops/bulk',body)).status,400);
 }
 assert.equal(f.calls.length,0);
 const r=await f.request('POST','/api/ops/bulk',{ids:[1],action:'reiniciar_totem',confirmed:true});
 assert.equal(r.json.results[0].ok,true);assert.equal(f.calls[0],ACTIONS.reiniciar_totem.cmd);assert.equal(f.events.length,1);
});
test('technician all-or-none assigned devices; client denied',async()=>{
 const f=fixture('technician');
 assert.equal((await f.request('POST','/api/ops/bulk',{ids:[1,2],action:'ver_estado'})).status,403);
 assert.equal((await f.request('POST','/api/ops/bulk',{ids:[1],action:'apagar_totem',confirmed:true})).status,403);
 assert.equal(f.calls.length,0);
 const r=await f.request('POST','/api/ops/bulk',{ids:[1],action:'ver_estado'});
 assert.equal(r.json.results[0].ok,true);
 const c=fixture('client');assert.equal((await c.request('GET','/api/ops/actions')).status,403);
});
test('host pin required and unsuccessful exit is not success',async()=>{
 const f=fixture('admin',{noPin:true});
 const r=await f.request('POST','/api/ops/bulk',{ids:[1],action:'ver_estado'});
 assert.equal(r.json.results[0].ok,false);assert.equal(f.calls.length,0);
 const g=fixture('admin',{result:{code:1,stdout:'SSHsecret',stderr:'private'}});
 assert.equal((await g.request('POST','/api/ops/bulk',{ids:[1],action:'ver_estado'})).json.results[0].ok,false);
 assert.ok(!JSON.stringify(g.events).includes('SSHsecret'));
});
test('install passwords validated, admin only, fixed safe installer, no return or audit secrets',async()=>{
 const body={vncPassword:'Test1234',adminPassword:'Test5678',confirmed:true};
 const f=fixture('admin',{result:{code:0,stdout:'GVAM_OK'}});
 const path='/api/ops/totems/:id/install-vnc';
 assert.equal((await f.request('POST',path,{...body,vncPassword:'bad;1234'},{id:'1'})).status,400);
 assert.equal((await f.request('POST',path,{...body,adminPassword:body.vncPassword},{id:'1'})).status,400);
 const forbidden=fixture('technician');assert.equal((await forbidden.request('POST',path,body,{id:'1'})).status,403);
 assert.equal(f.calls.length,0);
 const r=await f.request('POST',path,body,{id:'1'});assert.equal(r.status,200);
 const script=Buffer.from(f.calls[0].split(' ').pop(),'base64').toString('utf16le');
 for(const clause of ['Get-Service tvnserver','Get-AuthenticodeSignature','SERVER_ADD_FIREWALL_EXCEPTION=0','SERVER_ALLOW_SAS=0','VALUE_OF_LOOPBACKONLY=1','VALUE_OF_USEVNCAUTHENTICATION=1','VALUE_OF_USECONTROLAUTHENTICATION=1','VALUE_OF_ACCEPTHTTPCONNECTIONS=0','2.8.91','Remove-Item -LiteralPath','Set-Service tvnserver -StartupType Automatic','GVAM_OK']) assert.ok(script.includes(clause),clause);
 for(const secret of [body.vncPassword,body.adminPassword]) {assert.ok(!JSON.stringify(r).includes(secret));assert.ok(!JSON.stringify(f.events).includes(secret));}
 const g=fixture('admin',{result:{code:23,stdout:'GVAM_EXISTS'}});
 assert.equal((await g.request('POST',path,body,{id:'1'})).status,409);
 assert.throws(()=>installCommand('bad','also bad'));
});
test('failed remote commands return exit code and sanitized stderr, not generic error',async()=>{
 const f=fixture('admin',{result:{code:1,stdout:'SSHsecret',stderr:'powershell.exe: command not found'}});
 const r=await f.request('POST','/api/ops/bulk',{ids:[1],action:'ver_estado'});
 assert.equal(r.json.results[0].exitCode,1);
 assert.match(r.json.results[0].error,/código de salida 1/);
 assert.match(r.json.results[0].detail,/command not found/);
 assert.doesNotMatch(JSON.stringify(r),/SSHsecret/);
 assert.doesNotMatch(JSON.stringify(f.events),/command not found/);
 const n=fixture('admin',{result:{code:null,stdout:''}});
 assert.match((await n.request('POST','/api/ops/bulk',{ids:[1],action:'ver_estado'})).json.results[0].error,/sin devolver un código/);
});
test('SSH connection failure categories do not expose raw credentials',()=>{
 const {connectionError,cleanOutput}=require('../ssh-diagnostics');
 assert.match(connectionError(new Error('Huella SSH no verificada en known_hosts')),/known_hosts/);
 assert.match(connectionError(Object.assign(new Error('secret'),{level:'client-authentication'})),/rechazó la autenticación/);
 assert.doesNotMatch(connectionError(new Error('secret')),/secret/);
 assert.equal(cleanOutput('password: secret\nOutput secret',['secret']),'password: [oculto]\nOutput [oculto]');
});
