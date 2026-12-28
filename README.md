# Dashboard de Tótems GVAM

Panel web donde cada cliente ve solo sus tótems (estado online/offline) y puede
ejecutar acciones remotas (reiniciar, reiniciar Chrome, ver estado) a través de
SSH. Las acciones se ejecutan siempre **desde el servidor**, nunca desde el
navegador del cliente — el cliente nunca ve ni puede cambiar la contraseña SSH.

Ahora dockerizado: un contenedor para la **aplicación** (Node/Express) y otro
para la **base de datos** (PostgreSQL), con un `docker-compose` para
desarrollo y otro para producción.

## Requisitos

- Docker y Docker Compose instalados en el servidor (puede ser el mismo
  hosting de GVAM, una VPS pequeña, o un PC siempre encendido en la oficina).
- Ese servidor debe estar en la **misma red de ZeroTier** que los tótems (o
  tener ZeroTier instalado y unido a la red), para poder alcanzar sus IPs
  por SSH.

## Primer arranque

```bash
cd totem-dashboard
cp .env.example .env
```

Abre `.env` y cambia al menos `POSTGRES_PASSWORD` y `SESSION_SECRET` por
valores tuyos (no dejes los de ejemplo). El resto de valores por defecto
funcionan tal cual.

### Desarrollo (con hot-reload)

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

El código de `public/`, `server.js`, etc. está montado como volumen — al
guardar un cambio, `nodemon` reinicia el servidor solo, sin reconstruir la
imagen.

### Producción

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d
```

Construye una imagen optimizada (sin `nodemon` ni dependencias de
desarrollo), sin montar el código como volumen, y con reinicio automático
(`restart: always`) si el contenedor se cae o el servidor arranca de nuevo.

Para ver los logs: `docker compose logs -f app`
Para pararlo: `docker compose down` (los datos de Postgres persisten en el
volumen `db_data`, no se borran)

## Primer usuario

Al arrancar por primera vez, la app crea las tablas en Postgres y un
usuario administrador:

```
usuario:    admin
contraseña: cambiar123
```

**Cambia esa contraseña cuanto antes**: entra como admin → pestaña
"Ajustes" → sección "Mi contraseña" → pon la actual (`cambiar123`) y la
nueva.

Por defecto la app escucha en el puerto que pongas en `APP_PORT` del
`.env` (3000 por defecto): abre `http://IP-DEL-SERVIDOR:3000`

## Uso

1. Entra como **admin** (`/index.html` → admin / cambiar123)
2. Crea un cliente (ej. "Ayuntamiento de Ávila", usuario `avila`, una clave)
3. Da de alta la red de ZeroTier del tótem en la pestaña "Redes"
4. Crea cada tótem: nombre, ubicación, su IP de ZeroTier, la red a la que
   pertenece, usuario SSH (normalmente `Admin`), su contraseña SSH (`9988`
   si seguís ese estándar), y a qué cliente pertenece
5. Dale al cliente su usuario y contraseña — cuando entre, solo verá sus
   propios tótems

## Seguridad — antes de poner esto en producción de verdad

- Usa un `SESSION_SECRET` y `POSTGRES_PASSWORD` únicos y largos en `.env`
  (nunca los de `.env.example`)
- Sirve esto **por HTTPS** (con un proxy tipo Nginx o Caddy + Let's
  Encrypt, o detrás de Cloudflare) — si no, las contraseñas viajan en claro
- Cambia la contraseña del admin nada más instalar
- Las contraseñas SSH de los tótems se guardan en Postgres para poder
  usarlas al conectar — protege bien el acceso a ese servidor (firewall,
  solo tú con acceso SSH/RDP a él, `.env` fuera de git)
- Las acciones disponibles están en una lista cerrada (whitelist) en
  `server.js`, variable `ACCIONES` — el cliente nunca puede mandar un
  comando arbitrario, solo elegir uno de los botones que tú definas ahí
- El servidor pide confirmación (modal propio) antes de ejecutar comandos
  marcados como `destructive: true`, para evitar reinicios accidentales
  en tótems de producción

## Backups de la base de datos

Los datos viven en el volumen Docker `db_data`. Para hacer un volcado:

```bash
docker compose exec db pg_dump -U $POSTGRES_USER $POSTGRES_DB > backup.sql
```

Y para restaurar:

```bash
cat backup.sql | docker compose exec -T db psql -U $POSTGRES_USER $POSTGRES_DB
```

## Añadir más acciones

Edita el objeto `ACCIONES` en `server.js`:

