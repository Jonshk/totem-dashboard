var ICONS = {
  reiniciar_totem: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/></svg>',
  apagar_totem:    '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/></svg>',
  reiniciar_chrome:'<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8"/></svg>',
  ver_estado:      '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
  ver_ip:          '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  ver_procesos:    '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  ver_disco:       '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/></svg>',
  reiniciar_ssh:   '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
  default:         '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/></svg>'
};

var CLIENTES = [];
var TOTEMS_CACHE = [];
var REDES_CACHE = [];
var ACCIONES_CACHE = [];
var REMOTE_PILOT = false;
function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function mostrarMetodoSSH() {
  var key=document.getElementById('t_auth').value==='key';
  document.getElementById('ssh-key-fields').hidden=!REMOTE_PILOT||!key;
  document.getElementById('pass-label').hidden=REMOTE_PILOT&&key;
  document.getElementById('t_pass').hidden=REMOTE_PILOT&&key;
}

function abrirControlRemoto(id) { window.open("/remote.html?id=" + Number(id), "_blank", "noopener"); }
var editandoTotemId = null;
var clienteAbierto = null;
var clienteEditando = null;
var redEditando = null;
var totemAbierto = null;

function toggleFullscreenOut(btn) {
  var out = btn.closest('.out-toolbar').nextElementSibling;
  var full = out.classList.toggle('out-fullscreen');
  btn.textContent = full ? 'Cerrar pantalla completa' : 'Pantalla completa';
}

function mostrarTab(nombre, btn) {
  if (document.getElementById("admin-panels")) { window.switchOpsView(nombre); return; }
  document.querySelectorAll('.tabpanel').forEach(function(p){ p.classList.remove('active'); });
  document.querySelectorAll('.tabbtn').forEach(function(b){ b.classList.remove('active'); });
  document.getElementById('tab-' + nombre).classList.add('active');
  btn.classList.add('active');
}

async function initAdminPanel() {
  var me = await fetch('/api/me').then(function(r){ return r.ok ? r.json() : null; });
  if (!me || me.role !== 'admin') { if (document.getElementById('admin-panels')) throw Error('Acceso reservado a administradores'); window.location.href = 'index.html'; return; }
  if(!document.getElementById('admin-panels')) ACCIONES_CACHE = await fetch('/api/acciones').then(function(r){ return r.json(); });
  REMOTE_PILOT = await fetch('/api/admin/remote-pilot').then(function(r){return r.ok ? r.json() : {};}).then(function(x){return !!x.enabled;}).catch(function(){return false;});
  if(REMOTE_PILOT && !document.getElementById('admin-panels')) { location.replace('/ops.html'); return; }
  if(REMOTE_PILOT){
    var opsLink=document.getElementById('ops-link'); if(opsLink)opsLink.style.display='inline';
    ['role-label','c_role','ssh-methods','tech-fields'].forEach(function(id){document.getElementById(id).hidden=false;});
    mostrarMetodoSSH();
  }
  await refrescarRedes();
  await refrescarClientes();
  pintarTablaRedes();
  await refrescarTotems();
  await refrescarAjustes();
}

// ================= CLIENTES =================
function toggleFormCliente() {
  var f = document.getElementById('formCliente');
  f.style.display = f.style.display === 'none' ? 'block' : 'none';
}

async function refrescarClientes() {
  CLIENTES = await fetch('/api/admin/clientes').then(function(r){ return r.json(); });
  var opciones = '<option value="">(sin asignar - solo lo ve el admin)</option>' +
    CLIENTES.filter(function(c){return c.role!=='technician';}).map(function(c){ return '<option value="' + c.id + '">' + esc(c.display_name) + ' (' + esc(c.username) + ')</option>'; }).join('');
  document.getElementById('t_owner').innerHTML = opciones;
  document.getElementById('n_owner').innerHTML = opciones;
  document.getElementById('t_technician').innerHTML='<option value="">(sin asignar)</option>'+CLIENTES.filter(function(c){return c.role==='technician';}).map(function(c){return '<option value="'+c.id+'">'+esc(c.display_name)+'</option>';}).join('');
  pintarListaClientes();
}

