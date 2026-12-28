'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'../public',f),'utf8');
test('the same theme and logo apply across login, operator, client and viewer',()=>{
  const {normalize,next,KEY}=require('../public/theme.js');
  assert.equal(normalize(null),'light');assert.equal(next('light'),'dark');assert.equal(next('dark'),'light');
  for(const file of ['index.html','ops.html','client.html','remote.html']){
    const s=read(file);assert.match(s,/theme\.js/);assert.match(s,/data-theme-toggle/);assert.match(s,/ops\.css/);
  }
  assert.match(read('ops.css'),/\[data-theme=dark\]/);
  assert.match(read('ops.html'),/class="sidebar"/);
  assert.match(read('client.html'),/class="sidebar"/);
  assert.doesNotMatch(read('client.html'),/data-view="clientes"|data-view="usuarios"/);
});
test('theme switch persists and syncs across tabs',()=>{
  const attrs={},listeners={},docEvents={},winEvents={},label={},icon={},logo={}; const storage=new Map([['gtotems-theme','dark']]);
  const button={setAttribute:(k,v)=>attrs[k]=v,querySelector:s=>s.includes('label')?label:icon,addEventListener:(k,fn)=>listeners[k]=fn};
  const root={dataset:{}};
  const document={documentElement:root,querySelectorAll:s=>s.includes('toggle')?[button]:[logo],addEventListener:(e,fn)=>docEvents[e]=fn};
  vm.runInNewContext(read('theme.js'),{document,window:{addEventListener:(k,fn)=>winEvents[k]=fn},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}});
  assert.equal(root.dataset.theme,'dark');docEvents.DOMContentLoaded();assert.equal(logo.src,'gvam-logo-dark.svg');assert.equal(attrs['aria-pressed'],'true');
  listeners.click();assert.equal(root.dataset.theme,'light');assert.equal(storage.get('gtotems-theme'),'light');assert.equal(logo.src,'gvam-logo.png');assert.equal(attrs['aria-pressed'],'false');
  winEvents.storage({key:'gtotems-theme',newValue:'dark'});assert.equal(root.dataset.theme,'dark');assert.equal(label.textContent,'Modo claro');
});
