'use strict';

const net = require('node:net');
const { Client } = require('ssh2');
const {connectionError,exitMessage}=require('./ssh-diagnostics');
const intervalMs = 45000, cacheMs = 15000, retryMs = 5 * 60000;

const powershell = `$ErrorActionPreference='SilentlyContinue'
function ReadState([string]$name) {
  try {
    $s = Get-Service -Name $name -ErrorAction Stop
    if ($s.Status -eq 'Running') { return 'online' }
    return 'offline'
  } catch { return 'unknown' }
}
$chromeStatus='unknown'
try {
  $chrome=Get-Process -ErrorAction Stop | Where-Object {$_.ProcessName -eq 'chrome'}
  $chromeStatus=if($chrome){'online'}else{'offline'}
} catch {}
$os=$null; $cpu=$null; $zone=$null; $disk=$null
try { $os=Get-CimInstance Win32_OperatingSystem -ErrorAction Stop } catch {}
try { $cpu=Get-CimInstance Win32_Processor -ErrorAction Stop | Measure-Object LoadPercentage -Average } catch {}
try { if($env:SystemDrive){$disk=[System.IO.DriveInfo]::new($env:SystemDrive)} } catch {}
$r = @{ sshd=(ReadState 'sshd'); vnc=(ReadState 'tvnserver'); zerotier=(ReadState 'ZeroTierOneService'); chrome=$chromeStatus; cpuPct=$null; ramPct=$null; diskFreePct=$null; diskFreeGB=$null; uptimeSeconds=$null; lastBoot=$null; temperatureC=$null; metricsLimited=($null -eq $os -or $null -eq $cpu) }
if ($null -ne $cpu.Average) { $r.cpuPct=[math]::Round($cpu.Average,1) }
if ($os -and $os.TotalVisibleMemorySize -gt 0) { $r.ramPct=[math]::Round(100*(1-$os.FreePhysicalMemory/$os.TotalVisibleMemorySize),1) }
if ($os -and $os.LastBootUpTime) { $r.lastBoot=$os.LastBootUpTime.ToUniversalTime().ToString('o'); $r.uptimeSeconds=[math]::Max(0,[math]::Round(((Get-Date)-$os.LastBootUpTime).TotalSeconds)) }
try {
  if($disk -and $disk.IsReady -and $disk.TotalSize -gt 0){$r.diskFreePct=[math]::Round(100*$disk.AvailableFreeSpace/$disk.TotalSize,1);$r.diskFreeGB=[math]::Round($disk.AvailableFreeSpace/1GB,2)}
} catch {}
# Only expose plausible readings from an actual ACPI thermal sensor; this is not CPU temperature.
try { $zone=Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | Where-Object { $_.CurrentTemperature -gt 2531 -and $_.CurrentTemperature -lt 4232 } | Measure-Object CurrentTemperature -Maximum } catch {}
if ($null -ne $zone.Maximum) { $r.temperatureC=[math]::Round($zone.Maximum/10-273.15,1) }
try { $json=$r | ConvertTo-Json -Compress -ErrorAction Stop; Write-Output $json; exit 0 } catch { exit 1 }
`;
const command = 'powershell.exe -NoProfile -NonInteractive -EncodedCommand '+Buffer.from(powershell,'utf16le').toString('base64');
const states = new Set(['online','offline','unknown']);
const stat = value => states.has(value) ? value : 'unknown';
const bounded = (value,min,max) => typeof value === 'number' && Number.isFinite(value) && value>=min && value<=max ? value : null;
function parseMetrics(raw) {
  const x = typeof raw==='string' ? JSON.parse(raw.trim().replace(/^\uFEFF/,'')) : raw;
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('Respuesta inválida');
  if (!states.has(x.sshd) || !states.has(x.vnc) || !states.has(x.chrome) || !states.has(x.zerotier)) throw new Error('Respuesta incompleta');
  const boot = typeof x.lastBoot==='string' && Number.isFinite(Date.parse(x.lastBoot)) ? new Date(x.lastBoot).toISOString() : null;
  return {metricsLimited:x.metricsLimited===true,sshd:stat(x.sshd),vnc:stat(x.vnc),chrome:stat(x.chrome),zerotier:stat(x.zerotier),metrics:{
    cpuPct:bounded(x.cpuPct,0,100),ramPct:bounded(x.ramPct,0,100),diskFreePct:bounded(x.diskFreePct,0,100),
    diskFreeGB:bounded(x.diskFreeGB,0,1e9),temperatureC:bounded(x.temperatureC,-20,150),temperatureSource: bounded(x.temperatureC,-20,150)===null?null:'ACPI thermal zone (no CPU)',
    uptimeSeconds:bounded(x.uptimeSeconds,0,1e10),lastBoot:boot
  }};
}
function tcpProbe(t) {
  const host=t.zerotier_ip,port=Number(t.ssh_port || 22);
  if (!net.isIP(host) || !Number.isInteger(port) || port<1 || port>65535) return Promise.resolve({status:'unknown',latencyMs:null});
  return new Promise(resolve=>{
    const start=Date.now(); let s;
    let done=false;
    const finish=(status)=>{ if(done)return; done=true; s?.destroy(); resolve({status,latencyMs:status==='online'?Date.now()-start:null}); };
    try {
      s=net.createConnection({host,port}); s.setTimeout(2500);
      s.once('connect',()=>finish('online')); s.once('timeout',()=>finish('offline')); s.once('error',()=>finish('offline'));
    } catch { finish('unknown'); }
  });
}
function readWindows(config,clientFactory=()=>new Client()) {
  if(typeof config?.hostVerifier!=='function') return Promise.reject(new Error('Host no verificado'));
  return new Promise((resolve,reject)=>{
    const client=clientFactory(); let stream,done=false,authenticated=false,output='',timer;
    const finish=(error,result)=>{
      if(done)return;
      done=true; clearTimeout(timer);
      stream?.destroy(); client.end();
      // The verified SSH session and Windows telemetry are independent:
      // successful authentication is enough to confirm the transport.
      if(error&&authenticated)return resolve({sshd:'unknown',vnc:'unknown',chrome:'unknown',zerotier:'unknown',metrics:emptyMetrics(),telemetryError:error.message,metricsLimited:true});
      error?reject(error):resolve(result);
    };
    timer=setTimeout(()=>finish(new Error('Tiempo agotado al autenticar SSH')),12000);
    client.on('error',e=>finish(new Error(authenticated?'Se interrumpió la consulta de métricas por SSH.':connectionError(e))));
    client.on('close',()=>finish(new Error(authenticated?'Windows cerró la consulta de métricas.':'SSH cerrado')));
    client.once('ready',()=>{
      authenticated=true;
      clearTimeout(timer);timer=setTimeout(()=>finish(new Error('Windows no respondió a la consulta de métricas a tiempo.')),18000);
      client.exec(command,(err,s)=>{
        if(err)return finish(new Error('Consulta de métricas no disponible.'));
        if(done){s.destroy();return;}
        stream=s;
        s.on('error',()=>finish(new Error('Consulta de métricas no disponible.')));
        s.on('data',b=>{ output+=b.toString(); if(output.length>32768) finish(new Error('Respuesta de métricas demasiado grande.')); });
        s.stderr.on('data',()=>{});
        s.on('close',code=>{
          if(code!==0)return finish(new Error(exitMessage(code)));
          try{finish(null,parseMetrics(output));}catch{finish(new Error('Respuesta de métricas de Windows no válida.'));}
        });
        // Windows OpenSSH receives EOF just as with a non-interactive CLI command.
        s.end();
      });
    });
    try { client.connect({...config,tryKeyboard:false,readyTimeout:7000}); } catch(e) {finish(new Error(connectionError(e)));}
  });
}
const emptyMetrics=()=>({cpuPct:null,ramPct:null,diskFreePct:null,diskFreeGB:null,temperatureC:null,temperatureSource:null,uptimeSeconds:null,lastBoot:null});
function unknown(t,maintenance=false) {
  return {id:t.id,name:t.name,location:t.location||'',ip:t.zerotier_ip,network:t.network_name||t.zt_network_id||null,
    client:t.client_name||t.owner_client_id||null,maintenance,ssh:{status:'unknown',latencyMs:null,tcp:'unknown'},sshd:'unknown',vnc:'unknown',chrome:'unknown',zerotier:'unknown',metrics:emptyMetrics(),lastSeen:null,checkedAt:null,alerts:[]};
}
function allowed(user,t) { return !!user && (user.role==='admin' || (user.role==='technician' && Number(t.technician_id)===Number(user.id))); }

