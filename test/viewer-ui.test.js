'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'../public',f),'utf8');

test('remote workspace is standalone, with a viewport-fit screen and no nested iframe',()=>{
 const html=read('remote.html'),css=read('remote.css'),ops=read('ops.html');
 assert.doesNotMatch(ops,/id="remote-frame"|id="remote-panel"|<iframe/);
 assert.match(html,/id="remote-workspace"/);assert.match(html,/id="status" role="status"/);
 assert.match(css,/grid-template-rows:auto auto minmax\(0,1fr\) auto/);
 assert.match(css,/\.remote-page\{height:100vh;height:100dvh;min-height:0;overflow:hidden/);
 assert.match(css,/\.remote-workspace:fullscreen/);
 assert.match(read('ops.js'),/location\.assign\('\/remote\.html\?id='/);
});

test('fullscreen toggles the workspace without disconnecting the viewer and returns to selected device',async()=>{
 const nodes=new Map(),events={};let fullCount=0,exitCount=0;
 const document={fullscreenElement:null,addEventListener:(key,fn)=>events[key]=fn,getElementById(id){
  if(!nodes.has(id))nodes.set(id,{textContent:'',checked:true,attrs:{},events:{},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,fn){this.events[k]=fn},focus(){},async requestFullscreen(){fullCount++;document.fullscreenElement=this;events.fullscreenchange()}});
  return nodes.get(id);
 },async exitFullscreen(){exitCount++;document.fullscreenElement=null;events.fullscreenchange()}};
 const ctx={document,URLSearchParams,location:{search:'?id=7',replace(){throw Error('unexpected redirect')}},addEventListener(){},fetch:async(url)=>({ok:true,json:async()=>url==='/api/me'?{role:'admin'}:{name:'Prueba',ip:'10.0.0.7',sshPort:22,knownHost:true}})};
 vm.runInNewContext(read('remote.js').replace(/^import .*?;\n/,'const RFB=class {};\n'),ctx);
 await new Promise(resolve=>setImmediate(resolve));
 const $=id=>document.getElementById(id);assert.equal($('back').href,'/ops.html?device=7');assert.equal($('connect').disabled,false);
 await $('fullscreen').events.click();assert.equal(fullCount,1);assert.equal($('fullscreen-label').textContent,'Salir de pantalla completa');assert.equal($('fullscreen').attrs['aria-pressed'],'true');
 await $('fullscreen').events.click();assert.equal(exitCount,1);assert.equal($('fullscreen-label').textContent,'Pantalla completa');assert.equal($('connect').disabled,false);
});

test('Ctrl+Alt+Supr is sent directly only in an active control session',async()=>{
 const nodes=new Map();let sends=0,client;
 class FakeRFB{
  constructor(){client=this;this.events={};}
  addEventListener(k,fn){this.events[k]=fn}
  sendCtrlAltDel(){sends++}
  focus(){}
  disconnect(){}
 }
 const document={addEventListener(){},getElementById(id){
  if(!nodes.has(id))nodes.set(id,{checked:true,attrs:{},events:{},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,fn){this.events[k]=fn},focus(){}});
  return nodes.get(id);
 }};
 const ctx={document,URLSearchParams,FakeRFB,location:{search:'?id=7',protocol:'http:',host:'localhost'},addEventListener(){},clearTimeout(){},setTimeout(){return 1},fetch:async(url)=>({ok:true,json:async()=>url==='/api/me'?{role:'admin'}:{name:'Prueba',ip:'10.0.0.7',sshPort:22,knownHost:true}}),confirm(){throw Error('No debe aparecer una confirmación nativa')}};
 vm.runInNewContext(read('remote.js').replace(/^import .*?;\n/,'const RFB=FakeRFB;\n'),ctx);
 await new Promise(resolve=>setImmediate(resolve));
 const $=id=>document.getElementById(id);$('cad').events.click();assert.equal(sends,0);
 $('connect').events.click();client.events.connect();assert.equal($('cad').disabled,true);$('cad').events.click();assert.equal(sends,0);
 $('readonly').checked=false;$('readonly').events.change();assert.equal($('cad').disabled,false);
 $('cad').events.click();assert.equal(sends,1);
 $('disconnect').events.click();$('cad').events.click();assert.equal(sends,1);
});