```js
const ACCIONES = {
  reiniciar_totem: { label: 'Reiniciar tótem', cmd: 'shutdown /r /t 5', admin_only: false, destructive: true },
  ver_estado:      { label: 'Ver estado del equipo', cmd: 'echo %COMPUTERNAME% && whoami', admin_only: false, destructive: false },
  // añade aqui las que necesites
};
```

- `admin_only: true` → solo la ve el administrador, no los clientes
- `destructive: true` → pide confirmación antes de ejecutarla

Cada clave nueva aparece automáticamente como botón en el dashboard,
sin tocar el HTML. Tras cambiar `server.js`, reinicia el contenedor:
`docker compose restart app` (en dev, `nodemon` ya lo hace solo).

## Estructura del proyecto

```
totem-dashboard/
├── Dockerfile              # multi-stage: base / dev / prod
├── docker-compose.yml       # servicios base (db + app)
├── docker-compose.dev.yml   # override de desarrollo (hot-reload)
├── docker-compose.prod.yml  # override de produccion
├── .env.example             # plantilla de variables de entorno
├── db.js                    # conexion a Postgres + esquema + seed admin
├── server.js                # API Express + logica de SSH
└── public/                  # frontend (HTML/CSS/JS planos, sin build step)
```

## Piloto local de control gráfico (rama de pruebas)

**No desplegar esta rama en el servidor de empresa.** El modo piloto se ejecuta
exclusivamente en `127.0.0.1:3100`, utiliza PostgreSQL embebido PGlite persistente en la carpeta local y no descarga ni modifica redes ZeroTier. No contiene datos de la
empresa ni contraseñas de tótems. No modifica la base de datos de producción.
La aplicación habitual (npm start/Docker) tiene el visor deshabilitado.

### Arranque en Windows, desde el PC de soporte conectado a ZeroTier

1. Instala Node.js 20 o superior si no lo tienes, y asegúrate de que el cliente
   OpenSSH de Windows está disponible (`ssh` y `ssh-keygen`).
2. Clona la rama `pilot/control-remoto-novnc` en una carpeta nueva. Ejecuta
   `INICIAR-PILOTO.bat`. Alternativamente: `npm ci` y `npm run pilot`.
3. Abre http://127.0.0.1:3100. En el primer arranque, la consola pide definir y confirmar la contraseña
   fija de **admin**. Queda guardada como hash bcrypt en un archivo local
   excluido de Git; no se imprime. Después, entra con esa misma contraseña.
   El piloto conserva su propia base y el hash de administrador en esta carpeta.
   Si necesitas cambiarla, usa Ajustes o, con el piloto detenido, elimina
   el archivo local `.pilot-admin-hash` y arranca otra vez. No reutilices
   una contraseña débil en producción.
4. En Redes añade el ID de la red de pruebas a mano. No necesitas usar el
   token de ZeroTier ni sincronizar dispositivos.
5. En Tótems añade únicamente el Windows autorizado de pruebas: nombre, IP
   ZeroTier, red, usuario y contraseña SSH reales (las contraseñas SSH se cifran en la base local). No se requiere crear un cliente. Confirma su estado.
6. Antes de abrir Control remoto, comprueba la huella SSH con el dispositivo
   de pruebas y conecta una vez con OpenSSH desde la misma cuenta Windows que
   arranca el panel. El piloto exige una entrada correspondiente en el archivo
   `.ssh/known_hosts` del usuario; no acepta automáticamente una huella nueva
   ni una huella modificada. No desactives la verificación.
7. En Tótems (o en la lista de un cliente, como administrador), pulsa **Control
   remoto**. Conecta, introduce la contraseña VNC del servidor TightVNC. Por
   defecto el visor está en solo lectura: desmarca si estás autorizado a manejar
   el equipo. Incluye Ctrl+Alt+Supr, pantalla completa y reconexión automática
   acotada tras un corte inesperado.
8. Termina con Desconectar; cierra la ventana de consola de Node; los datos locales se conservan. No hay que reabrir el túnel manual de PowerShell.

El backend abre un canal SSH hacia 127.0.0.1:5900 **en el tótem seleccionado**.
Nunca abre el puerto VNC al navegador o a Internet, verifica la sesión de
administrador y el origen, limita conexiones, comprueba la huella SSH y cierra
el canal al salir. La contraseña VNC se solicita en la pestaña y solo se conserva
en memoria para reintentos; no se incluye en el URL. La contraseña SSH se almacena cifrada con AES-256-GCM y una clave local excluida de Git. Los registros del túnel no incluyen claves.

### Comprobaciones antes de cualquier despliegue de empresa

- `npm test`: prueba sintética del portal, permisos admin, origen WebSocket,
  verificación de identidad, canal SSH a RFB de prueba y reconexión.
