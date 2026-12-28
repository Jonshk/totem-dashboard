'use strict';
(function(){
  const KEY='gtotems-theme';
  const normalize=v=>v==='dark'?'dark':'light';
  const next=v=>normalize(v)==='dark'?'light':'dark';
  if(typeof module!=='undefined')module.exports={normalize,next,KEY};
  if(typeof document==='undefined')return;
  const root=document.documentElement;
  let mode='light';try{mode=normalize(localStorage.getItem(KEY));}catch{}
  function update(){
    root.dataset.theme=mode;
    document.querySelectorAll('[data-theme-toggle]').forEach(b=>{
      const dark=mode==='dark';b.setAttribute('aria-pressed',String(dark));b.setAttribute('aria-label',dark?'Activar modo claro':'Activar modo oscuro');b.title=dark?'Modo claro':'Modo oscuro';
      const text=b.querySelector('[data-theme-label]');if(text)text.textContent=b.title;
      const icon=b.querySelector('[data-theme-icon]');if(icon)icon.textContent=dark?'☀':'☾';
    });
    document.querySelectorAll('[data-brand-logo]').forEach(img=>img.src=mode==='dark'?'gvam-logo-dark.svg':'gvam-logo.png');
  }
  root.dataset.theme=mode;
  function set(value){mode=normalize(value);try{localStorage.setItem(KEY,mode);}catch{}update();}
  document.addEventListener('DOMContentLoaded',()=>{update();document.querySelectorAll('[data-theme-toggle]').forEach(b=>b.addEventListener('click',()=>set(next(mode))));});
  window.addEventListener('storage',e=>{if(e.key===KEY){mode=normalize(e.newValue);update();}});
})();
