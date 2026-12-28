'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createMonitor,parseMetrics,allowed}=require('../ops-monitor');
const fields={sshd:'online',vnc:'online',chrome:'online',zerotier:'online',cpuPct:24,ramPct:55,diskFreePct:20,diskFreeGB:80,temperatureC:null,uptimeSeconds:900,lastBoot:'2026-12-28T10:00:00Z'};
const t1={id:1,name:'Equipo de prueba',zerotier_ip:'10.0.0.1',ssh_port:22,technician_id:4,owner_client_id:7,ssh_password:'private'};
const t2={id:2,name:'Otro equipo',zerotier_ip:'10.0.0.2',ssh_port:22,technician_id:5,owner_client_id:8};
const admin={id:1,role:'admin'},tech={id:4,role:'technician'};
function fixture({list=[t1,t2],tcp,read,sshOptions}={}) {
  let ms=Date.parse('2026-12-28T11:00:00Z');
  const pool={query:async()=>({rows:list})};
  const monitor=createMonitor({pool,tcp:tcp|| (async()=>({status:'online',latencyMs:5})),read:read|| (async()=>parseMetrics(fields)),sshOptions:sshOptions|| (async t=>({host:t.zerotier_ip,port:22,hostVerifier:()=>true})),now:()=>ms});
  return {monitor,advance(v){ms+=v;}};
}
test('Windows metrics preserve null and reject malformed values',()=>{
  let h=parseMetrics({...fields,cpuPct:101,temperatureC:0,diskFreePct:'20'});
  assert.equal(h.metrics.cpuPct,null);assert.equal(h.metrics.temperatureC,0);assert.equal(h.metrics.diskFreePct,null);
  assert.match(h.metrics.temperatureSource,/ACPI/);
  assert.throws(()=>parseMetrics('{}'));
});
test('operator scope and credential redaction', async()=>{
  const {monitor}=fixture();
  try{
    await monitor.refresh();
    const r=await monitor.overview(tech);
    assert.deepEqual(r.devices.map(d=>d.id),[1]);
    assert.equal(r.summary.online,1);
    assert.ok(!JSON.stringify(r).includes('private'));
    assert.equal(allowed({id:7,role:'client'},t1),false);
    assert.equal((await monitor.overview(admin)).summary.total,2);
  }finally{monitor.stop();}
});
test('unverified host is unknown, backoff prevents repeated auth attempts',async()=>{
  let attempts=0,reads=0;
  const {monitor,advance}=fixture({list:[t1],sshOptions:async t=>{attempts++;return {host:t.zerotier_ip}},read:async()=>{reads++;return parseMetrics(fields);}});
  try{
    await monitor.refresh();
    const d=monitor.getSnapshot(t1);
    assert.equal(d.ssh.status,'unknown');assert.equal(d.ssh.tcp,'online');assert.equal(d.vnc,'unknown');assert.equal(d.lastSeen,null);
    advance(60000);await monitor.refresh();assert.equal(attempts,1);assert.equal(reads,0);
    advance(300000);await monitor.refresh();assert.equal(attempts,2);
  }finally{monitor.stop();}
});
test('transition alerts, maintenance silence and reboot across outage',async()=>{
  let status='online', boot=fields.lastBoot;
  const {monitor,advance}=fixture({list:[t1],tcp:async()=>({status,latencyMs:status==='online'?5:null}),read:async()=>parseMetrics({...fields,lastBoot:boot})});
  try{
    await monitor.refresh();
    assert.equal(monitor.getSnapshot(t1).ssh.status,'online');
    status='offline';advance(60000);await monitor.refresh();
    let d=monitor.getSnapshot(t1);assert.equal(d.ssh.status,'offline');assert.equal(d.vnc,'unknown');assert.ok(d.lastSeen);assert.ok(d.alerts.some(a=>a.type==='offline'));
    status='online';boot='2026-12-28T11:02:00Z';advance(60000);await monitor.refresh();
    assert.ok(monitor.getSnapshot(t1).alerts.some(a=>a.type==='reboot'));
    monitor.setMaintenance(t1.id,true);
    status='offline';advance(60000);await monitor.refresh();
    const r=await monitor.overview(admin);assert.equal(r.summary.maintenance,1);assert.deepEqual(r.alerts,[]);
  }finally{monitor.stop();}
});
test('cache throttles duplicate reads and disabled monitor never probes',async()=>{
  let reads=0;
  const {monitor}=fixture({list:[t1],read:async()=>{reads++;return parseMetrics(fields);}});
  try{await Promise.all([monitor.refresh(),monitor.refresh()]);await monitor.refresh();assert.equal(reads,1);}
  finally{monitor.stop();}
  const m=createMonitor({pool:{query:async()=>({rows:[t1]})},enabled:false,sshOptions:async()=>{throw Error('must not call');},tcp:async()=>{throw Error('must not call');}});
  assert.equal(await m.refresh(),false);assert.equal((await m.overview(admin)).summary.unknown,1);m.stop();
});
test('reachable SSH with failed Windows command exposes safe diagnostics during backoff',async()=>{
 const {monitor,advance}=fixture({list:[t1],read:async()=>{throw Error('Windows ejecutó el comando, pero devolvió el código de salida 1.')}});
 try{
  await monitor.refresh();let d=monitor.getSnapshot(t1);
  assert.equal(d.ssh.tcp,'online');assert.equal(d.ssh.status,'unknown');assert.match(d.ssh.error,/código de salida 1/);
  advance(60000);await monitor.refresh();d=monitor.getSnapshot(t1);assert.match(d.ssh.error,/código de salida 1/);
 }finally{monitor.stop();}
});
test('restricted Windows account reports online with partial metrics, never invented values',async()=>{
 const partial={...fields,metricsLimited:true,cpuPct:null,ramPct:null,uptimeSeconds:null,lastBoot:null};
 const {monitor}=fixture({list:[t1],read:async()=>parseMetrics(partial)});
 try{
  await monitor.refresh();const d=monitor.getSnapshot(t1);
  assert.equal(d.ssh.status,'online');assert.equal(d.metricsLimited,true);assert.equal(d.metrics.cpuPct,null);assert.equal(d.metrics.ramPct,null);assert.equal(d.metrics.diskFreeGB,80);
 }finally{monitor.stop();}
});
test('authenticated SSH remains online when Windows telemetry fails; auth failure is distinct',async()=>{
 const {EventEmitter}=require('node:events'),{readWindows}=require('../ops-monitor');
 function fake({auth=true,code=1,output='' }={}){
  const c=new EventEmitter();
  c.connect=()=>queueMicrotask(()=>auth?c.emit('ready'):c.emit('error',Object.assign(Error('authentication rejected'),{level:'client-authentication'})));
  c.end=()=>{};c.exec=(cmd,cb)=>{
   const s=new EventEmitter();s.stderr=new EventEmitter();s.destroy=()=>{};
   // The simulated server waits for stdin to close, as Windows OpenSSH can.
   s.end=()=>queueMicrotask(()=>{s.emit('data',Buffer.from(output));s.emit('close',code)});
   cb(null,s);
  };return c;
 }
 const opts={hostVerifier:()=>true};
 const partial=await readWindows(opts,()=>fake());
 assert.equal(partial.metricsLimited,true);assert.match(partial.telemetryError,/código de salida 1/);assert.equal(partial.metrics.cpuPct,null);
 await assert.rejects(readWindows(opts,()=>fake({auth:false})),/rechazó la autenticación/);
 const successful=await readWindows(opts,()=>fake({code:0,output:JSON.stringify(fields)}));assert.equal(successful.metrics.cpuPct,24);
 const {monitor}=fixture({list:[t1],read:async()=>partial});
 try{await monitor.refresh();const d=monitor.getSnapshot(t1);assert.equal(d.ssh.status,'online');assert.equal(d.vnc,'unknown');assert.match(d.telemetryError,/código de salida/)}
 finally{monitor.stop();}
});
test('successful SSH operation updates status immediately and clears stale authentication backoff',async()=>{
 let errors=0;
 const {monitor,advance}=fixture({list:[t1],read:async()=>{errors++;throw Error('authentication rejected')}});
 try{
  await monitor.refresh();assert.equal(monitor.getSnapshot(t1).ssh.status,'unknown');
  advance(1000);monitor.noteSSH(t1);assert.equal(monitor.getSnapshot(t1).ssh.status,'online');assert.equal(monitor.getSnapshot(t1).metrics.cpuPct,null);assert.equal(monitor.getSnapshot(t1).ssh.error,undefined);
  advance(60000);await monitor.refresh();assert.equal(errors,2);assert.equal(monitor.getSnapshot(t1).ssh.status,'unknown');
 }finally{monitor.stop();}
});
