'use strict';
// Local test only. No local or production DB credentials are imported.
const crypto = require('node:crypto');
process.env.LOCAL_PILOT='1';
delete process.env.DATABASE_URL;
process.env.PORT=process.env.PILOT_PORT || '3100';
process.env.SESSION_SECRET=crypto.randomBytes(48).toString('hex');
process.env.PILOT_ADMIN_PASSWORD=crypto.randomBytes(12).toString('base64url');
console.log('\n=== GVAM | PILOTO LOCAL noVNC ===');
console.log('URL: http://127.0.0.1:' + process.env.PORT);
console.log('Usuario del portal: admin');
console.log('Clave temporal del portal: ' + process.env.PILOT_ADMIN_PASSWORD);
console.log('Datos en memoria; se pierden al cerrar. No es el portal de producción.\n');
require('./server');
