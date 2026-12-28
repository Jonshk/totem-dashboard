'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const bcrypt=require('bcryptjs');
const dir=()=>process.env.PILOT_CONFIG_DIR || __dirname;
const filename=()=>path.join(dir(),'.pilot-admin-hash');
function readHash(){
  if(!fs.existsSync(filename()))return null;
  const hash=fs.readFileSync(filename(),'utf8').trim();
  if(!/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(hash))throw Error('Archivo de contraseña local inválido.');
  return hash;
}
function saveHash(hash){
  fs.mkdirSync(dir(),{recursive:true});
  const tmp=filename()+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
  try{
    fs.writeFileSync(tmp,hash+'\n',{mode:0o600,flag:'wx'});
    fs.renameSync(tmp,filename());
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
function setPassword(password){
  if(typeof password!=='string'||password.length<4||Buffer.byteLength(password)>72)throw Error('La contraseña local debe tener entre 4 caracteres y 72 bytes.');
  const hash=bcrypt.hashSync(password,12);
  saveHash(hash); return hash;
}
module.exports={readHash,saveHash,setPassword};
