const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,'../public',n),'utf8');
test('device header expands named action cards; selection and details remain independent',async()=>{
 const registry=new Map();
 class Node{
  constructor(tag='div',id=''){this.tag=tag;this.id=id;this.children=[];this.dataset={};this.attrs={};this.hidden=false;this.value='';this.className='';this.style={};this.classList={toggle(){},add(){},remove(){}};}
  append(...nodes){this.children.push(...nodes)}
  replaceChildren(...nodes){this.children=nodes}
  setAttribute(k,v){this.attrs[k]=v}
  addEventListener(){}
  focus(){document.activeElement=this}
  showModal(){this.open=true}
  close(){this.open=false}
  get firstChild(){return this.children[0]}
  get lastChild(){return this.children.at(-1)}
  querySelectorAll(selector){
   let predicate=n=>selector==='[data-action-key]'?n.dataset.actionKey!==undefined:selector==='[data-view]'?n.dataset.view!==undefined:selector.startsWith('[data-toggle-id=')?selector.includes('"'+n.dataset.toggleId+'"'):selector.startsWith('.')?n.className.split(' ').includes(selector.slice(1)):false;
   return this.children.flatMap(n=>[...(predicate(n)?[n]:[]),...n.querySelectorAll(selector)]);
  }
  querySelector(s){return this.querySelectorAll(s)[0]||null}
 }
 const document={createElement:t=>new Node(t),addEventListener(){},getElementById(id){if(!registry.has(id))registry.set(id,new Node('div',id));return registry.get(id);},activeElement:null};
 const $=id=>document.getElementById(id);
 $('group-filter').value='network';
 const overview={devices:[{id:1,name:'Equipo prueba',ip:'10.0.0.1',network:'Oficina',ssh:{status:'online'},metrics:{}}],summary:{total:1,online:1},alerts:[]};
 const requests=[];
 const results={results:[{id:1,ok:false,error:'Windows devolvió código 1',detail:'motivo de prueba'}]};
 let polling,navigated;
 const ctx={document,window:{},location:{search:'',assign:url=>{navigated=url}},URLSearchParams,CSS:{escape:String},setInterval:fn=>{polling=fn},fetch:async(url,opts)=>{requests.push([url,opts]);return {ok:true,json:async()=>url==='/api/me'?{role:'technician',username:'test'}:url==='/api/ops/overview'?overview:url==='/api/ops/actions'?[{key:'ver_estado',label:'Estado del equipo'},{key:'apagar_totem',label:'Apagar',admin_only:true}]:url==='/api/ops/bulk'?results:url==='/api/ops/totems/1/peripherals'?{ok:true,checkedAt:'2026-12-28T15:00:00Z',items:[{kind:'camera',name:'USB Camera',status:'OK'}]}:[]}}};
 vm.runInNewContext(read('action-tiles.js'),ctx);vm.runInNewContext(read('ops.js'),ctx);
 await new Promise(resolve=>setImmediate(resolve));
 const header=()=>$('devices').querySelector('[data-toggle-id="1"]'),tiles=()=>$('devices').querySelectorAll('[data-action-key]');
 assert.equal(header().attrs['aria-expanded'],'false');assert.equal(tiles().length,0);
 header().onclick();assert.equal(header().attrs['aria-expanded'],'true');assert.deepEqual(tiles().map(n=>n.dataset.actionKey),['remoto','ver_estado']);
 const row=$('devices').querySelector('.device-row');row.children[0].checked=true;row.children[0].onchange();
 assert.equal(header().attrs['aria-expanded'],'true');assert.match($('selected-count').textContent,/1 seleccionados/);
 row.children[4].onclick();assert.equal($('detail').hidden,false);assert.equal($('overview-view').hidden,true);assert.equal($('detail-title').textContent,'Equipo prueba');
 const panel=$('detail-info').querySelector('.peripheral-box');
 assert.ok(panel);assert.equal(panel.querySelectorAll('.peripheral-card').length,4);
 assert.equal(panel.querySelector('.peripheral-card').children[1].textContent,'Sin consultar');
 assert.ok(!requests.some(([url])=>url.endsWith('/peripherals')));
 panel.querySelector('.peripheral-header').children[1].onclick();assert.equal($('confirm-dialog').open,true);$('accept-confirm').onclick();
 await new Promise(resolve=>setImmediate(resolve));
 const cards=$('detail-info').querySelectorAll('.peripheral-card');
 assert.equal(cards[0].children[1].textContent,'Detectado por Windows');assert.equal(cards[0].children[2].children[0].textContent,'USB Camera');
 assert.equal(cards[1].children[1].textContent,'No detectado por Windows');
 $('detail-tab-actions').onclick();assert.equal($('detail-pane-actions').hidden,false);assert.equal($('detail-pane-state').hidden,true);
 $('detail-tab-history').onclick();assert.equal($('detail-pane-history').hidden,false);
 $('close-detail').onclick();assert.equal($('detail').hidden,true);assert.equal($('overview-view').hidden,false);
 const action=tiles().find(n=>n.dataset.actionKey==='ver_estado');action.onclick();assert.equal($('confirm-dialog').open,true);$('accept-confirm').onclick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.match($('devices').querySelector('.inline-result').textContent,/motivo de prueba/);
 assert.match(tiles().find(n=>n.dataset.actionKey==='ver_estado').children[2].className,/fail/);
 await polling();assert.equal(header().attrs['aria-expanded'],'true');assert.match($('devices').querySelector('.inline-result').textContent,/motivo de prueba/);
 tiles().find(n=>n.dataset.actionKey==='remoto').onclick();assert.equal(navigated,'/remote.html?id=1');assert.equal($('detail').hidden,true);
 header().onclick();assert.equal(tiles().length,0);
});
