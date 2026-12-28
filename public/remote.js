import RFB from '/vendor/novnc/core/rfb.js';

const $=id=>document.getElementById(id);
const id=new URLSearchParams(location.search).get('id');
const maxRetries=8;
// TightVNC/noVNC negotiate quality and compression on the existing RFB
// session. Never change the remote display resolution or security policy.
const qualityProfiles=Object.freeze({
  rapido:Object.freeze({quality:3,compression:4}),
  equilibrado:Object.freeze({quality:6,compression:2}),
  nitido:Object.freeze({quality:8,compression:2})
});
function applyZoom(client){
  if(!client)return;
  const native=$('zoom').value==='native';
  client.clipViewport=false;
  client.scaleViewport=!native;
  client.resizeSession=false;
  $('zoom-hint').textContent=native?'Tamaño real · usa las barras de desplazamiento':'Ajustado a la ventana';
}
function updateResolution(){
  const canvas=$('screen').querySelector?.('canvas');
  $('resolution').textContent=canvas?.width&&canvas?.height?canvas.width+' × '+canvas.height+' px':'';
}
function applyQuality(client){
  if(!client)return;
  const profile=qualityProfiles[$('quality').value]||qualityProfiles.rapido;
  client.qualityLevel=profile.quality;client.compressionLevel=profile.compression;
}

