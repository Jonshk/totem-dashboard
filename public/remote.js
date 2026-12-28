import RFB from '/vendor/novnc/core/rfb.js';

const $=id=>document.getElementById(id);
const id=new URLSearchParams(location.search).get('id');
let rfb=null, password='', info=null, timer=null, stopped=true, reached=false, retries=0, generation=0, live=false;
function status(msg,kind=''){ $('status').textContent=msg; $('status').className=kind; }
function controls(){
  $('connect').disabled=!info?.knownHost || !stopped;
  $('disconnect').disabled=stopped;
  $('cad').disabled=!live || $('readonly').checked;
}
function failed(msg){
  stopped=true; password=''; live=false; clearTimeout(timer);
  $('credentials').hidden=true;$('password').value='';
  status(msg,'error');controls();
}
function cancel(){
  stopped=true; generation++; clearTimeout(timer); timer=null;
  $('credentials').hidden=true;$('password').value=''; password=''; live=false;
  if(rfb){try{rfb.disconnect()}catch{}rfb=null;}
  $('placeholder').hidden=false;
  status('Desconectado');controls();
}
function schedule(){
  if(stopped || !$('auto').checked || !reached || retries>=8){
    failed('Conexión cerrada');return;
  }
  ++retries;
  const delay=Math.min(30000, 3000*retries);
  status('Reconectando en '+Math.round(delay/1000)+' s · '+retries+'/8');
  timer=setTimeout(()=>open(),delay);
}
function open(){
  if(stopped || !info?.knownHost)return; timer=null;
  const current=++generation;
  if(rfb){try{rfb.disconnect()}catch{}}
  $('placeholder').hidden=true;
  const url=(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws/admin/remote/'+id;
  status('Abriendo túnel SSH…');
  let client;
  try {
    client=new RFB($('screen'),url,password?{credentials:{password}}:{});
    rfb=client;client.scaleViewport=true;client.resizeSession=false;client.viewOnly=$('readonly').checked;
  }catch{failed('No fue posible iniciar el visor');return;}
  client.addEventListener('connect',()=>{
    if(current!==generation)return;
    reached=true; retries=0;live=true;
    $('credentials').hidden=true;status('Conectado','live');controls();
  });
  client.addEventListener('credentialsrequired',()=>{
    if(current!==generation || stopped)return;
    // The password is not logged, saved in the URL or stored on disk.
    if(password){client.sendCredentials({password});return;}
    status('Introduce la contraseña VNC');
    $('credentials').hidden=false;$('password').focus();
  });
  client.addEventListener('securityfailure',()=>{
    if(current!==generation)return;
    failed('Autenticación VNC rechazada');
  });
  client.addEventListener('disconnect',e=>{
    if(current!==generation)return;
    rfb=null;live=false;controls();
    $('placeholder').hidden=false;$('credentials').hidden=true;
    if(stopped)return;
    if(e.detail.clean){failed('Sesión finalizada');return;}
    if(!reached){failed('No se pudo abrir la conexión SSH/VNC');return;}
    schedule();
  });
}
$('connect').addEventListener('click',()=>{stopped=false;reached=false;retries=0;controls();open();});
$('disconnect').addEventListener('click',cancel);
$('cancel').addEventListener('click',cancel);
$('readonly').addEventListener('change',()=>{if(rfb)rfb.viewOnly=$('readonly').checked;controls()});
$('auto').addEventListener('change',()=>{if(!$('auto').checked && timer){clearTimeout(timer);timer=null;if(!live)failed('Reconexión cancelada')}});
$('cad').addEventListener('click',()=>{if(live && !$('readonly').checked && rfb && confirm('Enviar Ctrl+Alt+Supr al tótem?'))rfb.sendCtrlAltDel()});
$('fullscreen').addEventListener('click',()=>{if(document.fullscreenElement)document.exitFullscreen();else $('screen').requestFullscreen().catch(()=>status('Pantalla completa no disponible'))});
$('credentials').addEventListener('submit',e=>{e.preventDefault();if(!rfb || stopped)return;password=$('password').value;$('password').value='';$('credentials').hidden=true;rfb.sendCredentials({password})});
addEventListener('pagehide',cancel);
async function init(){
  try{
    const me=await fetch('/api/me',{cache:'no-store'});
    if(!me.ok || (await me.json()).role!=='admin'){location.replace('/index.html');return;}
    if(!id || !/^\d{1,9}$/.test(id))throw Error('Selecciona un tótem desde el panel.');
    const r=await fetch('/api/admin/totems/'+id+'/remote-info',{cache:'no-store'});
    if(!r.ok)throw Error('El control remoto no está habilitado o el tótem no existe.');
    info=await r.json();$('device').textContent=info.name;$('address').textContent=info.ip+' · SSH '+info.sshPort;
    if(!info.knownHost) {
      $('detail').textContent='Falta verificar la identidad SSH del equipo. Conecta primero con OpenSSH desde este PC, verifica la huella contra el equipo y vuelve a abrir esta página.';
      status('Identidad del host sin verificar','error');return;
    }
    status('Preparado para conectar');controls();
  } catch(e){status(e.message,'error');}
}
init();
