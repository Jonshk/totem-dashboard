'use strict';
// Local test only. No local or production DB credentials are imported.
const crypto = require('node:crypto');
const readline = require('node:readline');
const { Writable }=require('node:stream');
const {readHash,setPassword}=require('./pilot-auth');
async function askSecret(label){
  process.stdout.write(label);
  const mute=new Writable({write(_chunk,_encoding,callback){callback();}});
  const r=readline.createInterface({input:process.stdin,output:mute,terminal:true});
  return new Promise((resolve,reject)=>{
    r.once('SIGINT',()=>{r.close();reject(Error('Configuración cancelada'));});
    r.question('',value=>{r.close();process.stdout.write('\n');resolve(value);});
  });
}
async function start(){
  process.env.LOCAL_PILOT='1';
  delete process.env.DATABASE_URL;
  process.env.PORT=process.env.PILOT_PORT || '3100';
  process.env.SESSION_SECRET=crypto.randomBytes(48).toString('hex');
  let hash=readHash();
  if(!hash){
    if(process.env.PILOT_ADMIN_PASSWORD) hash=setPassword(process.env.PILOT_ADMIN_PASSWORD);
    else {
      console.log('Primera configuración: crea la clave fija del usuario admin (solo en este PC).');
      let a,b;
      do{
        a=await askSecret('Contraseña local (no se muestra al escribir): ');
        b=await askSecret('Confirma la contraseña: ');
        if(a!==b||a.length<4||Buffer.byteLength(a)>72)console.log('Las claves deben coincidir y contener al menos 4 caracteres (máximo 72 bytes).');
      }while(a!==b||a.length<4||Buffer.byteLength(a)>72);
      hash=setPassword(a); a=b='';
    }
  }
  delete process.env.PILOT_ADMIN_PASSWORD;
  process.env.PILOT_ADMIN_HASH=hash;
  console.log('\n=== GVAM | PILOTO LOCAL noVNC ===');
  console.log('URL: http://127.0.0.1:' + process.env.PORT);
  console.log('Usuario del portal: admin');
  console.log('Contraseña local fija configurada; no se muestra en consola.');
  console.log('Datos del piloto persistentes en esta carpeta; las credenciales se protegen localmente. No es el portal de producción.\n');
  require('./server');
}
start().catch(e=>{console.error(e.message);process.exit(1)});
