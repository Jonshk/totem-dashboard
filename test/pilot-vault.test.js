'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
test('AES-GCM protege credenciales y rechaza alteración',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gvam-vault-test-'));process.env.PILOT_CONFIG_DIR=dir;
  t.after(()=>{delete process.env.PILOT_CONFIG_DIR;fs.rmSync(dir,{recursive:true,force:true})});
  const v=require('../pilot-vault');const text='synthetic-secret-fixture';
  const a=v.encrypt(text),b=v.encrypt(text);
  assert.notEqual(a,b);assert.ok(!a.includes(text));assert.equal(v.decrypt(a),text);
  assert.throws(()=>v.decrypt(text),/no cifrada/);
  const bytes=Buffer.from(a.slice('gvam:v1:'.length),'base64url');bytes[bytes.length-1]^=1;
  assert.throws(()=>v.decrypt('gvam:v1:'+bytes.toString('base64url')),/No se pudo descifrar/);
  assert.equal(fs.readFileSync(path.join(dir,'.pilot-vault-key')).length,32);
});