function pintarListaClientes() {
  var cont = document.getElementById('listaClientes');
  if (CLIENTES.length === 0) {
    cont.innerHTML = '<p class="sub">Todavía no hay usuarios o clientes. Usa "+ Añadir usuario".</p>';
    return;
  }
  cont.innerHTML = CLIENTES.map(function(c) {
    var sus = TOTEMS_CACHE.filter(function(t){ return c.role==='technician'?t.technician_id===c.id:t.owner_client_id===c.id; });
    var abierto = clienteAbierto === c.id;
    var editando = clienteEditando === c.id;
    var filas = sus.length === 0
      ? '<p class="sub">Sin totems asignados.</p>'
      : sus.map(pintarFilaTotem).join('');

    var formEdicion = !editando ? '' :
      '<div style="margin:0 0 14px" onclick="event.stopPropagation()">' +
        '<label>Nombre a mostrar</label><input id="ec_display_' + c.id + '" value="' + esc(c.display_name) + '">' +
        '<label>Usuario (login)</label><input id="ec_user_' + c.id + '" value="' + esc(c.username) + '">' +
        '<label>Nueva contraseña (dejar en blanco para no cambiarla)</label><input id="ec_pass_' + c.id + '" type="password">' +
        '<button onclick="guardarEdicionCliente(' + c.id + ')">Guardar</button> ' +
        '<button class="secondary" onclick="clienteEditando=null; pintarListaClientes()">Cancelar</button>' +
        '<div class="error" id="ec_err_' + c.id + '"></div>' +
      '</div>';

    return '<div class="card glass client-card">' +
      '<div class="client-row" onclick="toggleCliente(' + c.id + ')">' +
        '<div><div class="name">' + esc(c.display_name) + '</div><div class="meta">usuario: ' + esc(c.username) + ' - ' + (c.role==='technician'?'Técnico':'Cliente') + ' - ' + sus.length + ' totem(s)</div></div>' +
        '<div style="display:flex; gap:8px; align-items:center">' +
          '<button class="secondary" onclick="event.stopPropagation(); clienteEditando=(clienteEditando===' + c.id + '?null:' + c.id + '); clienteAbierto=' + c.id + '; pintarListaClientes()">Editar</button>' +
          '<button class="danger" onclick="event.stopPropagation(); borrarCliente(' + c.id + ')">Borrar</button>' +
          '<div style="font-size:18px">' + (abierto ? '\u2212' : '+') + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="client-body ' + (abierto ? 'open' : '') + '">' +
        formEdicion +
        filas +
        (c.role==='technician'?'':'<button class="secondary" style="margin-top:6px" onclick="event.stopPropagation(); nuevoTotemParaCliente(' + c.id + ')">+ Nuevo totem para este cliente</button>') +
      '</div>' +
    '</div>';
  }).join('');
}

async function guardarEdicionCliente(id) {
  var err = document.getElementById('ec_err_' + id); err.textContent = '';
  var body = {
    display_name: document.getElementById('ec_display_' + id).value.trim(),
    username: document.getElementById('ec_user_' + id).value.trim(),
    password: document.getElementById('ec_pass_' + id).value
  };
  var r = await fetch('/api/admin/clientes/' + id, {
    method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
  });
  var data = await r.json();
  if (!r.ok) { err.textContent = data.error; return; }
  clienteEditando = null;
  await refrescarClientes();
}

async function borrarCliente(id) {
  var ok = await confirmModal('Borrar este cliente? Sus totems quedaran sin asignar (no se borran).', { titulo: 'Borrar cliente', aceptar: 'Borrar' });
  if (!ok) return;
  await fetch('/api/admin/clientes/' + id, { method: 'DELETE' });
  await refrescarClientes();
  await refrescarTotems();
}

function pintarFilaTotem(t) {
  if(document.getElementById('admin-panels')) return '<div class="totem-row"><div class="totem-row-head"><div><div class="tname">'+esc(t.name)+'</div><div class="tmeta">'+esc(t.zerotier_ip)+'</div></div><button class="secondary" onclick="event.stopPropagation(); irAEditarTotem('+Number(t.id)+')">Editar equipo</button></div></div>';
  var abierto = totemAbierto === t.id;
  return '<div class="totem-row">' +
    '<div class="totem-row-head" onclick="event.stopPropagation(); toggleTotemComandos(' + t.id + ')">' +
      '<div style="display:flex; align-items:center; gap:10px">' +
        '<div class="totem-icon-badge small"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg></div>' +
        '<div><div class="tname">' + esc(t.name) + '</div><div class="tmeta">' + esc(t.zerotier_ip) + '</div></div>' +
      '</div>' +
      '<div style="display:flex; gap:10px; align-items:center">' +
        '<div class="status" style="padding:3px 9px"><span class="dot" id="dot-' + t.id + '"></span> <span id="txt-' + t.id + '" style="font-size:12px">comprobando...</span></div>' +
        '<button class="icon-btn" title="Comprobar ahora" onclick="event.stopPropagation(); comprobarEstadoMini(' + t.id + ')"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/></svg></button>' +
        (REMOTE_PILOT ? '<button onclick="event.stopPropagation(); abrirControlRemoto(' + t.id + ')">Control remoto</button>' : '') +
        '<button class="secondary" onclick="event.stopPropagation(); irAEditarTotem(' + t.id + ')">Editar</button>' +
      '</div>' +
    '</div>' +
    '<div class="totem-row-body ' + (abierto ? 'open' : '') + '" id="cmds-' + t.id + '"></div>' +
  '</div>';
}

