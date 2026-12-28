'use strict';
(function () {
  const unknown = 'Desconocido';
  function rawStatus(v) {
    if (v === true) return 'online';
    if (v === false) return 'offline';
    if (v && typeof v === 'object') v = v.status ?? v.state ?? v.online;
    return typeof v === 'string' ? v.toLowerCase().trim() : typeof v === 'boolean' ? rawStatus(v) : 'unknown';
  }
  function state(v) {
    const s = rawStatus(v);
    if (['online','running','ok','up','connected','available','active','healthy','reachable'].includes(s)) return 'online';
    if (['offline','stopped','error','down','disconnected','failed','not_running','unavailable','unreachable','missing','not_installed','not installed'].includes(s)) return 'offline';
    if (s === 'maintenance') return 'maintenance';
    return 'unknown';
  }
  function deviceState(d) { return d.maintenance ? 'maintenance' : state(d.ssh); }
  const stateText = {online:'En línea',offline:'Sin conexión',maintenance:'Mantenimiento',unknown};
  function matches(d,q='',s='') {
    const fields = [d.name,d.ip,d.client,d.location,d.network].map(x=>String(x??'')).join(' ').toLowerCase();
    return fields.includes(q.trim().toLowerCase()) && (!s || deviceState(d)===s);
  }
  function grouped(devices, field) {
    const groups = new Map();
    devices.forEach(d=>{const key=field ? String(d[field]||'Sin asignar') : 'Todos los dispositivos';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(d)});
    return [...groups].sort(([a],[b])=>a.localeCompare(b,'es'));
  }
  const number = v=> v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));
  function measure(v,unit='') { return number(v)? Number(v).toLocaleString('es-ES',{maximumFractionDigits:1})+unit:'—'; }
  function uptime(v) {
    if(!number(v)||v<0)return '—';const s=Math.floor(Number(v)); return Math.floor(s/86400)+'d '+Math.floor(s%86400/3600)+'h '+Math.floor(s%3600/60)+'m';
  }
  function date(v) { if(v===null||v===undefined||v==='')return '—';const d=new Date(v);return Number.isNaN(d.getTime())?'—':d.toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'}); }
  if(typeof module!=='undefined') module.exports={rawStatus,state,deviceState,matches,grouped,measure,uptime,date};
  if(typeof document==='undefined')return;
  const $=id=>document.getElementById(id);
  const el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=String(txt);return n};
  const btn=(txt,fn,cls='secondary')=>{const n=el('button',cls,txt);n.type='button';n.onclick=fn;return n};
  let me=null, devices=[], actions=[], selected=new Set(), activeId=null, polling=false, busy=false, historyVersion=0, confirmResolve=null, adminReady=false;
  function show(id,msg,err=false) {const n=$(id);n.hidden=!msg;n.textContent=msg||'';n.classList.toggle('error',err);}
  async function api(url,body) {
    const r=await fetch(url,{headers:body===undefined?{}:{'Content-Type':'application/json'},method:body===undefined?'GET':'POST',...(body===undefined?{}:{body:JSON.stringify(body)}),cache:'no-store',credentials:'same-origin'});
    let data;try{data=await r.json()}catch{throw Error('Respuesta inválida ('+r.status+').')}
    if(!r.ok||data?.ok===false)throw Error(data?.error||data?.message||('Error '+r.status));
    return data;
  }
  function badge(v,prefix='') {const s=state(v);return el('span','badge '+s,(prefix?prefix+': ':'')+stateText[s]);}
  function metric(label,value) {const box=el('div','metric');box.append(el('small','',label),el('b','',value));return box;}
  function metrics(d,full=false) {
    const m=d.metrics||{}, box=el('div','metrics'+(full?' detail-metrics':''));
    box.append(metric('CPU',measure(m.cpuPct,'%')),metric('RAM',measure(m.ramPct,'%')),metric('Disco libre',measure(m.diskFreePct,'%')),metric('Temperatura',measure(m.temperatureC,' °C')),metric('Activo',uptime(m.uptimeSeconds)),metric('Latencia SSH',measure(d.ssh?.latencyMs,' ms')));
    if(full)box.append(metric('Disco libre',measure(m.diskFreeGB,' GB')),metric('Último arranque',date(m.lastBoot)));
    return box;
  }
  function services(d) {const n=el('div','services');n.append(badge(d.ssh,'SSH'),badge(d.vnc,'VNC'),badge(d.chrome,'Chrome'),badge(d.zerotier,'ZeroTier'));return n;}
  function card(d) {
    const id=String(d.id),box=el('article','device'+(selected.has(id)?' selected':''));
    const head=el('div','device-head'),check=el('input');check.type='checkbox';check.checked=selected.has(id);check.setAttribute('aria-label','Seleccionar '+(d.name||id));check.onchange=()=>{check.checked?selected.add(id):selected.delete(id);box.classList.toggle('selected',check.checked);syncSelection();};
    const identity=el('div','identity');identity.append(el('h3','',d.name||'Tótem '+id),el('p','',d.location||'Sin ubicación'));
    head.append(check,identity,badge(deviceState(d)));box.append(head,el('div','device-meta',[d.ip||'Sin IP',d.client,d.network].filter(Boolean).join(' · ')),services(d),metrics(d));
    const bottom=el('div','device-bottom');bottom.append(el('small','', 'Comprobado: '+date(d.checkedAt)),btn('Ver detalle →',()=>openDetail(id)));box.append(bottom);return box;
  }
  function visible(){return devices.filter(d=>matches(d,$('search').value,$('status-filter').value));}
  function syncSelection(){const v=visible();$('selected-count').textContent=selected.size+' seleccionados';$('select-visible').checked=v.length>0&&v.every(d=>selected.has(String(d.id)));$('select-visible').indeterminate=!$('select-visible').checked&&v.some(d=>selected.has(String(d.id)));$('execute-bulk').disabled=busy||!selected.size||selected.size>10||!$('actions').value;$('selected-count').textContent=selected.size+' seleccionados'+(selected.size>10?' · Máximo 10 por operación':'');}
  function renderDevices() {
    const v=visible(), list=$('devices');list.replaceChildren();$('visible-count').textContent=v.length+' / '+devices.length;
    for(const [name,items] of grouped(v,$('group-filter').value)){
      const wrap=el('section','group'),h=el('h3','',name);h.append(el('span','',items.length+' equipos'));const cards=el('div','cards');items.forEach(d=>cards.append(card(d)));wrap.append(h,cards);list.append(wrap);
    }
    if(!v.length){const empty=el('div','empty',devices.length?'No hay dispositivos que coincidan.':me?.role==='admin'?'Todavía no hay tótems registrados. Añade una red y tu primer equipo.':'No hay dispositivos asignados.');list.append(empty);}
    syncSelection();
  }
  function alertText(a){if(typeof a==='string')return a;return a?.message||a?.label||a?.type||a?.code||'Alerta sin descripción';}
  function renderAlerts(alerts) {
    const box=$('alerts');box.replaceChildren();$('alert-count').textContent=alerts.length;
    if(!alerts.length){box.append(el('p','','No hay alertas reportadas.'));return;}
    alerts.forEach(a=>{const row=el('div','alert');row.append(el('b','',a?.deviceName||a?.device||a?.name||'Alerta'),el('p','',alertText(a)));box.append(row)});
  }
  async function loadOverview() {
    if(polling)return;polling=true;
    try{const data=await api('/api/ops/overview');if(!Array.isArray(data.devices))throw Error('Datos de dispositivos no válidos.');
      devices=data.devices;selected=new Set([...selected].filter(id=>devices.some(d=>String(d.id)===id)));
      for(const field of ['total','online','offline','maintenance','unknown'])$(field).textContent=data.summary?.[field]??'—';
      renderDevices();renderAlerts(Array.isArray(data.alerts)?data.alerts:[]);$('last-refresh').textContent='Panel actualizado '+new Date().toLocaleTimeString('es-ES')+' (ver hora de cada equipo)';show('error','');
      if(activeId){const detail=devices.find(d=>String(d.id)===activeId);if(!detail)$('detail').close();else{const info=$('detail-info');if(info)renderDetailInfo(detail,info);}}
    }catch(e){show('error','No se pudo actualizar: '+e.message,true);$('last-refresh').textContent='Error de actualización; los datos pueden estar desfasados.'}finally{polling=false;}
  }
  async function loadActions(){try{const data=await api('/api/ops/actions');if(!Array.isArray(data))throw Error('Lista no válida.');actions=data.filter(a=>!a.admin_only||me.role==='admin');$('actions').replaceChildren(el('option','','Elegir acción'));$('actions').firstChild.value='';for(const a of actions){const n=el('option','',a.label||a.key);n.value=a.key;$('actions').append(n)}syncSelection();}catch(e){show('result','No se pudieron cargar las acciones: '+e.message,true);}}
  function ask(message){return new Promise(resolve=>{if(confirmResolve){resolve(false);return;}confirmResolve=resolve;$('confirm-text').textContent=message;$('confirm-dialog').showModal();});}
  function resolveConfirm(v){const resolve=confirmResolve;confirmResolve=null;if($('confirm-dialog').open)$('confirm-dialog').close();resolve?.(v);}
  async function bulk(ids,key,target='result') {
    if(busy||!ids.length||ids.length>10)return;const action=actions.find(a=>a.key===key);if(!action)return;
    const names=ids.map(id=>devices.find(d=>String(d.id)===id)?.name||id).join(', ');
    if(!await ask('Ejecutar «'+action.label+'» en '+ids.length+' dispositivo(s): '+names+'.'+(action.destructive?' Esta operación puede interrumpir su funcionamiento.':'')))return;
    if(busy)return;busy=true;syncSelection();show(target,'Ejecutando…');
    try{const data=await api('/api/ops/bulk',{ids,action:key,confirmed:true});if(!Array.isArray(data.results))throw Error('Respuesta sin resultados.');
      const lines=data.results.map(r=>(r.ok?'✓ ':'✕ ')+(devices.find(d=>String(d.id)===String(r.id))?.name||r.id)+': '+(r.ok?(r.output||'Completado'):(r.error||'Error')));
      show(target,lines.join('\n')||'Sin resultados',data.results.some(r=>!r.ok));
      if(activeId)loadHistory('detail-history',activeId);await loadOverview();
    }catch(e){show(target,'No se pudo ejecutar: '+e.message,true);}finally{busy=false;syncSelection();}
  }
  async function loadHistory(container,id){
    const box=$(container);box.replaceChildren(el('p','','Cargando historial…'));const marker=++historyVersion;box.dataset.request=String(marker);
    try{const data=await api('/api/ops/history'+(id?'?totemId='+encodeURIComponent(id):''));if(box.dataset.request!==String(marker))return;if(!Array.isArray(data))throw Error('Respuesta de historial no válida.');
      box.replaceChildren();if(!data.length){box.append(el('div','empty','Sin operaciones registradas.'));return;}
      data.forEach(h=>{const row=el('div','history-row'),when=el('div');when.append(el('small','',date(h.at)),el('div','',h.user||'Usuario no indicado'));const what=el('div');what.append(el('strong',h.ok?'ok':'bad',(h.ok?'✓ ':'✕ ')+(h.action||'Operación')),el('p','',h.device||''));row.append(when,what,el('p','',h.message||''));box.append(row)});
    }catch(e){if(box.dataset.request===String(marker))box.replaceChildren(el('p','bad','No se pudo cargar el historial: '+e.message));}
  }
  function openRemote(id){
    const url='/remote.html?id='+encodeURIComponent(id);$('remote-new').href=url;const frame=el('iframe');frame.title='Control remoto del tótem';frame.src=url;frame.setAttribute('allowfullscreen','');$('remote-frame').replaceChildren(frame);$('remote-panel').hidden=false;
  }
  function openDetail(id){const d=devices.find(x=>String(x.id)===id);if(!d)return;activeId=id;$('detail-title').textContent=d.name||'Tótem '+id;$('detail-sub').textContent=[d.ip,d.client,d.location,d.network].filter(Boolean).join(' · ');show('detail-error','');$('remote-frame').replaceChildren();$('remote-panel').hidden=true;renderDetail(d);$('detail').showModal();loadHistory('detail-history',id);}
  function renderDetailInfo(d,info){info.replaceChildren(badge(deviceState(d)),services(d),metrics(d,true),el('p','','Última respuesta: '+date(d.lastSeen)+' · Última comprobación: '+date(d.checkedAt)));if(Array.isArray(d.alerts))for(const a of d.alerts)info.append(el('div','alert',alertText(a)));}
  function renderDetail(d) {
    const id=String(d.id),body=$('detail-body');body.replaceChildren();const info=el('div');info.id='detail-info';renderDetailInfo(d,info);body.append(info);
    const controls=el('div','detail-actions');controls.append(btn('🖥 Abrir control remoto',()=>openRemote(id),''));
    controls.append(btn(d.maintenance?'Salir de mantenimiento':'Activar mantenimiento',async()=>{if(busy)return;if(!await ask((d.maintenance?'Desactivar':'Activar')+' el modo de mantenimiento de '+(d.name||id)+'?'))return;
      if(busy)return;busy=true;try{await api('/api/ops/totems/'+encodeURIComponent(id)+'/maintenance',{enabled:!d.maintenance});await loadOverview();const latest=devices.find(x=>String(x.id)===id);if(latest&&activeId===id){renderDetail(latest);loadHistory('detail-history',id);show('detail-error','Estado de mantenimiento actualizado.');}}catch(e){show('detail-error',e.message,true)}finally{busy=false;syncSelection();}}));
    if(actions.length){const actionSelect=el('select');actionSelect.setAttribute('aria-label','Acción individual');actionSelect.style.width='auto';for(const a of actions){const o=el('option','',a.label||a.key);o.value=a.key;actionSelect.append(o)}controls.append(actionSelect,btn('Ejecutar acción',()=>bulk([id],actionSelect.value,'detail-error')));}
    body.append(controls);
    if(me.role==='admin'){
      if(adminReady)controls.append(btn('Editar equipo',()=>{$('detail').close();window.irAEditarTotem(Number(id));}));
      const form=el('form','install-form');form.hidden=true;form.autocomplete='off';form.append(el('h3','','Instalar TightVNC por SSH'),el('p','','Solo para equipos autorizados. Se requieren dos contraseñas distintas de 8 caracteres alfanuméricos.'));
      function field(title){const l=el('label','',title),i=el('input');i.type='password';i.autocomplete='new-password';i.required=true;i.pattern='[A-Za-z0-9]{8}';i.maxLength=8;l.append(i);form.append(l);return i;}
      const vnc=field('Contraseña VNC'),admin=field('Contraseña de administración VNC'),send=el('button','danger','Instalar');send.type='submit';form.append(send,btn('Cancelar',()=>{form.reset();form.hidden=true;}));body.append(btn('Instalar VNC',()=>{form.hidden=!form.hidden;form.reset();}),form);
      form.onsubmit=async e=>{e.preventDefault();if(busy)return;if(vnc.value===admin.value){show('detail-error','Las contraseñas deben ser distintas.',true);return;}if(!await ask('Instalar TightVNC en '+(d.name||id)+' mediante SSH?')){form.reset();return;}
        if(busy){form.reset();return;}busy=true;send.disabled=true;const data={vncPassword:vnc.value,adminPassword:admin.value,confirmed:true};form.reset();show('detail-error','Instalando TightVNC…');
        try{const r=await api('/api/ops/totems/'+encodeURIComponent(id)+'/install-vnc',data);show('detail-error',r.message||'Operación completada.');form.hidden=true;await loadOverview();loadHistory('detail-history',id);}catch(e){show('detail-error',e.message,true);}finally{data.vncPassword='';data.adminPassword='';busy=false;send.disabled=false;syncSelection();}};
    }
  }
  function switchOpsView(view){
    if(me?.role!=='admin'||!adminReady)return;
    const tabs=[...$('ops-nav').querySelectorAll('[data-view]')];
    if(!tabs.some(t=>t.dataset.view===view))return;
    $('overview-view').hidden=view!=='overview';
    $('admin-panels').hidden=view==='overview';
    $('admin-panels').querySelectorAll('.tabpanel').forEach(p=>{p.hidden=p.id!=='tab-'+view;p.classList.toggle('active',!p.hidden);});
    tabs.forEach(t=>{const current=t.dataset.view===view;t.classList.toggle('active',current);if(current)t.setAttribute('aria-current','page');else t.removeAttribute('aria-current');});
    if(view==='overview')loadOverview();
  }
  window.switchOpsView=switchOpsView;
  async function setupAdmin(){
    if(me.role!=='admin')return;
    // The existing management forms are reused natively within this page.
    const response=await fetch('/admin.html',{cache:'no-store',credentials:'same-origin'});
    if(!response.ok)throw Error('No se pudieron cargar las opciones de gestión.');
    const doc=new DOMParser().parseFromString(await response.text(),'text/html');
    const sections=['totems','clientes','redes','ajustes'].map(name=>doc.getElementById('tab-'+name));
    if(sections.some(p=>!p))throw Error('Faltan opciones de gestión.');
    $('admin-panels').replaceChildren(...sections.map(p=>{const panel=document.importNode(p,true);panel.hidden=true;return panel;}));
    await window.initAdminPanel();
    adminReady=true;
    $('ops-nav').hidden=false;
    $('add-totem').hidden=false;
    $('ops-nav').querySelectorAll('[data-view]').forEach(t=>t.onclick=()=>switchOpsView(t.dataset.view));
    $('add-totem').onclick=()=>{window.cancelarEdicionTotem();switchOpsView('totems');};
  }
  document.addEventListener('gvam:inventory-changed',()=>{if(adminReady)loadOverview();});
  $('ops-logout').onclick=async()=>{try{await api('/api/logout',{});location.assign('/index.html')}catch(e){show('error',e.message,true)}};
  $('search').oninput=renderDevices;$('status-filter').onchange=renderDevices;$('group-filter').onchange=renderDevices;$('actions').onchange=syncSelection;
  $('select-visible').onchange=e=>{visible().forEach(d=>e.target.checked?selected.add(String(d.id)):selected.delete(String(d.id)));renderDevices();};
  $('execute-bulk').onclick=()=>bulk([...selected],$('actions').value);
  $('refresh').onclick=async()=>{$('refresh').disabled=true;try{await api('/api/ops/refresh',{});await loadOverview();}catch(e){show('error','No se pudo solicitar la actualización: '+e.message,true);}finally{$('refresh').disabled=false;}};
  $('history-all').onclick=()=>{$('history-dialog').showModal();loadHistory('history-body');};
  $('close-history').onclick=()=>$('history-dialog').close();$('close-detail').onclick=()=>$('detail').close();
  $('detail').addEventListener('close',()=>{activeId=null;$('remote-frame').replaceChildren();$('detail-body').replaceChildren();});
  $('cancel-confirm').onclick=()=>resolveConfirm(false);$('accept-confirm').onclick=()=>resolveConfirm(true);$('confirm-dialog').addEventListener('cancel',e=>{e.preventDefault();resolveConfirm(false);});
  (async()=>{try{me=await api('/api/me');if(!['admin','technician'].includes(me.role))throw Error('Esta vista solo está disponible para personal autorizado.');$('account').textContent=(me.display_name||me.username||'Usuario')+' · '+(me.role==='admin'?'Administrador':'Técnico');$('main').hidden=false;await Promise.all([loadOverview(),loadActions(),setupAdmin().catch(e=>show('ops-admin-error','No se pudo cargar la gestión: '+e.message,true))]);setInterval(loadOverview,8000);}
  catch(e){$('access-error').hidden=false;$('access-error').textContent=e.message;const l=el('a','',' Volver al acceso');l.href='/';$('access-error').append(l);}})();
})();
