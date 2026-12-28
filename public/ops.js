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
  function inventoryGroups(result){
    const labels={camera:'Cámaras',microphone:'Micrófonos',touch:'Pantallas táctiles',image:'Otros dispositivos de imagen'};
    return Object.entries(labels).map(([kind,label])=>{
      const items=Array.isArray(result?.items)?result.items.filter(x=>x.kind===kind):[];
      return {kind,label,items,status:result?.error?'No disponible':!Array.isArray(result?.items)?'Sin consultar':items.length?'Detectado por Windows':'No detectado por Windows'};
    });
  }
  if(typeof module!=='undefined') module.exports={rawStatus,state,deviceState,matches,grouped,measure,uptime,date,inventoryGroups};
  if(typeof document==='undefined')return;
  const $=id=>document.getElementById(id);
  const el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=String(txt);return n};
  const btn=(txt,fn,cls='secondary')=>{const n=el('button',cls,txt);n.type='button';n.onclick=fn;return n};
  let me=null, devices=[], actions=[], selected=new Set(), activeId=null, polling=false, busy=false, historyVersion=0, confirmResolve=null, adminReady=false, expandedId=null, detailTab='state', returnScroll=0;
  const actionStates=new Map(), inlineResults=new Map(), inventories=new Map(), inventoryPending=new Set();
  const actionState=(id,key)=>actionStates.get(id)?.get(key)||'';
  function setActionState(id,key,status){if(!actionStates.has(id))actionStates.set(id,new Map());actionStates.get(id).set(key,status);}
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
  function toggleDevice(id){expandedId=expandedId===id?null:id;renderDevices();const toggle=$('devices').querySelector('[data-toggle-id="'+CSS.escape(id)+'"]');toggle?.focus({preventScroll:true});}
  function card(d) {
    const id=String(d.id),open=expandedId===id,box=el('article','device-entry'+(selected.has(id)?' selected':'')+(open?' expanded':''));
    const row=el('div','device-row'),check=el('input');check.type='checkbox';check.checked=selected.has(id);check.setAttribute('aria-label','Seleccionar '+(d.name||id));check.onchange=()=>{check.checked?selected.add(id):selected.delete(id);box.classList.toggle('selected',check.checked);syncSelection();};
    const identity=btn('',()=>toggleDevice(id),'device-toggle');identity.dataset.toggleId=id;identity.setAttribute('aria-expanded',String(open));identity.setAttribute('aria-controls','actions-'+id);
    const icon=el('span','device-icon');icon.setAttribute('aria-hidden','true');icon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>';
    const label=el('span','device-name');label.append(el('strong','',d.name||'Tótem '+id),el('small','',[d.ip||'Sin IP',d.location,d.client,d.network].filter(Boolean).join(' · ')));
    identity.append(icon,label);row.append(check,identity,badge(deviceState(d)),el('small','device-checked','Comprobado: '+date(d.checkedAt)),btn('Ver detalle →',()=>openDetail(id)),btn(open?'⌃':'⌄',()=>toggleDevice(id),'secondary device-chevron'));
    row.lastChild.setAttribute('aria-label',open?'Ocultar acciones':'Mostrar acciones');row.lastChild.setAttribute('aria-expanded',String(open));
    row.addEventListener('click',e=>{if(!e.target.closest('button,input'))toggleDevice(id);});box.append(row);
    const panel=el('div','device-action-panel');panel.id='actions-'+id;panel.hidden=!open;
    if(open){
      const grid=el('div','action-grid');
      const available=window.GTotemsActions.ordered([{key:'remoto',label:'Abrir control remoto'},...actions]);
      for(const a of available){
        const tile=window.GTotemsActions.tile(a,()=>{if(a.key==='remoto')openRemote(id);else bulk([id],a.key,'inline');},actionState(id,a.key),busy&&a.key!=='remoto');
        tile.dataset.actionKey=a.key;grid.append(tile);
      }
      panel.append(grid);
      const result=inlineResults.get(id);if(result){const output=el('div','notice inline-result'+(result.error?' error':''),result.message);output.setAttribute('role','status');panel.append(output);}
    }
    box.append(panel);return box;
  }
  function visible(){return devices.filter(d=>matches(d,$('search').value,$('status-filter').value));}
  function syncSelection(){const v=visible();$('devices').querySelectorAll('[data-action-key]').forEach(b=>b.disabled=busy&&b.dataset.actionKey!=='remoto');$('selected-count').textContent=selected.size+' seleccionados';$('select-visible').checked=v.length>0&&v.every(d=>selected.has(String(d.id)));$('select-visible').indeterminate=!$('select-visible').checked&&v.some(d=>selected.has(String(d.id)));$('execute-bulk').disabled=busy||!selected.size||selected.size>10||!$('actions').value;$('selected-count').textContent=selected.size+' seleccionados'+(selected.size>10?' · Máximo 10 por operación':'');}
  function renderDevices() {
    const v=visible(), list=$('devices');const focused=document.activeElement?.dataset?.toggleId;list.replaceChildren();$('visible-count').textContent=v.length+' / '+devices.length;
    for(const [name,items] of grouped(v,$('group-filter').value)){
      const wrap=el('section','group'),h=el('h3','',name);h.append(el('span','',items.length+' equipos'));const cards=el('div','cards');items.forEach(d=>cards.append(card(d)));wrap.append(h,cards);list.append(wrap);
    }
    if(!v.length){const empty=el('div','empty',devices.length?'No hay dispositivos que coincidan.':me?.role==='admin'?'Todavía no hay tótems registrados. Añade una red y tu primer equipo.':'No hay dispositivos asignados.');list.append(empty);}
    if(activeId)renderDetailActions();syncSelection();if(focused)list.querySelector('[data-toggle-id="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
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
      devices=data.devices;if(expandedId&&!devices.some(d=>String(d.id)===expandedId))expandedId=null;selected=new Set([...selected].filter(id=>devices.some(d=>String(d.id)===id)));
      for(const field of ['total','online','offline','maintenance','unknown'])$(field).textContent=data.summary?.[field]??'—';
      renderDevices();renderAlerts(Array.isArray(data.alerts)?data.alerts:[]);$('last-refresh').textContent='Panel actualizado '+new Date().toLocaleTimeString('es-ES')+' (ver hora de cada equipo)';show('error','');
      if(activeId){const detail=devices.find(d=>String(d.id)===activeId);if(!detail)closeDetail();else{const info=$('detail-info');if(info)renderDetailInfo(detail,info);}}
    }catch(e){show('error','No se pudo actualizar: '+e.message,true);$('last-refresh').textContent='Error de actualización; los datos pueden estar desfasados.'}finally{polling=false;}
  }
  async function loadActions(){try{const data=await api('/api/ops/actions');if(!Array.isArray(data))throw Error('Lista no válida.');actions=data.filter(a=>!a.admin_only||me.role==='admin');$('actions').replaceChildren(el('option','','Elegir acción'));$('actions').firstChild.value='';for(const a of actions){const n=el('option','',a.label||a.key);n.value=a.key;$('actions').append(n)}renderDevices();}catch(e){show('result','No se pudieron cargar las acciones: '+e.message,true);}}
  function ask(message){return new Promise(resolve=>{if(confirmResolve){resolve(false);return;}confirmResolve=resolve;$('confirm-text').textContent=message;$('confirm-dialog').showModal();});}
  function resolveConfirm(v){const resolve=confirmResolve;confirmResolve=null;if($('confirm-dialog').open)$('confirm-dialog').close();resolve?.(v);}
  async function bulk(ids,key,target='result') {
    if(busy||!ids.length||ids.length>10)return;const action=actions.find(a=>a.key===key);if(!action)return;
    const names=ids.map(id=>devices.find(d=>String(d.id)===id)?.name||id).join(', ');
    if(!await ask('Ejecutar «'+action.label+'» en '+ids.length+' dispositivo(s): '+names+'.'+(action.destructive?' Esta operación puede interrumpir su funcionamiento.':'')))return;
    if(busy)return;busy=true;for(const id of ids){setActionState(id,key,'pending');inlineResults.set(id,{message:'Ejecutando '+action.label+'…',error:false});}renderDevices();if(target!=='inline'&&(target!=='detail-error'||activeId===ids[0]))show(target,'Ejecutando…');
    try{const data=await api('/api/ops/bulk',{ids,action:key,confirmed:true});if(!Array.isArray(data.results))throw Error('Respuesta sin resultados.');
      const lines=data.results.map(r=>(r.ok?'✓ ':'✕ ')+(devices.find(d=>String(d.id)===String(r.id))?.name||r.id)+': '+(r.ok?(r.output||'Completado'):[r.error||'Error',r.detail].filter(Boolean).join('\n')));
      for(const id of ids){const r=data.results.find(x=>String(x.id)===id);setActionState(id,key,r?.ok?'ok':'fail');inlineResults.set(id,{message:r?(r.ok?'✓ '+(r.output||'Completado'):'✕ '+[r.error||'Error',r.detail].filter(Boolean).join('\n')):'Sin resultado',error:!r?.ok});}
      if(target!=='inline'&&(target!=='detail-error'||activeId===ids[0]))show(target,lines.join('\n')||'Sin resultados',data.results.some(r=>!r.ok));renderDevices();
      if(activeId)loadHistory('detail-history',activeId);await loadOverview();
    }catch(e){for(const id of ids){setActionState(id,key,'fail');inlineResults.set(id,{message:'No se pudo ejecutar: '+e.message,error:true});}if(target!=='inline'&&(target!=='detail-error'||activeId===ids[0]))show(target,'No se pudo ejecutar: '+e.message,true);}finally{busy=false;renderDevices();}
  }
  async function loadHistory(container,id){
    const box=$(container);box.replaceChildren(el('p','','Cargando historial…'));const marker=++historyVersion;box.dataset.request=String(marker);
    try{const data=await api('/api/ops/history'+(id?'?totemId='+encodeURIComponent(id):''));if(box.dataset.request!==String(marker))return;if(!Array.isArray(data))throw Error('Respuesta de historial no válida.');
      box.replaceChildren();if(!data.length){box.append(el('div','empty','Sin operaciones registradas.'));return;}
      data.forEach(h=>{const row=el('div','history-row'),when=el('div');when.append(el('small','',date(h.at)),el('div','',h.user||'Usuario no indicado'));const what=el('div');what.append(el('strong',h.ok?'ok':'bad',(h.ok?'✓ ':'✕ ')+(h.action||'Operación')),el('p','',h.device||''));row.append(when,what,el('p','',h.message||''));box.append(row)});
    }catch(e){if(box.dataset.request===String(marker))box.replaceChildren(el('p','bad','No se pudo cargar el historial: '+e.message));}
  }
  function openRemote(id){
    location.assign('/remote.html?id='+encodeURIComponent(id));
  }
  function selectDetailTab(tab){
    if(tab==='config'&&me.role!=='admin')tab='state';
    detailTab=tab;
    for(const name of ['state','actions','config','history']){
      const current=name===tab;const b=$('detail-tab-'+name);b.classList.toggle('active',current);b.setAttribute('aria-current',current?'page':'false');$('detail-pane-'+name).hidden=!current;
    }
    $('detail-tab-config').hidden=me.role!=='admin';
    if(tab==='history'&&activeId)loadHistory('detail-history',activeId);
  }
  function openDetail(id){
    const d=devices.find(x=>String(x.id)===id);if(!d)return;
    returnScroll=typeof window.scrollY==='number'?window.scrollY:0;activeId=id;
    $('detail-title').textContent=d.name||'Tótem '+id;$('detail-sub').textContent=[d.ip,d.client,d.location,d.network].filter(Boolean).join(' · ');
    $('overview-view').hidden=true;$('admin-panels').hidden=true;$('main-header').hidden=true;$('detail').hidden=false;
    document.body?.classList.toggle('detail-mode',true);show('detail-error','');renderDetail(d);selectDetailTab('state');window.scrollTo?.(0,0);
  }
  function closeDetail(){
    activeId=null;$('detail').hidden=true;$('main-header').hidden=false;$('overview-view').hidden=false;
    document.body?.classList.toggle('detail-mode',false);$('detail-config').replaceChildren();$('detail-commands').replaceChildren();show('detail-error','');
    window.scrollTo?.(0,returnScroll);
  }
  function renderInventory(d){
    const id=String(d.id),result=inventories.get(id),pending=inventoryPending.has(id);
    const box=el('section','detail-service-box peripheral-box'),header=el('div','peripheral-header'),intro=el('div');
    intro.append(el('h3','','Cámaras y periféricos'),el('p','','Inventario de Windows, sin abrir cámara ni micrófono.'));
    const check=btn(pending?'Consultando…':'Consultar periféricos',async()=>{
      if(inventoryPending.has(id)||!await ask('Consultar el hardware de '+(d.name||id)+'? No se abrirá la cámara ni se capturará sonido.'))return;
      inventoryPending.add(id);if(activeId===id)renderDetailInfo(d,$('detail-info'));
      try{const data=await api('/api/ops/totems/'+encodeURIComponent(id)+'/peripherals',{confirmed:true});
        if(!Array.isArray(data.items))throw Error('Respuesta de inventario no válida.');
        inventories.set(id,{items:data.items,checkedAt:data.checkedAt});
      }catch(e){inventories.set(id,{error:e.message});}
      finally{inventoryPending.delete(id);const current=devices.find(x=>String(x.id)===id);if(activeId===id&&current)renderDetailInfo(current,$('detail-info'));}
    });
    check.disabled=pending;header.append(intro,check);box.append(header);
    const grid=el('div','peripheral-grid');
    const statusLabels={OK:'Sin error de dispositivo',Error:'Error de dispositivo',Degraded:'Estado degradado',Unknown:'Estado desconocido'};
    for(const group of inventoryGroups(result)){
      const card=el('div','peripheral-card');card.append(el('h4','',group.label),el('span','badge '+(group.items.length?'online':'unknown'),group.status));
      for(const item of group.items){const row=el('div','peripheral-device');row.append(el('strong','',item.name),el('small','',statusLabels[item.status]||'Estado desconocido'));card.append(row);}
      grid.append(card);
    }
    box.append(grid);
    if(result?.error)box.append(el('p','notice error',result.error+'. No se puede determinar la presencia del hardware.'));
    else if(result?.checkedAt)box.append(el('p','peripheral-note','Consultado: '+date(result.checkedAt)+'. No detectado no descarta hardware ausente del inventario de Windows.'));
    else box.append(el('p','peripheral-note','Solo consulta bajo demanda; no se ejecuta al actualizar el panel.'));
    return box;
  }
  function renderDetailInfo(d,info){
    $('detail-header-status').replaceChildren(badge(deviceState(d)));
    const stats=el('div','detail-stats');const m=d.metrics||{};
    stats.append(metric('CPU',measure(m.cpuPct,'%')),metric('RAM',measure(m.ramPct,'%')),metric('Disco libre',measure(m.diskFreePct,'%')),metric('Temperatura',measure(m.temperatureC,' °C')),metric('Tiempo activo',uptime(m.uptimeSeconds)),metric('Latencia SSH',measure(d.ssh?.latencyMs,' ms')),metric('Disco libre (GB)',measure(m.diskFreeGB,' GB')),metric('Último arranque',date(m.lastBoot)));
    const serviceBox=el('div','detail-service-box');serviceBox.append(el('h3','','Servicios del equipo'),services(d));
    const time=el('div','detail-time');time.append(metric('Última respuesta',date(d.lastSeen)),metric('Última comprobación',date(d.checkedAt)));
    info.replaceChildren(serviceBox,stats,time,renderInventory(d));
    if(d.telemetryError)info.append(el('div','notice','SSH en línea · '+d.telemetryError));else if(d.metricsLimited)info.append(el('div','notice','Consulta básica: WMI no está disponible con esta cuenta. Las métricas sin permiso aparecen como desconocidas.'));
    if(d.ssh?.error)info.append(el('div','notice error','SSH: '+d.ssh.error+(d.ssh.retryAfter?' · Próxima comprobación: '+date(d.ssh.retryAfter):'')));
    if(Array.isArray(d.alerts))for(const a of d.alerts)info.append(el('div','alert',alertText(a)));
  }
  function renderDetailActions(){
    const d=devices.find(x=>String(x.id)===activeId);if(!d)return;
    const id=String(d.id),body=$('detail-commands'),grid=el('div','action-grid');
    for(const a of window.GTotemsActions.ordered([{key:'remoto',label:'Abrir control remoto'},...actions])){
      grid.append(window.GTotemsActions.tile(a,()=>a.key==='remoto'?openRemote(id):bulk([id],a.key,'detail-error'),actionState(id,a.key),busy&&a.key!=='remoto'));
    }
    const bar=el('div','detail-maintenance');bar.append(el('p','',d.maintenance?'Modo de mantenimiento activo.':'Equipo en funcionamiento normal.'),btn(d.maintenance?'Salir de mantenimiento':'Activar mantenimiento',async()=>{if(busy)return;
      if(!await ask((d.maintenance?'Desactivar':'Activar')+' el modo de mantenimiento de '+(d.name||id)+'?'))return;
      if(busy)return;busy=true;try{await api('/api/ops/totems/'+encodeURIComponent(id)+'/maintenance',{enabled:!d.maintenance});await loadOverview();if(activeId===id){renderDetailActions();show('detail-error','Estado de mantenimiento actualizado.');}}catch(e){if(activeId===id)show('detail-error',e.message,true)}finally{busy=false;renderDevices();}
    }));body.replaceChildren(grid,bar);
  }
  function renderDetail(d) {
    const id=String(d.id),config=$('detail-config');config.replaceChildren();renderDetailInfo(d,$('detail-info'));renderDetailActions();
    if(me.role!=='admin')return;
    const deviceBox=el('div','detail-config-card');const deviceIntro=el('div');deviceIntro.append(el('h3','','Configuración SSH'),el('p','','Dirección, red y credenciales del equipo.'));
    deviceBox.append(deviceIntro);
    if(adminReady)deviceBox.append(btn('Editar equipo',()=>{closeDetail();switchOpsView('totems');window.GTotemsManagement.editTotem(id);}));
    const vncBox=el('div','detail-config-card');const intro=el('div');intro.append(el('h3','','TightVNC Server'),el('p','','Instalación segura por SSH, sin abrir el puerto VNC al exterior.'));
    vncBox.append(intro,btn('Instalar VNC',()=>{form.hidden=!form.hidden;form.reset();}));
    const form=el('form','install-form');form.hidden=true;form.autocomplete='off';form.append(el('h3','','Instalar TightVNC'),el('p','','Dos contraseñas distintas de 8 letras o números. No es necesario reiniciar.'));
    const fields=el('div','install-fields'),eyeFields=[];form.onreset=()=>{for(const {input,eye} of eyeFields){input.type='password';eye.setAttribute('aria-pressed','false');eye.setAttribute('aria-label','Mostrar contraseña');}};
    function field(title){const l=el('label','',title),wrap=el('span','install-password'),i=el('input');i.type='password';i.autocomplete='new-password';i.required=true;i.pattern='[A-Za-z0-9]{8}';i.maxLength=8;const eye=btn('',()=>{const visible=i.type==='password';i.type=visible?'text':'password';eye.setAttribute('aria-pressed',String(visible));eye.setAttribute('aria-label',visible?'Ocultar contraseña':'Mostrar contraseña');},'password-eye');eye.setAttribute('aria-label','Mostrar contraseña');eye.setAttribute('aria-pressed','false');eye.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.7"/></svg>';eyeFields.push({input:i,eye});wrap.append(i,eye);l.append(wrap);fields.append(l);return i;}
    const vnc=field('Contraseña VNC'),admin=field('Contraseña de administración VNC'),send=el('button','','Instalar');send.type='submit';const foot=el('div','dialog-actions');foot.append(btn('Cancelar',()=>{form.reset();form.hidden=true;}),send);form.append(fields,foot);config.append(deviceBox,vncBox,form);
    form.onsubmit=async e=>{e.preventDefault();if(busy)return;if(vnc.value===admin.value){show('detail-error','Las contraseñas deben ser distintas.',true);return;}if(!await ask('Instalar TightVNC en '+(d.name||id)+' mediante SSH?')){form.reset();return;}
      if(busy){form.reset();return;}busy=true;send.disabled=true;const data={vncPassword:vnc.value,adminPassword:admin.value,confirmed:true};form.reset();show('detail-error','Instalando TightVNC…');
      try{const r=await api('/api/ops/totems/'+encodeURIComponent(id)+'/install-vnc',data);if(activeId===id){show('detail-error',r.message||'Operación completada.');form.hidden=true;}await loadOverview();if(activeId===id)loadHistory('detail-history',id);}catch(e){if(activeId===id)show('detail-error',e.message,true);}finally{data.vncPassword='';data.adminPassword='';busy=false;send.disabled=false;renderDevices();}};
  }
  function switchOpsView(view){
    if(me?.role!=='admin'||!adminReady)return;
    const tabs=[...$('ops-nav').querySelectorAll('[data-view]')];
    if(!tabs.some(t=>t.dataset.view===view))return;
    $('page-title').textContent=({overview:'GTotems',clientes:'Clientes',totems:'Tótems',usuarios:'Usuarios',redes:'Redes',ajustes:'Ajustes'})[view];
    $('page-subtitle').hidden=view!=='overview';
    $('overview-view').hidden=view!=='overview';
    $('admin-panels').hidden=view==='overview';
    if(view!=='overview')window.GTotemsManagement.openView(view);
    tabs.forEach(t=>{const current=t.dataset.view===view;t.classList.toggle('active',current);if(current)t.setAttribute('aria-current','page');else t.removeAttribute('aria-current');});
    if(view==='overview')loadOverview();
  }
  window.switchOpsView=switchOpsView;
  async function setupAdmin(){
    if(me.role!=='admin')return;
    await window.GTotemsManagement.init();
    adminReady=true;
    $('ops-nav').hidden=false;
    $('add-totem').hidden=false;
    $('ops-nav').querySelectorAll('[data-view]').forEach(t=>t.onclick=()=>switchOpsView(t.dataset.view));
    $('add-totem').onclick=()=>{switchOpsView('totems');window.GTotemsManagement.newTotem();};
  }
  document.addEventListener('gvam:inventory-changed',()=>{if(adminReady)loadOverview();});
  $('ops-logout').onclick=async()=>{try{await api('/api/logout',{});location.assign('/index.html')}catch(e){show('error',e.message,true)}};
  $('search').oninput=renderDevices;$('status-filter').onchange=renderDevices;$('group-filter').onchange=renderDevices;$('actions').onchange=syncSelection;
  $('select-visible').onchange=e=>{visible().forEach(d=>e.target.checked?selected.add(String(d.id)):selected.delete(String(d.id)));renderDevices();};
  $('execute-bulk').onclick=()=>bulk([...selected],$('actions').value);
  $('refresh').onclick=async()=>{$('refresh').disabled=true;try{await api('/api/ops/refresh',{});await loadOverview();}catch(e){show('error','No se pudo solicitar la actualización: '+e.message,true);}finally{$('refresh').disabled=false;}};
  $('history-all').onclick=()=>{$('history-dialog').showModal();loadHistory('history-body');};
  $('close-history').onclick=()=>$('history-dialog').close();$('close-detail').onclick=closeDetail;
  for(const tab of ['state','actions','config','history'])$('detail-tab-'+tab).onclick=()=>selectDetailTab(tab);
  $('detail-reload-history').onclick=()=>{if(activeId)loadHistory('detail-history',activeId);};
  $('detail-refresh').onclick=async()=>{const b=$('detail-refresh');b.disabled=true;try{await api('/api/ops/refresh',{});await loadOverview();}catch(e){show('detail-error',e.message,true);}finally{b.disabled=false;}};
  $('cancel-confirm').onclick=()=>resolveConfirm(false);$('accept-confirm').onclick=()=>resolveConfirm(true);$('confirm-dialog').addEventListener('cancel',e=>{e.preventDefault();resolveConfirm(false);});
  (async()=>{try{me=await api('/api/me');if(!['admin','technician'].includes(me.role))throw Error('Esta vista solo está disponible para personal autorizado.');$('account').textContent=me.display_name||me.username||'Usuario';$('account-role').textContent=me.role==='admin'?'Administrador':'Técnico';$('account-avatar').textContent=(me.display_name||me.username||'GV').slice(0,2).toUpperCase();$('tech-nav').hidden=me.role!=='technician';$('main').hidden=false;if(typeof location!=='undefined'){const requested=new URLSearchParams(location.search).get('device');if(requested&&/^\d+$/.test(requested))expandedId=requested;}await Promise.all([loadOverview(),loadActions(),setupAdmin().catch(e=>show('ops-admin-error','No se pudo cargar la gestión: '+e.message,true))]);setInterval(loadOverview,8000);}
  catch(e){$('access-error').hidden=false;$('access-error').textContent=e.message;const l=el('a','',' Volver al acceso');l.href='/';$('access-error').append(l);}})();
})();