async function toggleTotemComandos(id) {
  if (totemAbierto === id) { totemAbierto = null; pintarListaClientes(); return; }
  totemAbierto = id;
  pintarListaClientes();
  var body = document.getElementById('cmds-' + id);
  if (!body) return;
  body.innerHTML = '<div class="action-grid"></div>' +
    '<div class="out-toolbar"><button class="secondary" onclick="toggleFullscreenOut(this)">Pantalla completa</button></div>' +
    '<div class="out-banner"></div>' +
    '<div class="out"></div>';
  var grid = body.querySelector('.action-grid');
  ACCIONES_CACHE.forEach(function(a) {
    var btn = document.createElement('div');
    btn.className = 'action-btn' + (a.destructive ? ' destructive' : '');
    btn.innerHTML = (ICONS[a.key] || ICONS.default) + '<span>' + a.label + '</span><span class="action-led"></span>';
    btn.onclick = async function() {
      if (a.destructive) {
        var ok = await confirmModal(
          'Vas a ejecutar "' + a.label + '" sobre este totem.\nSi esta en produccion, el comando lo interrumpira momentaneamente.',
          { titulo: 'Confirmar accion', aceptar: a.label }
        );
        if (!ok) return;
      }
      ejecutarComandoAdmin(id, a.key, btn, body.querySelector('.out'));
    };
    grid.appendChild(btn);
  });
  comprobarEstadoMini(id);
}

async function comprobarEstadoMini(id) {
  var dot = document.getElementById('dot-' + id);
  var txt = document.getElementById('txt-' + id);
  if (!dot) return;
  try {
    var r = await fetch('/api/totems/' + id + '/status').then(function(r){ return r.json(); });
    dot.className = 'dot ' + (r.online ? 'on' : 'off');
    if (txt) txt.textContent = r.online ? 'En linea' : 'Sin conexion';
  } catch (e) {
    dot.className = 'dot off';
    if (txt) txt.textContent = 'Sin conexion';
  }
}

async function ejecutarComandoAdmin(id, accionKey, btn, out) {
  btn.classList.add('disabled');
  var led = btn.querySelector('.action-led');
  if (led) led.className = 'action-led pending';
  var banner = out.previousElementSibling;      // .out-banner
  var toolbar = banner.previousElementSibling;   // .out-toolbar
  toolbar.style.display = 'flex';
  out.style.display = 'block';
  banner.style.display = 'none';
  out.textContent = 'Enviando comando...';
  try {
    var r = await fetch('/api/totems/' + id + '/accion', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ accion: accionKey, confirmed:true })
    });
    var data = await r.json();
    banner.style.display = 'flex';
    if (!r.ok) {
      banner.className = 'out-banner fail';
      banner.textContent = '\u2717 Error al ejecutar el comando';
      out.textContent = data.error;
      if (led) led.className = 'action-led fail';
    } else {
      banner.className = 'out-banner success';
      banner.textContent = '\u2713 Comando ejecutado correctamente';
      out.textContent = (data.stdout || '(sin salida)') + (data.stderr ? '\n' + data.stderr : '');
      if (led) led.className = 'action-led ok';
    }
  } catch (e) {
    banner.style.display = 'flex';
    banner.className = 'out-banner fail';
    banner.textContent = '\u2717 Error de red';
    out.textContent = e.message;
    if (led) led.className = 'action-led fail';
  }
  btn.classList.remove('disabled');
  comprobarEstadoMini(id);
}

function toggleCliente(id) {
  clienteAbierto = clienteAbierto === id ? null : id;
  totemAbierto = null;
  pintarListaClientes();
}

