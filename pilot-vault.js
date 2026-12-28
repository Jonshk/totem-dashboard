'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const os=require('node:os');
const net=require('node:net');
const {execFileSync}=require('node:child_process');
const PREFIX='gvam:v1:';
const root=()=>process.env.PILOT_CONFIG_DIR || __dirname;
let keyCache;
function key(){
  if(keyCache)return keyCache;
  fs.mkdirSync(root(),{recursive:true});
  const file=path.join(root(),'.pilot-vault-key');
  if(!fs.existsSync(file)){
    try{fs.writeFileSync(file,crypto.randomBytes(32),{mode:0o600,flag:'wx'})}
    catch(e){if(e.code!=='EEXIST')throw e;}
  }
  keyCache=fs.readFileSync(file);
  if(keyCache.length!==32)throw Error('Clave de cifrado local no válida');
  return keyCache;
}
function encrypt(value){
 if(value==null||value==='')return '';
 const iv=crypto.randomBytes(12);
 const c=crypto.createCipheriv('aes-256-gcm',key(),iv);
 const data=Buffer.concat([c.update(String(value),'utf8'),c.final()]);
 return PREFIX+Buffer.concat([iv,c.getAuthTag(),data]).toString('base64url');
}
function decrypt(value){
 if(value==null||value==='')return '';
 if(typeof value!=='string'||!value.startsWith(PREFIX))throw Error('Credencial local no cifrada');
 try{
  const b=Buffer.from(value.slice(PREFIX.length),'base64url');
  const d=crypto.createDecipheriv('aes-256-gcm',key(),b.subarray(0,12));
  d.setAuthTag(b.subarray(12,28));
  return Buffer.concat([d.update(b.subarray(28)),d.final()]).toString('utf8');
 }catch{throw Error('No se pudo descifrar la credencial local');}
}
function hostKeys(host,port){
 if(net.isIP(host)!==4 || !Number.isInteger(port) || port<1 || port>65535)return new Set();
 const lookup=port===22?host:'['+host+']:'+port;
 let out;
 try{out=execFileSync('ssh-keygen',['-F',lookup,'-f',path.join(os.homedir(),'.ssh','known_hosts')],{encoding:'utf8',timeout:3000,stdio:['ignore','pipe','ignore']})}catch{return new Set()}
 const keys=new Set(),revoked=new Set();
 for(const line of out.split(/\r?\n/)){
   if(!line||line.startsWith('#'))continue;
   const cols=line.trim().split(/\s+/);
   const marker=cols[0].startsWith('@')?cols.shift():null;
   if(cols.length<3||!/^(ssh-|ecdsa-)/.test(cols[1]))continue;
   const hash=crypto.createHash('sha256').update(Buffer.from(cols[2],'base64')).digest('hex');
   if(marker==='@revoked')revoked.add(hash);else if(!marker)keys.add(hash);
 }
 for(const v of revoked)keys.delete(v);return keys;
}
function privateKeyFile(value){
 const sshDir=fs.realpathSync(path.join(os.homedir(),'.ssh'));
 const file=fs.realpathSync(path.resolve(value));
 const rel=path.relative(sshDir,file);
 if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Usa una clave privada de tu carpeta .ssh');
 if(!fs.statSync(file).isFile()||fs.statSync(file).size>128*1024)throw Error('Archivo de clave SSH no válido');
 return fs.readFileSync(file);
}
async function sshOptions(t){
 if(net.isIP(t.zerotier_ip)!==4)throw Error('IP IPv4 del tótem no válida');
 const port=Number(t.ssh_port||22);
 const keys=hostKeys(t.zerotier_ip,port);
 if(!keys.size)throw Error('Huella SSH no verificada en known_hosts');
 const opts={host:t.zerotier_ip,port,username:t.ssh_user,hostVerifier:raw=>keys.has(crypto.createHash('sha256').update(raw).digest('hex')),readyTimeout:10000,keepaliveInterval:20000,keepaliveCountMax:3};
 if(t.ssh_auth_method==='key'){
  const file=decrypt(t.ssh_key_path);
  opts.privateKey=privateKeyFile(file);
  const pass=decrypt(t.ssh_key_passphrase);
  if(pass)opts.passphrase=pass;
 }else{
  opts.password=decrypt(t.ssh_password);
  if(!opts.password)throw Error('Falta contraseña SSH');
 }
 return opts;
}
module.exports={encrypt,decrypt,hostKeys,sshOptions,privateKeyFile};
