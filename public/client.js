'use strict';
(function(){
  const $=id=>document.getElementById(id);
  const el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=String(txt);return n};
  const actionButton=(label,fn,cls='secondary')=>{const b=el('button',cls,label);b.type='button';b.onclick=fn;return b};
  const statuses={online:'En línea',offline:'Sin conexión',maintenance:'Mantenimiento',unknown:'Desconocido'};
  const date=v=>v?new Date(v).toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'}):'—';
  const measure=(v,u='')=>typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('es-ES',{maximumFractionDigits:1})+u:'—';
  const uptime=v=>typeof v==='number'?Math.floor(v/86400)+'d '+Math.floor(v%86400/3600)+'h '+Math.floor(v%3600/60)+'m':'—';
  const metric=(label,value)=>{const n=el('div','metric');n.append(el('small','',label),el('b','',value));return n;};
  const badge=(state,label)=>el('span','badge '+(statuses[state]?state:'unknown'),(label?label+': ':'')+(statuses[state]||statuses.unknown));
  let devices=[],actions=[],checking=false,busy=false,pending=null,expanded=null,detail=null,tab='state',view='devices',historyVersion=0;
  const results=new Map(),states=new Map();
  async function req(url,body){const r=await fetch(url,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),credentials:'same-origin',cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'Error '+r.status);return d;}
  const show=(id,msg)=>{const n=$(id);n.hidden=!msg;n.textContent=msg||'';};
  const actionState=(id,key)=>states.get(String(id)+':'+key)||'';
  function controls(t){
    const wrap=el('div','client-operation-panel'),grid=el('div','action-grid');
    for(const a of window.GTotemsActions.ordered(actions))grid.append(window.GTotemsActions.tile(a,()=>openAction(t,a),actionState(t.id,a.key),busy||t.state!=='online'));
    wrap.append(grid);const result=results.get(String(t.id));if(result){const n=el('div','notice inline-result'+(result.error?' error':''),result.message);n.setAttribute('role','status');wrap.append(n)}return wrap;
  }
  function toggle(t){expanded=expanded===String(t.id)?null:String(t.id);render();}
  function render(){
    $('client-total').textContent=devices.length;
    for(const s of Object.keys(statuses))$('client-'+s).textContent=devices.filter(t=>t.state===s).length;
    const q=$('client-search').value.trim().toLowerCase(),filter=$('client-filter').value,list=$('client-list');list.replaceChildren();
    const filtered=devices.filter(t=>[t.name,t.location].join(' ').toLowerCase().includes(q)&&(!filter||t.state===filter));
    $('client-count').textContent=filtered.length+' / '+devices.length;
    for(const t of filtered){
      const id=String(t.id),open=expanded===id,card=el('article','device-entry'+(open?' expanded':'')),row=el('div','device-row');
      const toggleBtn=actionButton('',()=>toggle(t),'device-toggle');toggleBtn.setAttribute('aria-expanded',String(open));toggleBtn.setAttribute('aria-controls','client-actions-'+id);
      const icon=el('span','device-icon');icon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>';const identity=el('span','device-name');identity.append(el('strong','',t.name),el('small','',t.location||'Sin ubicación'));toggleBtn.append(icon,identity);
      row.append(toggleBtn,badge(t.state),el('small','device-checked','Comprobado: '+date(t.checkedAt)),actionButton('Ver detalle →',()=>openDetail(t)),actionButton(open?'⌃':'⌄',()=>toggle(t),'secondary device-chevron'));
      row.lastChild.setAttribute('aria-label',open?'Ocultar acciones':'Mostrar acciones');row.addEventListener('click',e=>{if(!e.target.closest('button'))toggle(t);});card.append(row);
      const panel=el('div','device-action-panel');panel.id='client-actions-'+id;panel.hidden=!open;if(open)panel.append(controls(t));card.append(panel);list.append(card);
    }
    if(!filtered.length)list.append(el('div','empty',devices.length?'No hay tótems que coincidan.':'Todavía no tienes tótems asignados.'));
    if(detail){const device=devices.find(t=>String(t.id)===detail);if(device)renderDetail(device);else closeDetail();}
  }
  function renderDetail(t){
    $('client-detail-badge').replaceChildren(badge(t.state));
    const box=el('div','detail-service-box');box.append(el('h3','','Servicios del equipo'),badge(t.state,'Conectividad'),badge(t.application,'Aplicación'));
    const m=t.metrics||{},stats=el('div','detail-stats');stats.append(metric('CPU',measure(m.cpuPct,'%')),metric('RAM',measure(m.ramPct,'%')),metric('Disco libre',measure(m.diskFreePct,'%')),metric('Tiempo activo',uptime(m.uptimeSeconds)),metric('Último arranque',date(m.lastBoot)),metric('Última comprobación',date(t.checkedAt)));
    $('client-detail-info').replaceChildren(box,stats);$('client-detail-actions').replaceChildren(controls(t));
  }
  function chooseTab(name){
    tab=name;
    for(const n of ['state','actions','history']){$('client-tab-'+n).classList.toggle('active',n===name);$('client-tab-'+n).setAttribute('aria-current',n===name?'page':'false');$('client-pane-'+n).hidden=n!==name;}
    if(name==='history')loadHistory('client-detail-history',detail);
  }
  function openDetail(t){
    detail=String(t.id);$('client-detail-title').textContent=t.name;$('client-detail-sub').textContent=t.location||'Sin ubicación';$('client-main-header').hidden=true;$('client-device-view').hidden=true;$('client-history-view').hidden=true;$('client-detail').hidden=false;document.body.classList.toggle('detail-mode',true);renderDetail(t);chooseTab('state');window.scrollTo?.(0,0);
  }
  function closeDetail(){detail=null;$('client-detail').hidden=true;document.body.classList.toggle('detail-mode',false);switchView('devices');}
  function switchView(name){
    view=name;detail=null;$('client-main-header').hidden=false;$('client-detail').hidden=true;$('client-device-view').hidden=name!=='devices';$('client-history-view').hidden=name!=='history';
    for(const n of ['devices','history']){$('client-nav-'+n).classList.toggle('active',n===name);$('client-nav-'+n).setAttribute('aria-current',n===name?'page':'false');}
    if(name==='history')loadHistory('client-history-list');window.scrollTo?.(0,0);
  }
  async function loadHistory(container,id){
    const box=$(container),marker=++historyVersion;box.dataset.request=String(marker);box.replaceChildren(el('p','','Cargando…'));
    try{const items=await req('/api/client/history'+(id?'?totemId='+encodeURIComponent(id):''));if(box.dataset.request!==String(marker))return;box.replaceChildren();if(!items.length){box.append(el('div','empty','Todavía no hay operaciones registradas.'));return;}
      for(const h of items){const row=el('div','history-row');row.append(el('small','',date(h.at)),el('strong',h.ok?'ok':'bad',(h.ok?'✓ ':'✕ ')+h.label),el('p','',h.device));box.append(row);}
    }catch(e){if(box.dataset.request===String(marker))box.replaceChildren(el('p','bad',e.message));}
  }
  async function refresh(){
    if(checking)return;checking=true;$('client-refresh').disabled=true;$('client-detail-refresh').disabled=true;
    try{const data=await req('/api/client/overview');if(!Array.isArray(data.devices))throw Error('Datos inválidos');devices=data.devices;render();$('client-updated').textContent='Actualizado '+new Date().toLocaleTimeString('es-ES');show('client-error','');
    }catch(e){devices=devices.map(t=>({...t,state:'unknown',application:'unknown',metrics:{}}));render();show('client-error',e.message);}finally{checking=false;$('client-refresh').disabled=false;$('client-detail-refresh').disabled=false;}
  }
  function openAction(t,a){if(busy)return;pending={t,a};$('ca-title').textContent=a.label;$('ca-desc').textContent=t.name+(a.destructive?' · Esta acción puede interrumpir el servicio.':'');show('ca-result','');$('ca-confirm').hidden=false;$('ca-cancel').hidden=false;$('client-action').showModal();}
  $('ca-confirm').onclick=async()=>{if(!pending||busy)return;busy=true;const {t,a}=pending,id=String(t.id),key=id+':'+a.key;$('ca-confirm').disabled=true;$('ca-close').disabled=true;$('ca-cancel').disabled=true;show('ca-result','Ejecutando…');states.set(key,'pending');results.set(id,{message:'Ejecutando…',error:false});render();
    try{const d=await req('/api/totems/'+encodeURIComponent(id)+'/accion',{accion:a.key,confirmed:true});const message=d.ok?'✓ Operación completada.'+(d.stdout&&a.key==='ver_estado'?'\n'+d.stdout.slice(0,4000):''):'✕ No se pudo completar la operación. Contacta con GVAM si persiste.';show('ca-result',message);states.set(key,d.ok?'ok':'fail');results.set(id,{message,error:!d.ok});}
    catch(e){show('ca-result',e.message);states.set(key,'fail');results.set(id,{message:e.message,error:true});}finally{busy=false;$('ca-confirm').disabled=false;$('ca-close').disabled=false;$('ca-cancel').disabled=false;$('ca-confirm').hidden=true;$('ca-cancel').hidden=true;render();if(detail&&tab==='history')loadHistory('client-detail-history',detail);if(view==='history')loadHistory('client-history-list');setTimeout(refresh,1000);}};
  $('ca-close').onclick=$('ca-cancel').onclick=()=>{if(!busy)$('client-action').close();};$('client-action').addEventListener('cancel',e=>{if(busy)e.preventDefault();});$('client-action').addEventListener('close',()=>pending=null);
  $('client-search').oninput=render;$('client-filter').onchange=render;$('client-refresh').onclick=refresh;$('client-detail-refresh').onclick=refresh;
  $('client-nav-devices').onclick=()=>switchView('devices');$('client-nav-history').onclick=()=>switchView('history');$('client-history-refresh').onclick=()=>loadHistory('client-history-list');$('client-detail-back').onclick=closeDetail;for(const n of ['state','actions','history'])$('client-tab-'+n).onclick=()=>chooseTab(n);
  $('client-logout').onclick=async()=>{try{await req('/api/logout',{});}finally{location.replace('/index.html');}};
  (async()=>{try{const me=await req('/api/me');if(me.role!=='client'){location.replace('/ops.html');return;}$('client-account').textContent=me.display_name;$('client-account-avatar').textContent=(me.display_name||'GV').slice(0,2).toUpperCase();$('center-name').textContent=me.client_name||'MIS TÓTEMS';actions=await req('/api/acciones');$('client-main').hidden=false;await refresh();setInterval(refresh,20000);}
  catch(e){const n=$('client-access-error');n.hidden=false;n.textContent='Acceso no disponible. ';const a=el('a','','Volver al acceso');a.href='/index.html';n.append(a);}})();
})();
