'use strict';
// Only stable, non-secret explanations go into the audit log and telemetry.
function connectionError(error,stage='connect'){
 const message=String(error?.message||''),level=String(error?.level||'');
 if(/known_hosts|host pin|host no verificado|huella SSH/i.test(message))return 'No hay una huella SSH verificada en known_hosts. Verifica la identidad del equipo desde el PC del portal.';
 if(/host denied|host key|host verification|fingerprint/i.test(message))return 'La huella SSH del equipo no coincide. Verifica su identidad antes de continuar.';
 if(/descifrar|credencial local|clave de cifrado/i.test(message))return 'No se pudo leer la credencial local. Edita el tótem y guarda otra vez su credencial.';
 if(/falta contraseña|clave privada|private key|passphrase/i.test(message))return 'La contraseña o clave privada SSH no está configurada correctamente.';
 if(level==='client-authentication'||/authentication|permission denied|all configured authentication/i.test(message))return 'Windows rechazó la autenticación SSH. Comprueba el usuario y la contraseña o clave.';
 if(/timeout|timed out|tiempo agotado/i.test(message))return stage==='command'?'El comando no terminó dentro del tiempo previsto; verifica su resultado antes de repetir.':'Tiempo de espera agotado al conectar por SSH.';
 if(/ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|connection reset|closed|SSH cerrado/i.test(message))return 'La conexión SSH fue rechazada, interrumpida o cerrada por el equipo.';
 return stage==='command'?'No se pudo confirmar la ejecución del comando.':'No se pudo establecer una sesión SSH verificada.';
}
function exitMessage(code,signal){
 if(code===null||code===undefined)return signal?'El comando se interrumpió sin confirmar el resultado.':'Windows cerró el comando sin devolver un código de salida; resultado no confirmado.';
 return 'Windows ejecutó el comando, pero devolvió el código de salida '+Number(code)+'.';
}
function cleanOutput(value,secrets=[]){
 let text=String(value||'').replace(/[\x00-\x08\x0B-\x1F\x7F]/g,'');
 for(const s of secrets)if(typeof s==='string'&&s.length)text=text.split(s).join('[oculto]');
 // No encoded commands, private key material, or credential-bearing assignments in output.
 text=text.replace(/(-EncodedCommand\s+)[A-Za-z0-9+/=]+/gi,'$1[oculto]').replace(/-----BEGIN [^-]+PRIVATE KEY-----[\s\S]*?-----END [^-]+PRIVATE KEY-----/g,'[oculto]').replace(/((?:password|contrase(?:ñ|n)a|passphrase)\s*[:=]\s*)[^\r\n]+/gi,'$1[oculto]');
 return text.slice(0,8000);
}
module.exports={connectionError,exitMessage,cleanOutput};
