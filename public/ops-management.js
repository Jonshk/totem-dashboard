'use strict';
(function(){
  const $=id=>document.getElementById(id);
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n};
  const button=(label,fn,cls='secondary')=>{const b=el('button',cls,label);b.type='button';b.onclick=fn;return b};
  const endpoints={clientes:'/api/admin/clients',totems:'/api/admin/totems',usuarios:'/api/admin/users',redes:'/api/admin/networks'};
  const titles={clientes:'Clientes',totems:'Tótems',usuarios:'Usuarios',redes:'Redes',ajustes:'Ajustes'};
  const singular={clientes:'cliente',totems:'tótem',usuarios:'usuario',redes:'red'};
  const details={clientes:'Centros, museos y ayuntamientos',totems:'Inventario de dispositivos',usuarios:'Cuentas de acceso y permisos',redes:'Redes ZeroTier'};
  let data={clientes:[],totems:[],usuarios:[],redes:[]},view='clientes',busy=false,ready=false,query='';
  async function req(url,method='GET',body){const r=await fetch(url,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),credentials:'same-origin',cache:'no-store'});let d;try{d=await r.json()}catch{throw Error('Respuesta inválida ('+r.status+')');}if(!r.ok||d?.ok===false)throw Error(d?.error||('Error '+r.status));return d;}
  function message(text,error=false){const n=$('management-status');if(!n)return;n.hidden=!text;n.textContent=text||'';n.classList.toggle('error',error);}
  const clientName=id=>data.clientes.find(c=>String(c.id)===String(id))?.name||'Sin asignar';
  const networkName=id=>data.redes.find(c=>c.zt_network_id===id)?.name||'Sin red';
  const roleName=role=>({admin:'Administrador',client:'Cliente',technician:'Técnico'})[role]||role;
  const labelOf=(key,item)=>key==='usuarios'?item.display_name:item.name;
  async function refresh(){const [clientes,totems,usuarios,redes]=await Promise.all([req(endpoints.clientes),req('/api/totems'),req(endpoints.usuarios),req(endpoints.redes)]);data={clientes,totems,usuarios,redes};}
  function line(text,sub){const box=el('div','entity-name');box.append(el('strong','',text));if(sub)box.append(el('small','',sub));return box;}
  const chip=(s)=>el('span','mg-chip',s);
  function openView(key){if(!ready||!titles[key])return;view=key;query='';render();}
  function makeInput(form,key,label,value='',opts={}){
    const wrapper=el('label','mg-field'+(opts.full?' full':''),label);
    let input;
    if(opts.options){input=el('select');for(const opt of opts.options){const n=el('option','',opt.label);n.value=String(opt.value??'');input.append(n)}}
    else{input=el('input');input.type=opts.type||'text';if(opts.placeholder)input.placeholder=opts.placeholder;if(opts.type==='password')input.autocomplete='new-password';if(opts.pattern)input.pattern=opts.pattern;}
    input.name=key;input.value=String(value??'');input.required=!!opts.required;wrapper.append(input);form.append(wrapper);return input;
  }
  const opts=(arr,value,label)=>arr.map(a=>({value:a[value],label:a[label]}));
  const blank=label=>({value:'',label});
  const orgOpts=()=>[blank('Sin asignar (solo administrador)'),...opts(data.clientes,'id','name')];
  const techOpts=()=>[blank('Sin asignar'),...opts(data.usuarios.filter(u=>u.role==='technician'),'id','display_name')];
  function modal(key,item=null,preset={}){
    if(busy)return;const d=$('mg-dialog');if(d.open)return;
    $('mg-title').textContent=(item?'Editar ':key==='redes'?'Nueva ':'Nuevo ')+singular[key];
    const form=$('mg-fields');form.replaceChildren();const source=item||preset;
    const field=(k,l,o={})=>makeInput(form,k,l,source[k]??o.default??'',o);
    if(key==='clientes'){field('name','Nombre del cliente',{required:true,full:true,placeholder:'Ej. Ayuntamiento de Ponferrada'});field('location','Ubicación',{full:true,placeholder:'Ciudad o localidad'});}
    if(key==='usuarios'){
      field('display_name','Nombre y apellidos',{required:true,full:true});field('username','Usuario de acceso',{required:true});field('password',item?'Nueva contraseña (opcional)':'Contraseña',{required:!item,type:'password'});
      const role=field('role','Rol',{default:'client',options:[{value:'client',label:'Cliente (solo los tótems de su centro)'},{value:'technician',label:'Técnico (equipos asignados)'}]});
      const client=field('client_id','Cliente / centro',{options:[blank('Seleccionar cliente'),...opts(data.clientes,'id','name')]});
      const toggle=()=>{client.parentElement.hidden=role.value!=='client';client.required=role.value==='client';if(role.value!=='client')client.value='';};role.onchange=toggle;toggle();
    }
    if(key==='totems'){
      field('name','Nombre del tótem',{required:true,full:true});field('location','Ubicación');
      field('owner_client_id','Cliente',{options:orgOpts()});
      field('zerotier_ip','IP ZeroTier',{required:true,placeholder:'10.x.x.x'});
      field('zt_network_id','Red ZeroTier',{required:true,options:[blank('Seleccionar red'),...opts(data.redes,'zt_network_id','name')]});
      field('ssh_user','Usuario SSH',{required:true,default:'Admin'});
      field('ssh_port','Puerto SSH',{default:'22',type:'number',required:true});
      const method=field('ssh_auth_method','Método de acceso SSH',{default:'password',options:[{value:'password',label:'Contraseña SSH'},{value:'key',label:'Clave privada local'}]});
      const pass=field('ssh_password',item?'Contraseña SSH (vacío conserva la actual)':'Contraseña SSH',{type:'password'});
      const path=field('ssh_key_path','Ruta de clave privada dentro de .ssh',{full:true,placeholder:'C:\\Users\\usuario\\.ssh\\id_ed25519'});
      const phrase=field('ssh_key_passphrase','Frase de paso (opcional)',{type:'password'});
      field('technician_id','Técnico asignado',{options:techOpts()});
      const toggle=()=>{const key=method.value==='key';pass.parentElement.hidden=key;pass.required=!key&&(!item||item.ssh_auth_method!=='password');path.parentElement.hidden=!key;path.required=key&&(!item||item.ssh_auth_method!=='key');phrase.parentElement.hidden=!key;};method.onchange=toggle;toggle();
    }
    if(key==='redes'){
      field('name','Nombre de la red',{required:true,full:true});field('zt_network_id','Network ID (16 caracteres hexadecimales)',{required:true,pattern:'[A-Fa-f0-9]{16}'});field('owner_client_id','Cliente',{options:orgOpts()});
    }
    const error=$('mg-error');error.hidden=true;error.textContent='';
    $('mg-save').textContent=item?'Guardar cambios':'Crear '+singular[key];
    $('mg-form').onsubmit=async e=>{e.preventDefault();if(busy)return;const body=Object.fromEntries(new FormData($('mg-form')).entries());busy=true;$('mg-save').disabled=true;error.hidden=true;
      try{await req(endpoints[key]+(item?'/'+encodeURIComponent(item.id):''),item?'PUT':'POST',body);d.close();form.replaceChildren();await refresh();render();message(item?'Cambios guardados.':'Registro creado.');document.dispatchEvent(new Event('gvam:inventory-changed'));}
      catch(err){error.textContent=err.message;error.hidden=false;if(!d.open){message(err.message,true);}}
      finally{busy=false;$('mg-save').disabled=false;for(const input of form.querySelectorAll('input[type=password]'))input.value='';}};
    d.showModal();
  }
  async function remove(key,item){if(busy||!confirm('¿Eliminar '+labelOf(key,item)+'?'))return;busy=true;try{await req(endpoints[key]+'/'+encodeURIComponent(item.id),'DELETE');await refresh();render();message('Registro eliminado.');document.dispatchEvent(new Event('gvam:inventory-changed'));}catch(e){message(e.message,true);}finally{busy=false;}}
  async function sync(item){if(busy||!confirm('¿Sincronizar los miembros autorizados de '+item.name+'?'))return;busy=true;message('Sincronizando…');try{const r=await req(endpoints.redes+'/'+item.id+'/sync','POST',{});await refresh();render();message('Sincronización: '+r.creados+' nuevos y '+r.actualizados+' actualizados.');document.dispatchEvent(new Event('gvam:inventory-changed'));}catch(e){message(e.message,true);}finally{busy=false;}}
  function table(key,entries){
    const wrap=el('div','mg-table-wrap'),t=el('table','mg-table'),thead=el('thead'),hr=el('tr');
    const cols={clientes:['Cliente','Tótems','Usuarios','Redes','Acciones'],totems:['Dispositivo','Cliente','Red','Acceso SSH','Acciones'],usuarios:['Usuario','Rol','Cliente','Asignación','Acciones'],redes:['Red','Network ID','Cliente','Tótems','Acciones']}[key];
    cols.forEach(c=>hr.append(el('th','',c)));thead.append(hr);t.append(thead);const tbody=el('tbody');
    for(const item of entries){const tr=el('tr');let cells;
      if(key==='clientes')cells=[line(item.name,item.location),chip(item.totem_count),chip(item.user_count),chip(item.network_count)];
      if(key==='totems')cells=[line(item.name,[item.location,item.zerotier_ip].filter(Boolean).join(' · ')),clientName(item.owner_client_id),networkName(item.zt_network_id),line(item.ssh_user+':'+item.ssh_port,item.ssh_auth_method==='key'?'Clave privada':'Contraseña')];
      if(key==='usuarios')cells=[line(item.display_name,item.username),chip(roleName(item.role)),item.role==='client'?clientName(item.client_id):'—',item.role==='technician'?item.assigned_count+' tótems':item.role==='admin'?'Todos los tótems':'Cliente'];
      if(key==='redes')cells=[line(item.name),item.zt_network_id,clientName(item.owner_client_id),chip(data.totems.filter(t=>t.zt_network_id===item.zt_network_id).length)];
      cells.forEach(c=>{const td=el('td');if(typeof c==='object')td.append(c);else td.textContent=String(c??'—');tr.append(td);});
      const actionCell=el('td');const actions=el('div','mg-actions');actionCell.append(actions);
      if(key==='clientes')actions.append(button('+ Tótem',()=>{window.switchOpsView('totems');modal('totems',null,{owner_client_id:item.id});}),button('+ Usuario',()=>{window.switchOpsView('usuarios');modal('usuarios',null,{client_id:item.id,role:'client'});}));
      if(key==='redes')actions.append(button('Sincronizar',()=>sync(item)));
      if(!(key==='usuarios'&&item.role==='admin'))actions.append(button('Editar',()=>modal(key,item)),button('Eliminar',()=>remove(key,item),'mg-delete'));
      else actions.append(button('Mi contraseña',()=>window.switchOpsView('ajustes')));
      tr.append(actionCell);tbody.append(tr);
    }
    t.append(tbody);wrap.append(t);return wrap;
  }
  async function settings(container){
    const grid=el('div','mg-settings');container.append(grid);
    const card=(title)=>{const c=el('form','mg-card');c.append(el('h3','',title));grid.append(c);return c;};
    const p=card('Mi contraseña');makeInput(p,'current_password','Contraseña actual','',{type:'password',required:true});makeInput(p,'new_password','Nueva contraseña','',{type:'password',required:true});const pb=el('button','','Cambiar contraseña');pb.type='submit';p.append(pb);
    p.onsubmit=async e=>{e.preventDefault();try{await req('/api/me/password','POST',Object.fromEntries(new FormData(p)));p.reset();message('Contraseña actualizada.');}catch(e){message(e.message,true);}};
    const s=card('Configuración de ZeroTier');const info=el('p','mg-muted','Cargando configuración…');s.append(info);
    makeInput(s,'zt_api_token','Token API (vacío conserva el actual)','',{type:'password'});const user=makeInput(s,'default_ssh_user','Usuario SSH por defecto','Admin');makeInput(s,'default_ssh_password','Contraseña SSH por defecto (opcional)','',{type:'password'});const sb=el('button','','Guardar ajustes');sb.type='submit';s.append(sb);
    function apply(x){info.textContent=(x.zt_api_token_set?'Token configurado':'Sin token')+' · '+(x.default_ssh_password_set?'Clave SSH configurada':'Sin clave SSH por defecto');user.value=x.default_ssh_user||'Admin';}
    try{apply(await req('/api/admin/settings'));}catch(e){info.textContent=e.message;}
    s.onsubmit=async e=>{e.preventDefault();try{await req('/api/admin/settings','POST',Object.fromEntries(new FormData(s)));s.reset();apply(await req('/api/admin/settings'));message('Ajustes guardados.');}catch(e){message(e.message,true);}};
  }
  function render(){
    const root=$('admin-panels');root.replaceChildren();
    const status=el('div','notice');status.id='management-status';status.hidden=true;status.setAttribute('role','status');root.append(status);
    if(view==='ajustes'){settings(root);return;}
    const summary=el('div','mg-heading'),heading=el('div');heading.append(el('div','mg-eyebrow',titles[view]+' · TODA LA EMPRESA'));
    const stat=el('div','mg-stat');stat.append(el('strong','',data[view].length),el('span','',titles[view].toLowerCase()));heading.append(stat);summary.append(heading);
    const chips=el('div','mg-summary-chips');
    if(view==='clientes'){chips.append(chip(data.totems.length+' tótems'),chip(data.usuarios.filter(u=>u.role==='client').length+' usuarios de clientes'),chip(data.clientes.filter(c=>!c.totem_count).length+' sin tótems'));}
    if(view==='totems'){chips.append(chip(data.totems.filter(t=>t.owner_client_id!=null).length+' asignados'),chip(data.totems.filter(t=>t.owner_client_id==null).length+' sin asignar'));}
    if(view==='usuarios'){chips.append(chip(data.usuarios.filter(u=>u.role==='client').length+' de clientes'),chip(data.usuarios.filter(u=>u.role==='technician').length+' técnicos'));}
    if(view==='redes')chips.append(chip(data.totems.length+' tótems'));
    summary.append(chips);root.append(summary);
    const card=el('div','mg-list-card'),tools=el('div','mg-list-tools'),search=el('input');search.type='search';search.placeholder='Buscar '+titles[view].toLowerCase()+'…';search.value=query;search.setAttribute('aria-label','Buscar '+titles[view]);tools.append(search,button('+ Crear '+singular[view],()=>modal(view),''));
    card.append(tools);const filter=el('div','mg-filterbar'),count=el('span');filter.append(el('span','','LISTADO'),count);card.append(filter);
    const list=el('div');card.append(list);root.append(card);
    function paint(){const q=query.trim().toLowerCase();const rows=data[view].filter(item=>[item.name,item.display_name,item.username,item.location,item.zerotier_ip,item.zt_network_id,clientName(item.owner_client_id||item.client_id)].join(' ').toLowerCase().includes(q));list.replaceChildren();count.textContent='Mostrando '+rows.length+' de '+data[view].length;
      if(rows.length)list.append(table(view,rows));else{const empty=el('div','mg-empty');empty.append(el('strong','',q?'No se encontraron resultados':'Todavía no hay '+titles[view].toLowerCase()),el('p','',q?'Prueba otra búsqueda.':'Crea el primer registro para empezar.'));if(!q)empty.append(button((view==='redes'?'+ Nueva ':'+ Nuevo ')+singular[view],()=>modal(view),''));list.append(empty);}}
    search.oninput=()=>{query=search.value;paint()};paint();
  }
  async function init(){await refresh();ready=true;$('mg-close').onclick=()=>$('mg-dialog').close();$('mg-cancel').onclick=()=>$('mg-dialog').close();$('mg-dialog').addEventListener('close',()=>$('mg-fields').replaceChildren());}
  window.GTotemsManagement={init,openView,newTotem:()=>modal('totems'),editTotem:id=>{const item=data.totems.find(t=>String(t.id)===String(id));if(item)modal('totems',item);}};
})();