function irAEditarTotem(id) {
  mostrarTab('totems', document.querySelectorAll('.tabbtn')[1]);
  editarTotem(id);
}

function nuevoTotemParaCliente(clienteId) {
  mostrarTab('totems', document.querySelectorAll('.tabbtn')[1]);
  cancelarEdicionTotem();
  document.getElementById('t_owner').value = clienteId;
}

async function crearCliente() {
  var err = document.getElementById('c_err'); err.textContent = '';
  var body = {
    display_name: document.getElementById('c_display').value.trim(),
    username: document.getElementById('c_user').value.trim(),
    password: document.getElementById('c_pass').value,
    role: REMOTE_PILOT ? document.getElementById('c_role').value : 'client'
  };
  var r = await fetch('/api/admin/clientes', {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
  });
  var data = await r.json();
  if (!r.ok) { err.textContent = data.error; return; }
  document.getElementById('c_display').value = '';
  document.getElementById('c_user').value = '';
  document.getElementById('c_pass').value = '';
  document.getElementById('formCliente').style.display = 'none';
  await refrescarClientes();
}

// ================= TOTEMS =================
async function refrescarTotems() {
  TOTEMS_CACHE = await fetch('/api/totems').then(function(r){ return r.json(); });
  var tabla = document.getElementById('tabla_totems');
  tabla.innerHTML = '<tr><th>Nombre</th><th>Ubicacion</th><th>IP</th><th>Red</th><th>Cliente</th><th></th></tr>' +
    TOTEMS_CACHE.map(function(t) {
      var cliente = CLIENTES.find(function(c){ return c.id === t.owner_client_id; });
      var red = REDES_CACHE.find(function(n){ return n.zt_network_id === t.zt_network_id; });
      return '<tr><td>' + esc(t.name) + '</td><td>' + esc(t.location||'') + '</td><td>' + esc(t.zerotier_ip) + '</td>' +
        '<td>' + esc(red ? red.name : '-') + '</td><td>' + esc(cliente ? cliente.display_name : '-') + '</td>' +
        '<td>' + (REMOTE_PILOT && !document.getElementById('admin-panels') ? '<button onclick="abrirControlRemoto(' + t.id + ')">Control remoto</button> ' : '') + '<button class="secondary" onclick="editarTotem(' + t.id + ')">Editar</button> ' +
        '<button class="danger" onclick="borrarTotem(' + t.id + ')">Borrar</button></td></tr>';
    }).join('');
  pintarListaClientes();
  if(document.getElementById('admin-panels')) document.dispatchEvent(new Event('gvam:inventory-changed'));
  else comprobarTodosLosEstados();
}

function comprobarTodosLosEstados() {
  TOTEMS_CACHE.forEach(function(t) { comprobarEstadoMini(t.id); });
}

function editarTotem(id) {
  var t = TOTEMS_CACHE.find(function(x){ return x.id === id; });
  if (!t) return;
  editandoTotemId = id;
  document.getElementById('t_titulo').textContent = 'Editando: ' + t.name;
  document.getElementById('t_name').value = t.name;
  document.getElementById('t_loc').value = t.location || '';
  document.getElementById('t_ip').value = t.zerotier_ip;
  document.getElementById('t_user').value = t.ssh_user || 'Admin';
  document.getElementById('t_pass').value = '';
  document.getElementById('t_pass_hint').style.display = 'inline';
  document.getElementById('t_owner').value = t.owner_client_id || '';
  document.getElementById('t_network').value = t.zt_network_id || '';
  document.getElementById('t_auth').value=t.ssh_auth_method||'password';
  document.getElementById('t_key').value='';
  document.getElementById('t_key_pass').value='';
  document.getElementById('t_technician').value=t.technician_id||'';
  mostrarMetodoSSH();
  document.getElementById('t_submit').textContent = 'Guardar cambios';
  document.getElementById('t_cancelar').style.display = 'inline-block';
}

