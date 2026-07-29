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
