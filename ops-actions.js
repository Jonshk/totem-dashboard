'use strict';
const {NodeSSH}=require('node-ssh');
const {connectionError,exitMessage,cleanOutput}=require('./ssh-diagnostics');
const ps = script => 'powershell.exe -NoProfile -NonInteractive -EncodedCommand '+Buffer.from(script,'utf16le').toString('base64');
// Inventory is an explicit, read-only operator action. It never opens a camera,
// microphone or touch input, and is not part of the automatic monitor.
const peripheralCommand=ps(`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$d=@(Get-PnpDevice -PresentOnly -ErrorAction Stop | Where-Object {
  $_.Class -in 'Camera','Image' -or
  ($_.Class -eq 'AudioEndpoint' -and $_.FriendlyName -match 'microphone|micr.fono|microphone array') -or
  ($_.Class -eq 'HIDClass' -and $_.FriendlyName -match 'touch screen|touchscreen|pantalla t.ctil')
} | Select-Object -First 101 Class,FriendlyName,Status)
ConvertTo-Json -InputObject $d -Compress
exit 0
`);
function parsePeripherals(raw){
 if(typeof raw!=='string'||raw.length>32768)throw Error('Inventario no válido');
 let rows;try{rows=JSON.parse(raw.trim().replace(/^\uFEFF/,''));}catch{throw Error('Inventario no válido');}
 if(!Array.isArray(rows)||rows.length>100)throw Error('Inventario no válido');
 const items=[];
 for(const r of rows){
  if(!r||typeof r!=='object'||!['Camera','Image','AudioEndpoint','HIDClass'].includes(r.Class))throw Error('Inventario no válido');
  const name=typeof r.FriendlyName==='string'?r.FriendlyName.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,200).trim():'';
  let kind;
  if(r.Class==='Camera')kind='camera';
  else if(r.Class==='Image')kind=/camera|webcam|c.mara|video/i.test(name)?'camera':'image';
  else if(r.Class==='AudioEndpoint'&&/microphone|micr.fono/i.test(name))kind='microphone';
  else if(r.Class==='HIDClass'&&/touch screen|touchscreen|pantalla t.ctil/i.test(name))kind='touch';
  else continue;
  const status=['OK','Error','Degraded','Unknown'].find(s=>s.toLowerCase()===String(r.Status).toLowerCase())||'Unknown';
  items.push({kind,name:name||'Dispositivo sin nombre',status});
 }
 return items;
}
const ACTIONS=Object.freeze({
  ver_estado:{label:'Estado del equipo',cmd:ps(`
$ErrorActionPreference='Stop'
$os=$null
$version=$null
try { $os=Get-CimInstance Win32_OperatingSystem -ErrorAction Stop } catch {}
try { $version=Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion' -ErrorAction Stop } catch {}
$caption=if($os){$os.Caption}elseif($version.ProductName){$version.ProductName}else{[Environment]::OSVersion.VersionString}
$boot=if($os -and $os.LastBootUpTime){$os.LastBootUpTime}else{'No disponible (permisos WMI)'}
[PSCustomObject]@{ Equipo=$env:COMPUTERNAME; Usuario=[Security.Principal.WindowsIdentity]::GetCurrent().Name; Windows=$caption; Version=[Environment]::OSVersion.Version.ToString(); UltimoArranque=$boot; HoraLocal=(Get-Date); Consulta=if($os){'Completa'}else{'Basica: WMI no disponible'} } | Format-List
exit 0
`),destructive:false,admin_only:false},
  ver_ip:{label:'IP y red',cmd:'ipconfig',destructive:false,admin_only:true},
  ver_disco:{label:'Espacio en disco',cmd:ps(`
$ErrorActionPreference='Stop'
$drives=@(foreach($d in [System.IO.DriveInfo]::GetDrives()){
  try { if($d.DriveType -eq 'Fixed' -and $d.IsReady){[PSCustomObject]@{Unidad=$d.Name; TotalGB=[math]::Round($d.TotalSize/1GB,2); LibreGB=[math]::Round($d.AvailableFreeSpace/1GB,2)}} } catch {}
})
if($drives.Count -eq 0){Write-Output 'No se pudieron consultar las unidades con esta cuenta.';exit 1}
$drives | Format-Table -AutoSize
exit 0
`),destructive:false,admin_only:false},
  ver_procesos:{label:'Procesos activos',cmd:'tasklist',destructive:false,admin_only:true},
  diagnostico:{label:'Diagnóstico de servicios',cmd:ps("Get-Service sshd,tvnserver,ZeroTierOneService -ErrorAction SilentlyContinue | Select-Object Name,Status,StartType | Format-Table"),destructive:false,admin_only:false},
  reiniciar_chrome:{label:'Reiniciar Chrome (el supervisor del kiosco debe abrirlo)',cmd:'taskkill /F /IM chrome.exe',destructive:true,admin_only:false},
  reiniciar_vnc:{label:'Reiniciar TightVNC (interrumpe la pantalla remota)',cmd:ps("$ErrorActionPreference='Stop'; Restart-Service tvnserver; Get-Service tvnserver | Select-Object Name,Status"),destructive:true,admin_only:true},
  reiniciar_totem:{label:'Reiniciar tótem',cmd:'shutdown /r /t 5',destructive:true,admin_only:false},
  apagar_totem:{label:'Apagar tótem (requiere encendido externo)',cmd:'shutdown /s /t 5',destructive:true,admin_only:true},
});
// No restart of explorer/sshd from an isolated SSH session: it might target the
// wrong interactive session or strand the very transport that would restart it.
const validId = id=> (typeof id==='number' || typeof id==='string') && /^[1-9]\d{0,9}$/.test(String(id)) && Number(id)<=2147483647;
const validPassword = val=>typeof val==='string' && /^[A-Za-z0-9]{8}$/.test(val);
const sameUser = (a,b)=>a!=null && b!=null && String(a)===String(b);
function installCommand(vnc,admin) {
  if(!validPassword(vnc)||!validPassword(admin)||vnc===admin) throw Error('Contraseñas no válidas');
  return ps(`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$msi=$null
$mutex=$null
$locked=$false
$made=$false
$phase='GVAM_FAILED'
try {
 if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { 'GVAM_ADMIN_REQUIRED'; exit 21 }
 $mutex=New-Object System.Threading.Mutex($false,'Global\\GVAM-TightVNC-Pilot-Install')
 $locked=$mutex.WaitOne(0)
 if (-not $locked) { 'GVAM_BUSY'; exit 22 }
 if (Get-Service tvnserver -EA 0) { 'GVAM_EXISTS'; exit 23 }
 $arch=(Get-CimInstance Win32_Processor | Select-Object -First 1).Architecture
 if ($arch -eq 9) { $bits='64' } elseif ($arch -eq 0) { $bits='32' } else { 'GVAM_ARCH'; exit 24 }
 if (-not ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT)) { 'GVAM_ARCH'; exit 24 }
 if (-not [Environment]::Is64BitOperatingSystem) { $bits='32' }
 $msi=Join-Path ([System.IO.Path]::GetTempPath()) ('gvam-vnc-'+[Guid]::NewGuid().ToString()+'.msi')
 $phase='GVAM_DOWNLOAD'
 Invoke-WebRequest -UseBasicParsing -Uri ('https://www.tightvnc.com/download/2.8.91/tightvnc-2.8.91-gpl-setup-'+$bits+'bit.msi') -OutFile $msi
 $phase='GVAM_SIGNATURE'
 $sig=Get-AuthenticodeSignature -FilePath $msi
 if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '(?i)(^|,\\s*)O=(OOO )?GlavSoft(,|$)') { 'GVAM_SIGNATURE'; exit 25 }
 if (Get-Service tvnserver -EA 0) { 'GVAM_EXISTS'; exit 23 }
 $a='/i "'+$msi+'" /quiet /norestart ADDLOCAL=Server SERVER_REGISTER_AS_SERVICE=1 SERVER_ADD_FIREWALL_EXCEPTION=0 SERVER_ALLOW_SAS=0 SET_ALLOWLOOPBACK=1 VALUE_OF_ALLOWLOOPBACK=1 SET_LOOPBACKONLY=1 VALUE_OF_LOOPBACKONLY=1 SET_ACCEPTHTTPCONNECTIONS=1 VALUE_OF_ACCEPTHTTPCONNECTIONS=0 SET_USEVNCAUTHENTICATION=1 VALUE_OF_USEVNCAUTHENTICATION=1 SET_PASSWORD=1 VALUE_OF_PASSWORD=${vnc} SET_USECONTROLAUTHENTICATION=1 VALUE_OF_USECONTROLAUTHENTICATION=1 SET_CONTROLPASSWORD=1 VALUE_OF_CONTROLPASSWORD=${admin} SET_DISCONNECTACTION=1 VALUE_OF_DISCONNECTACTION=0'
 $phase='GVAM_MSI'
 $made=$true
 $p=Start-Process msiexec.exe -ArgumentList $a -Wait -PassThru
 $a=$null
 if ($p.ExitCode -notin @(0,3010)) { throw 'MSI' }
 $phase='GVAM_POLICY'
 $k=Get-ItemProperty 'HKLM:\\SOFTWARE\\TightVNC\\Server'
 if ($k.LoopbackOnly -ne 1 -or $k.AllowLoopback -ne 1 -or $k.UseVncAuthentication -ne 1 -or $k.UseControlAuthentication -ne 1 -or $k.AcceptHttpConnections -ne 0) { throw 'Policy' }
 $phase='GVAM_SERVICE'
 Set-Service tvnserver -StartupType Automatic
 Start-Service tvnserver
 if ((Get-Service tvnserver).Status -ne 'Running') { throw 'Service' }
 'GVAM_OK'
 exit 0
} catch {
 if ($made -and (Get-Service tvnserver -EA 0)) {
   Stop-Service tvnserver -Force -EA 0
   Set-Service tvnserver -StartupType Disabled -EA 0
 }
 $phase
 exit 26
} finally {
 if ($msi -and (Test-Path -LiteralPath $msi)) { Remove-Item -LiteralPath $msi -Force -EA 0 }
 if ($locked) { $mutex.ReleaseMutex() }
 if ($mutex) { $mutex.Dispose() }
}
`.trim().split('\n').map(l=>l.trim()).join('\n'));
}