function createMonitor({pool,sshOptions,tcp=tcpProbe,read=readWindows,now=Date.now,enabled=true,concurrency=3,audit=async()=>{}}) {
  const cache=new Map(), maintenance=new Map(), nextTry=new Map(), definitive=new Map(), authProof=new Map();
  let active=null, stopped=false, timer=null;
  const key=t=>String(t.id);
  const maint=t=>maintenance.has(key(t))?maintenance.get(key(t)):Boolean(t.maintenance);
  async function rows() {
    return (await pool.query('SELECT t.*, n.name AS network_name, c.name AS client_name FROM totems t LEFT JOIN networks n ON n.zt_network_id=t.zt_network_id LEFT JOIN clients c ON c.id=t.owner_client_id ORDER BY t.id')).rows;
  }
  function getSnapshot(t) {
    if(typeof t!=='object')return cache.get(String(t))||null;
    const current=cache.get(key(t));
    const base=unknown(t,maint(t));
    if(!current || current.ip!==t.zerotier_ip)return base;
    return {...current,name:base.name,location:base.location,network:base.network,client:base.client,maintenance:base.maintenance,alerts:base.maintenance?[]:current.alerts};
  }
  function addAlert(s,type,message) {
    s.alerts.push({id:s.id,deviceId:s.id,name:s.name,type,message,at:s.checkedAt});
    s.alerts=s.alerts.slice(-12);
  }
  function noteSSH(t){
    if(!enabled||stopped)return;
    const k=key(t),ms=now(),at=new Date(ms).toISOString(),s=getSnapshot(t);
    authProof.set(k,{ms,ip:t.zerotier_ip});
    nextTry.delete(k);s.ssh={status:'online',tcp:'online',latencyMs:s.ssh.latencyMs};s.lastSeen=at;s.checkedAt=at;
    if(!s.metrics||Object.values(s.metrics).every(v=>v==null)){s.metricsLimited=true;s.telemetryError='SSH confirmado. Pendiente de consultar las métricas de Windows.';}
    cache.set(k,s);
  }
  async function check(t) {
    const k=key(t),prev=getSnapshot(t), ms=now();
    if(prev.checkedAt && ms-Date.parse(prev.checkedAt)<cacheMs)return;
    const s=unknown(t,maint(t));
    const known=definitive.get(k)||{};
    s.checkedAt=new Date(ms).toISOString(); s.lastSeen=prev.lastSeen;
    s.alerts=prev.alerts.slice();
    let result={status:'unknown',latencyMs:null};
    try{result=await tcp(t);}catch{}
    s.ssh.tcp=stat(result.status);s.ssh.latencyMs=bounded(result.latencyMs,0,1e6);
    s.ssh.status=result.status==='offline'?'offline':'unknown';
    if(result.status==='online') {
      if((nextTry.get(k)||0)<=ms) {
        try {
          const opts=await sshOptions(t);
          if(opts?.host!==t.zerotier_ip || Number(opts.port||22)!==Number(t.ssh_port||22) || typeof opts.hostVerifier!=='function')throw new Error('Host no verificado');
          const h=await read(opts);
          Object.assign(s,h);
          s.ssh.status='online'; s.lastSeen=s.checkedAt; nextTry.delete(k);
        } catch(e) { nextTry.set(k,ms+retryMs); s.ssh.error=/^(Windows |La huella |No hay una huella |No se pudo leer |La contraseña |Tiempo |La conexión |No se pudo establecer |Respuesta de Windows |Consulta |SSH cerrado)/.test(e.message)?e.message:connectionError(e); }
      }
      // Successful TCP but failed/blocked authentication is unknown, not offline.
      if(s.ssh.status==='unknown'){s.ssh.retryAfter=new Date(nextTry.get(k)||ms).toISOString();s.ssh.error=s.ssh.error||prev.ssh?.error||'Esperando la comprobación de SSH.';}
    }
    // An authenticated operation completed while an older background check was
    // running. Do not let that older check replace the more recent evidence.
    const proof=authProof.get(k);
    if(proof?.ip===t.zerotier_ip&&proof.ms>=ms&&s.ssh.status!=='online'){nextTry.delete(k);return;}
    if(!s.maintenance) {
      for(const path of ['ssh','sshd','vnc','chrome','zerotier']) {
        const old=known[path]||'unknown', cur=path==='ssh'?s.ssh.status:s[path];
        if(cur!==old && cur!=='unknown' && (old!=='unknown'||cur==='offline'))addAlert(s,cur,path.toUpperCase()+': '+(cur==='online'?'recuperado':'no disponible'));
      }
      if(known.lastBoot && s.metrics.lastBoot && known.lastBoot!==s.metrics.lastBoot) addAlert(s,'reboot','Reinicio detectado');
      if(s.metrics.diskFreePct!==null && s.metrics.diskFreePct<10 && (known.diskFreePct==null || known.diskFreePct>=10)) addAlert(s,'warning','Espacio libre en disco inferior al 10 %');
    } else s.alerts=[];
    for(const path of ['ssh','sshd','vnc','chrome','zerotier']) { const cur=path==='ssh'?s.ssh.status:s[path]; if(cur!=='unknown') known[path]=cur; }
    if(s.metrics.lastBoot)known.lastBoot=s.metrics.lastBoot;
    if(s.metrics.diskFreePct!==null)known.diskFreePct=s.metrics.diskFreePct;
    definitive.set(k,known);
    cache.set(k,s);
    for(const alert of s.alerts.filter(a=>a.at===s.checkedAt)){
      try{await audit({user:'Monitor local',totemId:t.id,device:t.name,action:'alerta_'+alert.type,ok:alert.type==='online',message:alert.message});}catch{}
    }
  }
  async function refresh(forUser=null) {
    if(!enabled || stopped)return false;
    if(active)return active;
    active=(async()=>{
      const list=await rows();
      const live=new Set(list.map(key));
      for(const m of [cache,maintenance,nextTry,definitive,authProof])for(const id of m.keys())if(!live.has(id))m.delete(id);
      const filtered=forUser?list.filter(t=>allowed(forUser,t)):list;
      let i=0;
      await Promise.all(Array.from({length:Math.min(concurrency,filtered.length)},async()=>{while(!stopped && i<filtered.length){const t=filtered[i++]; await check(t);}}));
      return true;
    })();
    try{return await active;}finally{active=null;}
  }
  function schedule(ms) {
    timer=setTimeout(async()=>{try{await refresh();}catch{}if(!stopped)schedule(intervalMs);},ms);timer.unref?.();
  }
  if(enabled)schedule(500);
  function setMaintenance(id,value) {
    if(typeof value!=='boolean')throw new Error('Valor no válido');
    const k=String(id);maintenance.set(k,value);
    const s=cache.get(k); if(s){s.maintenance=value;if(value)s.alerts=[];}
  }
  async function overview(user) {
    const devices=(await rows()).filter(t=>allowed(user,t)).map(getSnapshot);
    const summary={total:devices.length,online:0,offline:0,maintenance:0,unknown:0};
    for(const d of devices) summary[d.maintenance?'maintenance':stat(d.ssh.status)]++;
    return {devices,summary,alerts:devices.flatMap(d=>d.alerts).sort((a,b)=>b.at.localeCompare(a.at)).slice(0,100)};
  }
  return {refresh,overview,rows,getSnapshot,setMaintenance,noteSSH,stop(){stopped=true;clearTimeout(timer);}};
}
function installMonitoring({app,pool,requireOperator,sshOptions,enabled=process.env.LOCAL_PILOT==='1',audit}) {
  const probeEnabled=enabled && process.env.PILOT_MONITOR_DISABLED!=='1';
  const monitor=createMonitor({pool,sshOptions,enabled:probeEnabled,audit});
  app.get('/api/ops/overview',requireOperator,async(req,res)=>{
    try{res.json(await monitor.overview(req.session.user));}catch{res.status(500).json({error:'No se pudo consultar la monitorización'});}
  });
  app.post('/api/ops/refresh',requireOperator,async(req,res)=>{
    if(!probeEnabled)return res.status(403).json({error:'Monitorización desactivada o no disponible fuera del piloto local'});
    try{await monitor.refresh(req.session.user);res.json(await monitor.overview(req.session.user));}catch{res.status(500).json({error:'No se pudo actualizar'});}
  });
  app.post('/api/ops/totems/:id/maintenance',requireOperator,async(req,res)=>{
    if(!enabled)return res.status(403).json({error:'Disponible solo en piloto local'});
    if(typeof req.body?.enabled!=='boolean')return res.status(400).json({error:'enabled debe ser booleano'});
    try {
      const t=(await monitor.rows()).find(t=>String(t.id)===req.params.id && allowed(req.session.user,t));
      if(!t)return res.status(404).json({error:'Tótem no encontrado'});
      await pool.query('UPDATE totems SET maintenance=$1 WHERE id=$2',[req.body.enabled,t.id]);
      monitor.setMaintenance(t.id,req.body.enabled);
      if(audit)await audit({userId:req.session.user.id,user:req.session.user.username,totemId:t.id,device:t.name,action:'mantenimiento',ok:true,message:req.body.enabled?'Modo mantenimiento activado':'Modo mantenimiento desactivado'});
      res.json(monitor.getSnapshot(t));
    }catch{res.status(500).json({error:'No se pudo cambiar mantenimiento'});}
  });
  return monitor;
}
module.exports={installMonitoring,createMonitor,parseMetrics,allowed,command,readWindows};