- En el equipo físico: conectar en modo kiosco; probar ratón, teclado y
  Ctrl+Alt+Supr; cerrar visor; reiniciar el tótem de pruebas previa autorización;
  verificar reconexión y acceso directo a puerto 5900 rechazado.
- Reconciliar esta rama con el código real de producción, revisar autenticación,
  permisos/asignación, registro de conexiones, almacenamiento cifrado de
  credenciales, verificación de huellas, caducidad de sesiones y HTTPS/WSS.
  Nunca copiar datos o credenciales de este piloto a un repositorio.
- El piloto solo funciona en el PC con acceso a la red ZeroTier. No crea una
  ruta pública ni se puede usar desde fuera.

### Centro de operaciones (ampliación de los cinco bloques)

El piloto usa una base PostgreSQL embebida persistente, **separada del Postgres
real de la empresa**, sin servidor adicional ni Docker. Los archivos
`.pilot-db/`, `.pilot-vault-key` y `.pilot-admin-hash` viven en el PC local,
no se suben a Git. No copies esos archivos al servidor de producción. Conserva
los archivos juntos si haces respaldo local protegido. El cifrado AES-GCM
protege las credenciales en la base, pero un usuario con acceso a ambas
carpetas puede descifrarlas: para producción usa una bóveda gestionada y ACL.

- Admin: todos los equipos, administración y alta de clientes/técnicos.
  El cliente conserva sus equipos y acciones limitadas. Un técnico sólo
  recibe acceso a los tótems que tiene asignados, independientemente del
  cliente propietario. En la pestaña Usuarios añade un usuario como Técnico y
  asígnalo desde Tótems. El administrador tiene Resumen, Clientes, Tótems, Usuarios, Redes y Ajustes integrados. Los clientes son centros/organizaciones sin credenciales propias y pueden tener varios usuarios. La migración local conserva las asignaciones anteriores y crea una organización por antigua cuenta de cliente; no modifica la versión de producción. La autenticación se verifica en servidor,
  no sólo en botones. El visor se autoriza de nuevo durante la sesión.
- Operaciones: agrupa y filtra por cliente/red/ubicación, estados de SSH,
  Chrome, ZeroTier y TightVNC, CPU/RAM/disco/uptime/temperatura cuando Windows
  proporciona datos, hora de última comprobación. La medición ACPI es de zona
  térmica, no necesariamente temperatura CPU. Los datos no disponibles son
  desconocidos; no se inventan cifras. Alertas de transición en el panel y
  registro de eventos local. Mantenimiento silencia alertas del equipo.
- Acciones: lista cerrada, diagnóstico, reinicio de Chrome (el supervisor
  del kiosco debe reabrirlo), reinicio VNC, reinicio/apagado del equipo;
  acciones múltiples de hasta diez equipos con confirmación y resultados
  individuales. Reiniciar SSH o Explorer en otra sesión queda excluido
  del piloto para evitar quedar sin acceso o interferir con el usuario.
- Instalación remota de TightVNC: sólo Admin, un equipo autorizado cada vez,
  credenciales VNC distintas de ocho caracteres, firma GlavSoft verificada,
  no se reemplaza una instalación existente, modo silencioso y puerto local.
  No se cambian firewall, SSH, ZeroTier o kiosco. Los argumentos MSI pueden
  aparecer en registros administrativos del Windows: usa claves dedicadas.
- Visor integrado: sesión autenticada, vista de sólo lectura inicial,
  control al habilitarlo, Ctrl+Alt+Supr (si el sistema remoto lo admite),
  pantalla completa, captura PNG sólo a petición del operador, reconexión
  acotada tras cortes. No se graban pantallas ni se abren puertos VNC.
- SSH: cada host debe estar verificado en `.ssh/known_hosts` del PC. Se
  admite contraseña o clave privada desde la carpeta .ssh del usuario;
  no se copia la clave privada al servidor ni al repositorio. El registro
  de operación no incluye claves ni volcados de salida. No hay alertas
  externas o acciones automáticas destructivas.
- Historial de accesos y operaciones persistente: los administradores
  visualizan todos los eventos, los técnicos solamente sus propios accesos
  y los eventos de los dispositivos que tienen asignados.

**Compatibilidad:** no se ha conectado este código al PostgreSQL de producción
ni al portal publicado; antes de fusionar, verificar la versión de empresa,
hacer backup y revisión de seguridad/migraciones, HTTPS/WSS, gestión de
sesiones, bóveda de secretos y permisos. Las nuevas funciones sólo están
habilitadas mediante `npm run pilot`. Una aplicación de producción necesita
sus propias pruebas de seguridad y aceptación.