const INSTALL_ERRORS={
 GVAM_ADMIN_REQUIRED:'La cuenta SSH no tiene permisos de administrador.',
 GVAM_BUSY:'Ya hay una instalación en curso.',
 GVAM_EXISTS:'TightVNC ya existe; no se modificó.',
 GVAM_ARCH:'Windows o arquitectura no compatible.',
 GVAM_SIGNATURE:'Firma del instalador no válida; se canceló.',
 GVAM_FAILED:'No se completaron las comprobaciones previas. Revisar el equipo antes de repetir.',
 GVAM_DOWNLOAD:'No se pudo descargar el instalador oficial desde el tótem.',
 GVAM_MSI:'Windows Installer devolvió un error; revisar si el servicio quedó instalado antes de repetir.',
 GVAM_POLICY:'No se pudo verificar la configuración segura de TightVNC. Revisar el servicio antes de repetir.',
 GVAM_SERVICE:'No se pudo iniciar o verificar el servicio TightVNC. Revisar antes de repetir.',
};
function withTimeout(p,ms) {
 let timer;
 return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),ms);})]).finally(()=>clearTimeout(timer));
}
function installActions({app,pool,requireOperator,requireAdmin,sshOptions,audit,monitor,sshFactory=()=>new NodeSSH()}) {
 const active=new Set();
 const user=req=>req.session && req.session.user;
 const permitted=(u,t)=>u && (u.role==='admin'||(u.role==='technician'&&sameUser(t.technician_id,u.id)));
 async function getTotem(id){return (await pool.query('SELECT * FROM totems WHERE id = $1',[Number(id)])).rows[0];}
 async function execute(t,command,ms=20000) {
  const ssh=sshFactory();let stage='connect';
  try {
   const config=await sshOptions(t);
   if(!config || typeof config.hostVerifier!=='function') throw Error('No host pin');
   await withTimeout(ssh.connect(config),18000);
   if(ssh.connection)ssh.connection.on('error',()=>{});
   stage='command';
   const r=await withTimeout(ssh.execCommand(command),ms);
   try{monitor?.noteSSH?.(t);}catch{}
   const secrets=[config.password,config.passphrase,t.ssh_password,t.ssh_key_passphrase];
   return {...r,stdout:cleanOutput(r.stdout,secrets),stderr:cleanOutput(r.stderr,secrets)};
  } catch(e){throw Error(connectionError(e,stage));}
  finally {try {ssh.dispose();}catch{}}
 }
 async function safeAudit(u,t,action,ok,message){
   await audit({userId:u.id,user:u.username,totemId:t.id,device:t.name,action,ok,message});
 }
 app.get('/api/ops/actions',requireOperator,(req,res)=>{
   const u=user(req);
   if (!u||!['admin','technician'].includes(u.role)) return res.status(403).json({error:'Sin permiso'});
   res.json(Object.entries(ACTIONS).filter(([,a])=>!a.admin_only||u.role==='admin').map(([key,{label,destructive,admin_only}])=>({key,label,destructive,admin_only})));
 });
 app.post('/api/ops/bulk',requireOperator,async(req,res)=>{
  const u=user(req),{ids,action,confirmed}=req.body||{};
  const a=typeof action==='string'&&Object.prototype.hasOwnProperty.call(ACTIONS,action)?ACTIONS[action]:null;
  if(!a||!Array.isArray(ids)||ids.length===0||ids.length>10||!ids.every(validId)||new Set(ids.map(Number)).size!==ids.length)return res.status(400).json({error:'Acción o equipos no válidos (máx. 10 sin duplicados)'});
  if(!u||!['admin','technician'].includes(u.role)||(a.admin_only&&u.role!=='admin'))return res.status(403).json({error:'Sin permiso'});
  if(a.destructive&&confirmed!==true)return res.status(400).json({error:'Confirma expresamente la acción'});
  try {
   const totems=await Promise.all(ids.map(getTotem));
   if(totems.some(t=>!t||!permitted(u,t)))return res.status(403).json({error:'Algún equipo no está autorizado'});
   if(totems.some(t=>active.has(String(t.id))))return res.status(409).json({error:'Algún equipo tiene otra operación en curso'});
   totems.forEach(t=>active.add(String(t.id)));
   try {
    const results=await Promise.all(totems.map(async t=>{
      let ok=false, output='', error=null, detail='', exitCode=null;
      try {
       const r=await execute(t,a.cmd);
       ok=r.code===0;
       exitCode=r.code??null;
       if(ok)output=r.stdout;else{error=exitMessage(r.code,r.signal,r.stderr);detail=[r.stderr,r.stdout].filter(Boolean).join('\n').slice(0,8000);}
      } catch(e) {error=e.message;}
      await safeAudit(u,t,action,ok,error||'Comando aceptado por el equipo.');
      return {id:t.id,ok,output,error,detail,exitCode};
    }));
    res.json({results});
   } finally {totems.forEach(t=>active.delete(String(t.id)));}
  } catch {res.status(500).json({error:'No se completó el registro de la operación. Verifica antes de repetir.'});}
 });
 app.post('/api/ops/totems/:id/peripherals',requireOperator,async(req,res)=>{
  const u=user(req),id=req.params.id;
  if(!u||!['admin','technician'].includes(u.role))return res.status(403).json({error:'Sin permiso'});
  if(!validId(id)||req.body?.confirmed!==true)return res.status(400).json({error:'Confirma la consulta del inventario'});
  // The disabled-monitor flag is also respected by this new diagnostic.
  if(process.env.PILOT_MONITOR_DISABLED==='1')return res.status(403).json({error:'Consultas remotas desactivadas en esta sesión de pruebas.'});
  try{
   const t=await getTotem(id);
   if(!t||!permitted(u,t))return res.status(404).json({error:'Equipo no encontrado'});
   if(active.has(String(t.id)))return res.status(409).json({error:'Operación en curso'});
   active.add(String(t.id));
   try{
    let items=[],error=null;
    try{
     const r=await execute(t,peripheralCommand);
     if(r.code!==0)error=exitMessage(r.code,r.signal,r.stderr);
     else items=parsePeripherals(r.stdout);
    }catch(e){error=e.message||'Inventario no disponible';}
    await safeAudit(u,t,'inventario_perifericos',!error,error?'Inventario no disponible.':'Inventario de periféricos consultado.');
    if(error)return res.status(409).json({ok:false,error});
    res.json({ok:true,checkedAt:new Date().toISOString(),items});
   }finally{active.delete(String(t.id));}
  }catch{res.status(500).json({error:'No se pudo consultar el inventario'});}
 });
 app.post('/api/ops/totems/:id/install-vnc',requireAdmin,async(req,res)=>{
  const u=user(req),{vncPassword,adminPassword,confirmed}=req.body||{},id=req.params.id;
  if(!u||u.role!=='admin')return res.status(403).json({error:'Solo admin'});
  if(!validId(id)||confirmed!==true||!validPassword(vncPassword)||!validPassword(adminPassword)||vncPassword===adminPassword)return res.status(400).json({error:'Confirma la instalación y usa dos claves distintas de 8 letras o números.'});
  let t;
  try {
   t=await getTotem(id);
   if(!t||!permitted(u,t))return res.status(404).json({error:'Equipo no encontrado'});
   if(active.has(String(t.id)))return res.status(409).json({error:'Operación en curso'});
   active.add(String(t.id));
   try {
    let ok=false,message;
    try {
     const r=await execute(t,installCommand(vncPassword,adminPassword),180000);
     const marker=String(r.stdout||'').trim().split(/\r?\n/).pop();
     ok=r.code===0&&marker==='GVAM_OK';
     message=ok?'TightVNC Server instalado y verificado, con acceso solo local por túnel SSH.':INSTALL_ERRORS[marker]||'Instalación no confirmada (código '+(r.code??'sin salida')+'); revisar el servicio antes de repetir.';
    } catch {message='Instalación no confirmada (SSH o identidad no disponible); revisar antes de repetir.';}
    await safeAudit(u,t,'install_vnc',ok,message);
    res.status(ok?200:409).json({ok,message,error:ok?null:message});
   } finally {active.delete(String(t.id));}
  } catch {res.status(500).json({ok:false,error:'No se pudo registrar la instalación; revisar antes de repetir.'});}
 });
}
module.exports={installActions,installCommand,ACTIONS,peripheralCommand,parsePeripherals};
