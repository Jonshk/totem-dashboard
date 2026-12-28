'use strict';
(function(){
  const $=id=>document.getElementById(id);
  const el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=String(txt);return n};
  const actionButton=(label,fn)=>{const b=el('button','secondary',label);b.type='button';b.onclick=fn;return b};
  const statuses={online:'En línea',offline:'Sin conexión',unknown:'Desconocido'};
  let devices=[],actions=[],checking=false,busy=false,pending=null;
  async function req(url,body){const r=await fetch(url,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),credentials:'same-origin',cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'Error '+r.status);return d;}
  const show=(id,msg)=>{const n=$(id);n.hidden=!msg;n.textContent=msg||'';};
  function render(){
    $('client-total').textContent=devices.length;
    for(const s of Object.keys(statuses))$('client-'+s).textContent=devices.filter(t=>t.state===s).length;
    const q=$('client-search').value.trim().toLowerCase(),filter=$('client-filter').value,list=$('client-list');list.replaceChildren();
    const filtered=devices.filter(t=>[t.name,t.location].join(' ').toLowerCase().includes(q)&&(!filter||t.state===filter));
    $('client-count').textContent=filtered.length+' / '+devices.length;
    for(const t of filtered){const card=el('article','device client-card'),head=el('div','device-head'),info=el('div','identity');info.append(el('h3','',t.name),el('p','',t.location||'Sin ubicación'));head.append(info,el('span','badge '+t.state,statuses[t.state]));card.append(head);
      const controls=el('div','client-actions');for(const a of actions){const b=actionButton(a.label,()=>openAction(t,a));b.disabled=busy||t.state!=='online';controls.append(b);}card.append(controls);list.append(card);}
    if(!filtered.length){const empty=el('div','empty',devices.length?'No hay tótems que coincidan.':'Todavía no tienes tótems asignados.');empty.style.gridColumn='1/-1';list.append(empty);}
  }
  async function refresh(){
    if(checking)return;checking=true;$('client-refresh').disabled=true;
    try{const items=await req('/api/totems');devices=items.map(t=>({...t,state:'unknown'}));render();let i=0;
      const worker=async()=>{while(i<devices.length){const t=devices[i++];try{const d=await req('/api/totems/'+encodeURIComponent(t.id)+'/status');t.state=d.online===true?'online':d.online===false?'offline':'unknown'}catch{t.state='unknown';}}};
      await Promise.all(Array.from({length:Math.min(4,devices.length)},worker));render();$('client-updated').textContent='Actualizado '+new Date().toLocaleTimeString('es-ES');show('client-error','');
    }catch(e){devices=[];render();show('client-error',e.message);}finally{checking=false;$('client-refresh').disabled=false;}
  }
  function openAction(t,a){if(busy)return;pending={t,a};$('ca-title').textContent=a.label;$('ca-desc').textContent=t.name+(a.destructive?' · Esta acción puede interrumpir el servicio.':'');show('ca-result','');$('ca-confirm').hidden=false;$('ca-cancel').hidden=false;$('client-action').showModal();}
  $('ca-confirm').onclick=async()=>{if(!pending||busy)return;busy=true;const {t,a}=pending;$('ca-confirm').disabled=true;$('ca-close').disabled=true;$('ca-cancel').disabled=true;show('ca-result','Ejecutando…');render();
    try{const d=await req('/api/totems/'+encodeURIComponent(t.id)+'/accion',{accion:a.key,confirmed:true});show('ca-result',d.ok?'Operación completada.':'La operación devolvió un error.');if(d.ok&&d.stdout&&a.key==='ver_estado')$('ca-result').textContent+='\n'+d.stdout.slice(0,4000);}
    catch(e){show('ca-result',e.message);}finally{busy=false;$('ca-confirm').disabled=false;$('ca-close').disabled=false;$('ca-cancel').disabled=false;$('ca-confirm').hidden=true;$('ca-cancel').hidden=true;render();setTimeout(refresh,2000);}};
  $('ca-close').onclick=$('ca-cancel').onclick=()=>{if(!busy)$('client-action').close();};$('client-action').addEventListener('cancel',e=>{if(busy)e.preventDefault();});$('client-action').addEventListener('close',()=>pending=null);
  $('client-search').oninput=render;$('client-filter').onchange=render;$('client-refresh').onclick=refresh;
  $('client-logout').onclick=async()=>{try{await req('/api/logout',{});}finally{location.replace('/index.html');}};
  (async()=>{try{const me=await req('/api/me');if(me.role!=='client'){location.replace('/ops.html');return;}$('client-account').textContent=me.display_name;$('client-account-avatar').textContent=(me.display_name||'GV').slice(0,2).toUpperCase();$('center-name').textContent=me.client_name||'MIS TÓTEMS';actions=await req('/api/acciones');$('client-main').hidden=false;await refresh();setInterval(refresh,20000);}
  catch(e){const n=$('client-access-error');n.hidden=false;n.textContent='Acceso no disponible. ';const a=el('a','','Volver al acceso');a.href='/index.html';n.append(a);}})();
})();
