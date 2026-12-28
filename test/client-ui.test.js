'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'../public',f),'utf8');
test('client can expand action squares and open own details and history without operator controls',async()=>{
 const nodes=new Map();
 class Node{
  constructor(){this.children=[];this.dataset={};this.hidden=false;this.value='';this.className='';this.classList={toggle(){}};}
  append(...n){this.children.push(...n)}replaceChildren(...n){this.children=n}setAttribute(){}addEventListener(){} get lastChild(){return this.children.at(-1)}
  showModal(){this.open=true}close(){this.open=false}
  query(cls){for(const c of this.children){if(c.className.split(' ').includes(cls))return c;const v=c.query(cls);if(v)return v;}return null;}
 }
 const document={body:new Node(),createElement:()=>new Node(),getElementById(id){if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id);}};
 const $=id=>document.getElementById(id),requests=[];
 const actions=[{key:'ver_estado',label:'Estado del equipo'},{key:'reiniciar_totem',label:'Reiniciar tótem',destructive:true}];
 const overview={devices:[{id:1,name:'Tótem propio',state:'online',application:'online',metrics:{cpuPct:12}}]};
 const ctx={document,window:{},setInterval(){},setTimeout(){},fetch:async(url)=>{requests.push(url);return {ok:true,json:async()=>url==='/api/me'?{role:'client',display_name:'Centro',client_name:'Centro'}:url==='/api/acciones'?actions:url==='/api/client/overview'?overview:[]}}};
 vm.runInNewContext(read('action-tiles.js'),ctx);vm.runInNewContext(read('client.js'),ctx);await new Promise(r=>setImmediate(r));
 const list=$('client-list'),row=list.query('device-row');assert.equal(list.query('action-grid'),null);row.children[0].onclick();assert.equal(list.query('action-grid').children.length,2);
 list.query('device-row').children[3].onclick();assert.equal($('client-detail').hidden,false);assert.equal($('client-device-view').hidden,true);assert.equal($('client-detail-title').textContent,'Tótem propio');
 $('client-tab-actions').onclick();assert.equal($('client-pane-actions').hidden,false);assert.equal($('client-detail-actions').query('action-grid').children.length,2);
 $('client-tab-history').onclick();await new Promise(r=>setImmediate(r));assert.ok(requests.includes('/api/client/history?totemId=1'));
 $('client-detail-back').onclick();assert.equal($('client-device-view').hidden,false);
 $('client-nav-history').onclick();await new Promise(r=>setImmediate(r));assert.ok(requests.includes('/api/client/history'));
 assert.ok(!requests.some(r=>r.startsWith('/api/admin')||r.startsWith('/api/ops')));
 assert.doesNotMatch(read('client.html'),/Instalar VNC|Configuración SSH|ops-nav|admin-panels/);
});