function cancelarEdicionTotem() {
  editandoTotemId = null;
  document.getElementById('t_titulo').textContent = 'Nuevo totem';
  document.getElementById('t_name').value = '';
  document.getElementById('t_loc').value = '';
  document.getElementById('t_ip').value = '';
  document.getElementById('t_user').value = 'Admin';
  document.getElementById('t_pass').value = '';
  document.getElementById('t_pass_hint').style.display = 'none';
  document.getElementById('t_owner').value = '';
  document.getElementById('t_network').value = '';
  document.getElementById('t_auth').value='password';
  document.getElementById('t_key').value='';
  document.getElementById('t_key_pass').value='';
  document.getElementById('t_technician').value='';
  mostrarMetodoSSH();
  document.getElementById('t_submit').textContent = 'Crear totem';
  document.getElementById('t_cancelar').style.display = 'none';
  document.getElementById('t_err').textContent = '';
}

async function guardarTotem() {
  var err = document.getElementById('t_err'); err.textContent = '';
  var ip = document.getElementById('t_ip').value.trim();
  var red = document.getElementById('t_network').value;
  if (!ip) { err.textContent = 'La IP de ZeroTier es obligatoria'; return; }
  if (!red) { err.textContent = 'Debes elegir la red de ZeroTier a la que pertenece'; return; }

  var body = {
    name: document.getElementById('t_name').value.trim(),
    location: document.getElementById('t_loc').value.trim(),
    zerotier_ip: ip,
    ssh_user: document.getElementById('t_user').value.trim() || 'Admin',
    ssh_password: document.getElementById('t_pass').value,
    owner_client_id: document.getElementById('t_owner').value || null,
    zt_network_id: red,
    ssh_auth_method: REMOTE_PILOT ? document.getElementById('t_auth').value : 'password',
    ssh_key_path: REMOTE_PILOT ? document.getElementById('t_key').value.trim() : '',
    ssh_key_passphrase: REMOTE_PILOT ? document.getElementById('t_key_pass').value : '',
    technician_id: REMOTE_PILOT ? document.getElementById('t_technician').value || null : null
  };
  var r;
  if (editandoTotemId) {
    r = await fetch('/api/admin/totems/' + editandoTotemId, {
      method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
    });
  } else {
    if (body.ssh_auth_method==='password' && !body.ssh_password) { err.textContent = 'La contraseña SSH es obligatoria para un totem nuevo'; return; }
    if(body.ssh_auth_method==='key'&&!body.ssh_key_path){err.textContent='Indica la ruta de clave privada';return;}
    r = await fetch('/api/admin/totems', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
    });
  }
  var data = await r.json();
  if (!r.ok) { err.textContent = data.error; return; }
  cancelarEdicionTotem();
  await refrescarTotems();
}

async function borrarTotem(id) {
  var ok = await confirmModal('Borrar este totem del panel?', { titulo: 'Borrar totem', aceptar: 'Borrar' });
  if (!ok) return;
  await fetch('/api/admin/totems/' + id, { method: 'DELETE' });
  await refrescarTotems();
}

// ================= REDES =================
async function refrescarRedes() {
  REDES_CACHE = await fetch('/api/admin/networks').then(function(r){ return r.json(); });
  var sel = document.getElementById('t_network');
  sel.innerHTML = '<option value="">-- elige una red --</option>' +
    REDES_CACHE.map(function(n){ return '<option value="' + esc(n.zt_network_id) + '">' + esc(n.name) + '</option>'; }).join('');
  pintarTablaRedes();
}

function pintarTablaRedes() {
  var tabla = document.getElementById('tabla_redes');
  var filas = REDES_CACHE.map(function(n) {
    if (redEditando === n.id) {
      var opciones = '<option value="">(admin)</option>' +
        CLIENTES.filter(function(c){return c.role!=='technician';}).map(function(c){ return '<option value="' + c.id + '"' + (n.owner_client_id === c.id ? ' selected' : '') + '>' + esc(c.display_name) + '</option>'; }).join('');
      return '<tr><td colspan="4" style="padding:14px">' +
        '<label>Nombre</label><input id="en_name_' + n.id + '" value="' + esc(n.name) + '">' +
        '<label>Network ID</label><input id="en_id_' + n.id + '" value="' + esc(n.zt_network_id) + '">' +
        '<label>Cliente</label><select id="en_owner_' + n.id + '">' + opciones + '</select>' +
        '<button onclick="guardarEdicionRed(' + n.id + ')">Guardar</button> ' +
        '<button class="secondary" onclick="redEditando=null; pintarTablaRedes()">Cancelar</button>' +
        '<div class="error" id="en_err_' + n.id + '"></div>' +
      '</td></tr>';
    }
    return '<tr><td>' + esc(n.name) + '</td><td>' + esc(n.zt_network_id) + '</td><td>' + (n.owner_client_id == null ? '(admin)' : n.owner_client_id) + '</td>' +
      '<td><button onclick="sincronizarRed(' + n.id + ', this)">Sincronizar</button> ' +
      '<button class="secondary" onclick="redEditando=' + n.id + '; pintarTablaRedes()">Editar</button> ' +
      '<button class="danger" onclick="borrarRed(' + n.id + ')">Borrar</button></td></tr>';
  }).join('');
  tabla.innerHTML = '<tr><th>Nombre</th><th>Network ID</th><th>Cliente</th><th></th></tr>' + filas;
}

