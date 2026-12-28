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
 monitor:options.monitor,sshOptions:async ()=>options.noPin?{}:{hostVerifier:()=>true},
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
test('basic Windows status tolerates WMI denial and disk uses read-only DriveInfo',()=>{
 const status=Buffer.from(ACTIONS.ver_estado.cmd.split(' ').pop(),'base64').toString('utf16le');
 assert.match(status,/try \{ \$os=Get-CimInstance .* -ErrorAction Stop \} catch \{\}/);
 assert.match(status,/\$env:COMPUTERNAME/);assert.match(status,/No disponible \(permisos WMI\)/);assert.match(status,/Basica: WMI no disponible/);
 const disk=Buffer.from(ACTIONS.ver_disco.cmd.split(' ').pop(),'base64').toString('utf16le');assert.match(disk,/DriveInfo\]::GetDrives/);assert.doesNotMatch(disk,/Get-CimInstance/);
});
test('PowerShell CLIXML exposes readable access-denied error without XML or secrets',async()=>{
 const raw='#< CLIXML\r\n<Objs><Obj S="progress"><MS><S N="x">Preparing modules</S></MS></Obj><S S="Error">Get-CimInstance : Access denied _x000D__x000A_</S><S S="Error">At line:1 &lt;detail&gt; SSHsecret</S></Objs>';
 const f=fixture('admin',{result:{code:1,stdout:'',stderr:raw}});
 const r=await f.request('POST','/api/ops/bulk',{ids:[1],action:'ver_estado'}),result=r.json.results[0];
 assert.match(result.error,/Acceso denegado/);assert.match(result.detail,/Get-CimInstance : Access denied/);assert.match(result.detail,/<detail>/);
 assert.doesNotMatch(result.detail,/CLIXML|<Objs>|Preparing modules|SSHsecret/);
 const {cleanOutput}=require('../ssh-diagnostics');assert.equal(cleanOutput('#< CLIXML\n<Objs><Obj S="progress"/></Objs>'),'');
});
test('successful authenticated command informs monitor even when WMI reports a command error',async()=>{
 const notes=[],monitor={noteSSH:t=>notes.push(t.id)};
 const f=fixture('admin',{monitor,result:{code:1,stderr:'Access denied'}});
 await f.request('POST','/api/ops/bulk',{ids:[1],action:'ver_estado'});assert.deepEqual(notes,[1]);
 const g=fixture('admin',{monitor,noPin:true});
 await g.request('POST','/api/ops/bulk',{ids:[1],action:'ver_estado'});assert.deepEqual(notes,[1]);
});
test('installer command fits Windows cmdline limit and retains phase-specific failure reporting',async()=>{
 const cmd=installCommand('Test1234','Test5678');
 assert.ok(cmd.length<8000, 'Must leave room for cmd.exe wrapper within 8191 character limit');
 const f=fixture('admin',{result:{code:26,stdout:'GVAM_DOWNLOAD'}});
 const r=await f.request('POST','/api/ops/totems/:id/install-vnc',{vncPassword:'Test1234',adminPassword:'Test5678',confirmed:true},{id:'1'});
 assert.equal(r.status,409);assert.match(r.json.message,/descargar el instalador oficial/);
 const n=fixture('admin',{result:{code:1,stdout:'',stderr:'private'}});
 const bad=await n.request('POST','/api/ops/totems/:id/install-vnc',{vncPassword:'Test1234',adminPassword:'Test5678',confirmed:true},{id:'1'});
 assert.match(bad.json.message,/código 1/);assert.doesNotMatch(JSON.stringify(bad),/private/);
});

test('peripheral inventory is explicit, read-only, scoped and safely classified',async()=>{
 const {peripheralCommand,parsePeripherals}=require('../ops-actions');
 const script=Buffer.from(peripheralCommand.split(' ').pop(),'base64').toString('utf16le');
 assert.match(script,/Get-PnpDevice -PresentOnly -ErrorAction Stop/);
 assert.doesNotMatch(script,/Start-Process|Set-PnpDevice|Enable-PnpDevice|VideoCapture|Get-Camera|CapturePhoto/);
 const sampleRows=[{Class:'Camera',FriendlyName:'USB Camera',Status:'OK'},{Class:'Image',FriendlyName:'Scanner',Status:'OK'},{Class:'AudioEndpoint',FriendlyName:'Micrófono USB',Status:'Error'},{Class:'HIDClass',FriendlyName:'HID-compliant touch screen',Status:'Unknown'}];
 assert.deepEqual(parsePeripherals(JSON.stringify(sampleRows)).map(x=>x.kind),['camera','image','microphone','touch']);
 assert.deepEqual(parsePeripherals('[]'),[]);
 assert.throws(()=>parsePeripherals('malformed'));
 assert.throws(()=>parsePeripherals('[{"Class":"Network","FriendlyName":"private"}]'));
 const path='/api/ops/totems/:id/peripherals',body={confirmed:true};
 const f=fixture('technician',{result:{code:0,stdout:JSON.stringify(sampleRows)}});
 assert.equal((await f.request('POST',path,{}, {id:'1'})).status,400);
 assert.equal((await f.request('POST',path,body,{id:'2'})).status,404);
 assert.equal(f.calls.length,0);
 const old=process.env.PILOT_MONITOR_DISABLED;
 try{
  process.env.PILOT_MONITOR_DISABLED='1';
  assert.equal((await f.request('POST',path,body,{id:'1'})).status,403);
  assert.equal(f.calls.length,0);
  delete process.env.PILOT_MONITOR_DISABLED;
  const r=await f.request('POST',path,body,{id:'1'});
  assert.equal(r.status,200);assert.equal(r.json.items[0].name,'USB Camera');assert.equal(r.json.items[3].kind,'touch');
  assert.equal(f.calls[0],peripheralCommand);assert.equal(f.events[0].action,'inventario_perifericos');
  const g=fixture('admin',{result:{code:1,stderr:'Cannot connect to CIM server. Access denied'}});
  const err=await g.request('POST',path,body,{id:'1'});assert.equal(err.status,409);assert.match(err.json.error,/Acceso denegado/);assert.equal(err.json.items,undefined);
  const c=fixture('client');assert.equal((await c.request('POST',path,body,{id:'1'})).status,403);assert.equal(c.calls.length,0);
 }finally{if(old===undefined)delete process.env.PILOT_MONITOR_DISABLED;else process.env.PILOT_MONITOR_DISABLED=old;}
});