test('VNC password eye is inline and accessible in both states',async()=>{
 const html=read('remote.html'),css=read('remote.css');
 assert.match(html,/class="credential-field"><input[^>]*type="password"[^>]*><button class="password-eye"/);
 assert.match(html,/aria-label="Mostrar contraseña"/);assert.match(css,/\.credential-field \.password-eye\{position:absolute/);
 const nodes=new Map();
 const document={addEventListener(){},getElementById(id){if(!nodes.has(id))nodes.set(id,{type:id==='password'?'password':'',attrs:{},events:{},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,fn){this.events[k]=fn},focus(){}});return nodes.get(id)}};
 const ctx={document,URLSearchParams,location:{search:'?id=7'},addEventListener(){},fetch:async(url)=>({ok:true,json:async()=>url==='/api/me'?{role:'admin'}:{name:'Prueba',ip:'10.0.0.7',sshPort:22,knownHost:true}})};
 vm.runInNewContext(read('remote.js').replace(/^import .*?;\n/,'const RFB=class {};\n'),ctx);
 await new Promise(resolve=>setImmediate(resolve));
 const $=id=>document.getElementById(id);const eye=$('toggle-password'),field=$('password');
 field.value='fixture';eye.events.click();assert.equal(field.type,'text');assert.equal(eye.attrs['aria-label'],'Ocultar contraseña');assert.equal(field.value,'fixture');
 eye.events.click();assert.equal(field.type,'password');assert.equal(eye.attrs['aria-label'],'Mostrar contraseña');
});

test('quality profile changes negotiate noVNC encoding without reconnecting or remote resize',async()=>{
 const nodes=new Map();let client,connections=0;
 class FakeRFB{
  constructor(){client=this;this.events={};connections++}
  addEventListener(k,fn){this.events[k]=fn}
  disconnect(){}
 }
 const document={addEventListener(){},getElementById(id){if(!nodes.has(id))nodes.set(id,{value:id==='quality'?'rapido':'',checked:true,attrs:{},events:{},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,fn){this.events[k]=fn},focus(){}});return nodes.get(id)}};
 const ctx={document,URLSearchParams,FakeRFB,location:{search:'?id=7',protocol:'http:',host:'localhost'},addEventListener(){},clearTimeout(){},setTimeout(){return 1},fetch:async(url)=>({ok:true,json:async()=>url==='/api/me'?{role:'admin'}:{name:'Prueba',ip:'10.0.0.7',sshPort:22,knownHost:true}})};
 vm.runInNewContext(read('remote.js').replace(/^import .*?;\n/,'const RFB=FakeRFB;\n'),ctx);
 await new Promise(resolve=>setImmediate(resolve));
 const $=id=>document.getElementById(id);assert.match(read('remote.html'),/id="quality"/);
 $('connect').events.click();client.events.connect();
 assert.equal(client.qualityLevel,3);assert.equal(client.compressionLevel,4);assert.equal(client.resizeSession,false);
 $('quality').value='nitido';$('quality').events.change();assert.equal(client.qualityLevel,8);assert.equal(client.compressionLevel,2);assert.equal(connections,1);
 $('quality').value='equilibrado';$('quality').events.change();assert.equal(client.qualityLevel,6);
 assert.equal(connections,1);assert.equal(client.viewOnly,true);
});

test('fit and native zoom change local rendering only, preserve connection and show resolution',async()=>{
 const nodes=new Map();let client,connections=0;
 class FakeRFB{
  constructor(){client=this;this.events={};connections++}
  addEventListener(k,fn){this.events[k]=fn}
  disconnect(){}
 }
 const document={addEventListener(){},getElementById(id){if(!nodes.has(id))nodes.set(id,{value:id==='zoom'?'fit':'',checked:true,attrs:{},events:{},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,fn){this.events[k]=fn},focus(){},querySelector(){return {width:1080,height:1920}}});return nodes.get(id)}};
 const ctx={document,URLSearchParams,FakeRFB,location:{search:'?id=7',protocol:'http:',host:'localhost'},addEventListener(){},clearTimeout(){},setTimeout(){return 1},fetch:async(url)=>({ok:true,json:async()=>url==='/api/me'?{role:'admin'}:{name:'Prueba',ip:'10.0.0.7',sshPort:22,knownHost:true}})};
 vm.runInNewContext(read('remote.js').replace(/^import .*?;\n/,'const RFB=FakeRFB;\n'),ctx);
 await new Promise(resolve=>setImmediate(resolve));
 const $=id=>document.getElementById(id);
 assert.match(read('remote.html'),/id="zoom"/);
 $('connect').events.click();client.events.connect();assert.equal(client.scaleViewport,true);assert.equal($('resolution').textContent,'1080 × 1920 px');
 $('zoom').value='native';$('zoom').events.change();assert.equal(client.scaleViewport,false);assert.equal(client.clipViewport,false);assert.equal(client.resizeSession,false);assert.match($('zoom-hint').textContent,/desplazamiento/);
 $('zoom').value='fit';$('zoom').events.change();assert.equal(client.scaleViewport,true);assert.equal(connections,1);assert.equal(client.viewOnly,true);
});