let rfb=null, password='', info=null, timer=null, stopped=true, reached=false, retries=0, generation=0, live=false, stableTimer=null;
function status(msg,kind=''){ $('status').textContent=msg; $('status').className=kind; }
function placeholder(title,text,show=true){$('placeholder-title').textContent=title;$('placeholder-text').textContent=text;$('placeholder').hidden=!show;}
function controls(){
  $('connect').disabled=!info?.knownHost || !stopped;
  $('disconnect').disabled=stopped;
  $('cad').disabled=!live || $('readonly').checked;
  $('screenshot').disabled=!live;
}
function setPasswordEye(visible){const eye=$('toggle-password'),label=visible?'Ocultar contraseña':'Mostrar contraseña';eye.setAttribute('aria-pressed',String(visible));eye.setAttribute('aria-label',label);eye.title=label;}
function clearCredentials(){
  $('credentials').hidden=true;$('password').value='';$('password').type='password';
  setPasswordEye(false);
}
function finish(msg,kind=''){
  stopped=true; generation++; clearTimeout(timer); timer=null;
  clearTimeout(stableTimer); stableTimer=null;
  clearCredentials();password='';live=false;$('resolution').textContent='';
  if(rfb){try{rfb.disconnect()}catch{}rfb=null;}
  placeholder(kind==='error'?'Conexión interrumpida':'Sesión remota',kind==='error'?msg:'Pulsa Conectar para iniciar una sesión.');
  status(msg,kind);controls();
}
function cancel(){finish('Desconectado');}
function failed(msg){finish(msg,'error');}
async function schedule(){
  const current=generation;
  if(stopped || !$('auto').checked || retries>=maxRetries){
    failed(retries>=maxRetries?'Reconexión agotada. Pulsa Conectar para volver a intentar.':'Conexión cerrada.');return;
  }
  // Re-check that this operator can still access the device before reconnecting.
  try {
    const response=await fetch('/api/admin/totems/'+id+'/remote-info',{cache:'no-store'});
    if(current!==generation || stopped)return;
    if([401,403,404].includes(response.status)){failed('Sesión o permiso revocado. Vuelve al panel.');return;}
    if(response.ok && !(await response.json()).knownHost){failed('Identidad SSH sin verificar.');return;}
  } catch { /* local server unavailable: retry within the limit */ }
  if(current!==generation || stopped)return;
  if(!$('auto').checked){failed('Reconexión cancelada');return;}
  ++retries;
  const delay=Math.min(30000, 3000*retries);
  status('Reconectando en '+Math.round(delay/1000)+' s · '+retries+'/'+maxRetries);
  placeholder('Reconectando…','Se perdió la conexión. Intentando recuperar la pantalla…');
  timer=setTimeout(()=>open(),delay);
}
function open(){
  if(stopped || !info?.knownHost)return; timer=null;
  const current=++generation;
  if(rfb){try{rfb.disconnect()}catch{}}
  placeholder('Conectando…','Abriendo el túnel seguro SSH.');
  const url=(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws/admin/remote/'+id;
  status('Abriendo túnel SSH…');
  let client, submitted=Boolean(password);
  try {
    client=new RFB($('screen'),url,password?{credentials:{password}}:{});
    rfb=client;client.viewOnly=$('readonly').checked;applyZoom(client);applyQuality(client);
  }catch{failed('No fue posible iniciar el visor');return;}
  client.addEventListener('connect',()=>{
    if(current!==generation)return;
    reached=true;live=true;
    // Do not reset the retry budget until the connection has remained stable.
    clearTimeout(stableTimer);stableTimer=setTimeout(()=>{if(current===generation&&live)retries=0},60000);
    clearCredentials();$('placeholder').hidden=true;updateResolution();status($('readonly').checked?'Conectado · Solo visualizar':'Conectado · Control activo','live');controls();
  });
  client.addEventListener('credentialsrequired',()=>{
    if(current!==generation || stopped)return;
    if(submitted){failed('VNC solicita otra autenticación. Revisa la clave.');return;}
    status('Introduce la contraseña VNC');
    placeholder('Autenticación requerida','');$('credentials').hidden=false;$('password').focus();
  });
  client.addEventListener('securityfailure',()=>{
    if(current!==generation)return;
    failed('Autenticación VNC rechazada. Comprueba la clave e inténtalo de nuevo.');
  });
  client.addEventListener('disconnect',e=>{
    if(current!==generation)return;
    clearTimeout(stableTimer);stableTimer=null;
    rfb=null;live=false;controls();
    $('placeholder').hidden=false;clearCredentials();
    if(stopped)return;
    // noVNC also reports an unsolicited server-side socket closure as clean.
    // Explicit user disconnect invalidates generation before reaching this handler.
    if(!reached)status('No se pudo abrir la conexión SSH/VNC. Reintentando…','error');
    schedule();
  });
  $('credentials').onsubmit=e=>{
    e.preventDefault();if(!rfb || stopped || current!==generation)return;
    password=$('password').value;submitted=true;clearCredentials();rfb.sendCredentials({password});
  };
}
$('connect').addEventListener('click',()=>{$('readonly').checked=true;stopped=false;reached=false;retries=0;controls();open();});
$('disconnect').addEventListener('click',cancel);
$('cancel').addEventListener('click',cancel);
$('readonly').addEventListener('change',()=>{
  if(rfb){rfb.viewOnly=$('readonly').checked;if(live&&!$('readonly').checked)rfb.focus?.();}
  if(live)status($('readonly').checked?'Conectado · Solo visualizar':'Conectado · Control activo','live');
  controls();
});
$('quality').addEventListener('change',()=>applyQuality(rfb));
$('zoom').addEventListener('change',()=>{applyZoom(rfb);updateResolution();});
$('auto').addEventListener('change',()=>{if(!$('auto').checked && timer){clearTimeout(timer);timer=null;if(!live)failed('Reconexión cancelada')}});
$('cad').addEventListener('click',()=>{if(live && !$('readonly').checked && rfb){rfb.sendCtrlAltDel();rfb.focus?.();}});
$('fullscreen').addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('remote-workspace').requestFullscreen();}catch{status('Pantalla completa no disponible')}});
document.addEventListener('fullscreenchange',()=>{const full=Boolean(document.fullscreenElement);$('fullscreen-label').textContent=full?'Salir de pantalla completa':'Pantalla completa';$('fullscreen').setAttribute('aria-pressed',String(full));});
$('screenshot').addEventListener('click',()=>{
  if(!live||!rfb)return;
  try {
    const url=rfb.toDataURL('image/png');
    const a=document.createElement('a');a.href=url;
    a.download='gvam-totem-'+id+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.png';
    document.body.append(a);a.click();a.remove();
  } catch { status('No se pudo descargar la captura','error'); }
});
$('toggle-password').addEventListener('click',()=>{
  const visible=$('password').type==='password';$('password').type=visible?'text':'password';
  setPasswordEye(visible);
});
addEventListener('pagehide',cancel);
async function init(){
  try{
    const me=await fetch('/api/me',{cache:'no-store'});
    if(!me.ok || !['admin','technician'].includes((await me.json()).role)){location.replace('/index.html');return;}
    if(!id || !/^\d{1,9}$/.test(id))throw Error('Selecciona un tótem desde el panel.');
    const r=await fetch('/api/admin/totems/'+id+'/remote-info',{cache:'no-store'});
    if(!r.ok)throw Error('El control remoto no está habilitado o el tótem no existe.');
    info=await r.json();$('back').href='/ops.html?device='+encodeURIComponent(id);$('device').textContent=info.name;$('address').textContent=info.ip+' · SSH '+info.sshPort;
    if(!info.knownHost) {
      $('detail').textContent='Falta verificar la identidad SSH del equipo. Verifica la huella contra el equipo desde OpenSSH en este PC y vuelve a abrir esta página.';
      status('Identidad del host sin verificar','error');return;
    }
    status('Preparado para conectar');controls();
  } catch(e){status(e.message,'error');}
}
init();
