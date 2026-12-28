const test=require('node:test');
const assert=require('node:assert/strict');
const {deviceState,state,matches,grouped,measure,uptime,date}=require('../public/ops.js');
test('unknown telemetry never implies healthy',()=>{assert.equal(state(undefined),'unknown');assert.equal(state('running'),'online');assert.equal(state({status:'offline'}),'offline');assert.equal(deviceState({maintenance:true,ssh:{status:'running'}}),'maintenance');});
test('filters and grouping cover inventory metadata',()=>{const devices=[{id:1,name:'Tótem 1',location:'Ponferrada',network:'GVAM',ssh:{status:'online'}},{id:2,name:'Tótem 2',location:'León'}];assert.equal(matches(devices[0],'PONFERRADA','online'),true);assert.equal(matches(devices[1],'','offline'),false);assert.equal(grouped(devices,'network').length,2);});
test('missing metrics not rendered as zero',()=>{assert.equal(measure(null,'%'),'—');assert.equal(measure(undefined,'%'),'—');assert.equal(measure(0,'%'),'0%');assert.equal(uptime(null),'—');assert.equal(uptime(3660),'0d 1h 1m');assert.equal(date(null),'—');});

test('unified operations panel uses native admin sections without classic links',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const read=name=>fs.readFileSync(path.join(__dirname,'../public',name),'utf8');
  const ops=read('ops.html'),admin=read('admin.html');
  assert.doesNotMatch(ops,/Panel clásico|CONEXIÓN SEGURA|PILOTO LOCAL|Tu parque de tótems|Estado, diagnóstico|id="admin-link"/);
  assert.match(ops,/<div class="eyebrow">CENTRO DE CONTROL<\/div>/);
  assert.match(ops,/<h1>GTotems<\/h1><div class="eyebrow">CENTRO DE CONTROL<\/div>/);
  assert.match(read("index.html"),/<h1>GTotems<\/h1>/);
  assert.doesNotMatch(read("remote.html"),/PILOTO LOCAL/);
  assert.match(ops,/id="ops-nav"[^>]*hidden/);
  assert.match(ops,/id="admin-panels"[^>]*hidden/);
  const tabs=[...ops.matchAll(/data-view="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(tabs,['overview','totems','clientes','redes','ajustes']);
  for(const name of tabs.slice(1))assert.match(admin,new RegExp('id="tab-'+name+'"'));
  const allIds=[...ops.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(allIds).size,allIds.length);
  const script=read('ops.js');
  assert.match(script,/async function setupAdmin\(\)\{\s*if\(me\.role!=='admin'\)return;/);
  assert.match(script,/window\.initAdminPanel\(\)/);
  assert.match(script,/\$\('overview-view'\)\.hidden=view!=='overview'/);
});
