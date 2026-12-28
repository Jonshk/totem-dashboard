const test=require('node:test');
const assert=require('node:assert/strict');
const {deviceState,state,matches,grouped,measure,uptime,date}=require('../public/ops.js');
test('unknown telemetry never implies healthy',()=>{assert.equal(state(undefined),'unknown');assert.equal(state('running'),'online');assert.equal(state({status:'offline'}),'offline');assert.equal(deviceState({maintenance:true,ssh:{status:'running'}}),'maintenance');});
test('filters and grouping cover inventory metadata',()=>{const devices=[{id:1,name:'Tótem 1',location:'Ponferrada',network:'GVAM',ssh:{status:'online'}},{id:2,name:'Tótem 2',location:'León'}];assert.equal(matches(devices[0],'PONFERRADA','online'),true);assert.equal(matches(devices[1],'','offline'),false);assert.equal(grouped(devices,'network').length,2);});
test('missing metrics not rendered as zero',()=>{assert.equal(measure(null,'%'),'—');assert.equal(measure(undefined,'%'),'—');assert.equal(measure(0,'%'),'0%');assert.equal(uptime(null),'—');assert.equal(uptime(3660),'0d 1h 1m');assert.equal(date(null),'—');});

test('unified operations panel uses native admin sections without classic links',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const read=name=>fs.readFileSync(path.join(__dirname,'../public',name),'utf8');
  const ops=read('ops.html'),management=read('ops-management.js');
  assert.doesNotMatch(ops,/Panel clásico|CONEXIÓN SEGURA|PILOTO LOCAL|Tu parque de tótems|Estado, diagnóstico|id="admin-link"/);
  assert.match(ops,/<div id="page-subtitle" class="eyebrow">CENTRO DE CONTROL<\/div>/);
  assert.match(ops,/<h1 id="page-title">GTotems<\/h1><div id="page-subtitle" class="eyebrow">CENTRO DE CONTROL<\/div>/);
  assert.match(read("index.html"),/<h1>GTotems<\/h1>/);
  assert.doesNotMatch(read("remote.html"),/PILOTO LOCAL/);
  assert.match(ops,/id="ops-nav"[^>]*hidden/);
  assert.match(ops,/id="admin-panels"[^>]*hidden/);
  const tabs=[...ops.matchAll(/data-view="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(tabs,['overview','clientes','totems','usuarios','redes','ajustes']);
  assert.match(management,/clientes:'\/api\/admin\/clients'/);
  assert.match(management,/usuarios:'\/api\/admin\/users'/);
  assert.match(ops,/id="mg-dialog"/);
  const allIds=[...ops.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(allIds).size,allIds.length);
  const script=read('ops.js');
  assert.match(script,/async function setupAdmin\(\)\{\s*if\(me\.role!=='admin'\)return;/);
  assert.match(script,/window\.GTotemsManagement\.init\(\)/);
  assert.match(script,/\$\('overview-view'\)\.hidden=view!=='overview'/);
});

test('client portal has corporate branding and no admin controls',()=>{const fs=require('node:fs');const read=n=>fs.readFileSync(require('node:path').join(__dirname,'../public',n),'utf8');const c=read('client.html');assert.match(c,/data-brand-logo/);assert.doesNotMatch(c,/ops-nav|admin-panels/);assert.match(read('index.html'),/client.html/);assert.match(read('ops.html'),/data-brand-logo/);});

test('dark logo is not enclosed in a white box',()=>{const fs=require('node:fs');const read=n=>fs.readFileSync(require('node:path').join(__dirname,'../public',n),'utf8');const css=read('ops.css');assert.doesNotMatch(css,/\.gvam-logo\{[^}]*background:#fff/);assert.match(read('index.html'),/class="login-brand"/);assert.match(read('gvam-logo-dark.svg'),/color-interpolation-filters="sRGB"/);});

test('inventory differentiates not queried, permission failures and actual empty query',()=>{
 const {inventoryGroups}=require('../public/ops.js');
 assert.equal(inventoryGroups(undefined)[0].status,'Sin consultar');
 assert.equal(inventoryGroups({error:'Acceso denegado'})[0].status,'No disponible');
 assert.equal(inventoryGroups({items:[]})[0].status,'No detectado por Windows');
 assert.equal(inventoryGroups({items:[{kind:'camera',name:'Cam'}]})[0].status,'Detectado por Windows');
});