async function guardarEdicionRed(id) {
  var err = document.getElementById('en_err_' + id); err.textContent = '';
  var body = {
    name: document.getElementById('en_name_' + id).value.trim(),
    zt_network_id: document.getElementById('en_id_' + id).value.trim(),
    owner_client_id: document.getElementById('en_owner_' + id).value || null
  };
  var r = await fetch('/api/admin/networks/' + id, {
    method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
  });
  var data = await r.json();
  if (!r.ok) { err.textContent = data.error; return; }
  redEditando = null;
  await refrescarRedes();
  await refrescarTotems();
}

async function crearRed() {
  var err = document.getElementById('n_err'); err.textContent = '';
  var body = {
    name: document.getElementById('n_name').value.trim(),
    zt_network_id: document.getElementById('n_id').value.trim(),
    owner_client_id: document.getElementById('n_owner').value || null
  };
  var r = await fetch('/api/admin/networks', {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
  });
  var data = await r.json();
  if (!r.ok) { err.textContent = data.error; return; }
  document.getElementById('n_name').value = '';
  document.getElementById('n_id').value = '';
  await refrescarRedes();
}

async function sincronizarRed(id, btn) {
  var original = btn.textContent;
  btn.disabled = true; btn.textContent = 'Sincronizando...';
  var r = await fetch('/api/admin/networks/' + id + '/sync', { method: 'POST' });
  var data = await r.json();
  btn.disabled = false; btn.textContent = original;
  if (!r.ok) { alert('Error: ' + data.error); return; }
  alert('Listo: ' + data.creados + ' totems nuevos, ' + data.actualizados + ' actualizados (de ' + data.total + ' en la red).');
  await refrescarTotems();
}

async function borrarRed(id) {
  var ok = await confirmModal('Quitar esta red? (no borra los totems ya creados)', { titulo: 'Quitar red', aceptar: 'Quitar', peligroso: false });
  if (!ok) return;
  await fetch('/api/admin/networks/' + id, { method: 'DELETE' });
  await refrescarRedes();
}

// ================= AJUSTES =================
async function cambiarMiPassword() {
  var err = document.getElementById('mp_err'); err.textContent = '';
  var status = document.getElementById('mp_status'); status.textContent = '';
  var body = {
    current_password: document.getElementById('mp_actual').value,
    new_password: document.getElementById('mp_nueva').value
  };
  var r = await fetch('/api/me/password', {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
  });
  var data = await r.json();
  if (!r.ok) { err.textContent = data.error; return; }
  document.getElementById('mp_actual').value = '';
  document.getElementById('mp_nueva').value = '';
  status.textContent = 'Contraseña actualizada correctamente.';
}

async function refrescarAjustes() {
  var s = await fetch('/api/admin/settings').then(function(r){ return r.json(); });
  document.getElementById('s_user').value = s.default_ssh_user || 'Admin';
  document.getElementById('s_status').textContent =
    (s.zt_api_token_set ? 'Token: guardado. ' : 'Token: sin configurar. ') +
    (s.default_ssh_password_set ? 'Clave SSH: guardada.' : 'Clave SSH: sin configurar.');
}

async function guardarAjustes() {
  var err = document.getElementById('s_err'); err.textContent = '';
  var body = {
    zt_api_token: document.getElementById('s_token').value,
    default_ssh_user: document.getElementById('s_user').value.trim(),
    default_ssh_password: document.getElementById('s_pass').value
  };
  var r = await fetch('/api/admin/settings', {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
  });
  if (!r.ok) { err.textContent = 'No se pudo guardar'; return; }
  document.getElementById('s_token').value = '';
  document.getElementById('s_pass').value = '';
  await refrescarAjustes();
}

async function logout() {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = 'index.html';
}

if (!document.getElementById('admin-panels')) { initAdminPanel(); setInterval(comprobarTodosLosEstados, 10000); }
