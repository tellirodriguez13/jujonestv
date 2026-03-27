# 🎬 Jujones TV — Web App

Web app completa con backend Node.js, base de datos SQLite y panel de administración.

---

## Stack

- **Backend**: Node.js + Express
- **Base de datos**: SQLite (via `better-sqlite3`) — archivo único `jujonestv.db`
- **Subida de archivos**: Multer
- **Autenticación**: Sesiones + bcrypt
- **Frontend**: HTML/CSS/JS puro (sin frameworks)
- **Deploy recomendado**: Railway, Render, VPS (cualquier cosa que corra Node.js)

---

## Instalación

```bash
# 1. Instalar dependencias
npm install

# 2. Arrancar
npm start
```

La app arranca en **http://localhost:3000**

---

## Accesos

| URL | Descripción |
|-----|-------------|
| `http://localhost:3000` | Web pública |
| `http://localhost:3000/galeria` | Galería de partidos |
| `http://localhost:3000/admin` | Panel de administración |
| `http://localhost:3000/admin/login` | Login admin |

**Credenciales por defecto:**
- Usuario: `admin`
- Contraseña: `jujonestv2026`

> ⚠️ Cambia la contraseña en producción editando `src/db.js` antes del primer arranque, o cambiándola directamente en la base de datos.

---

## Estructura de archivos

```
jujonestv/
├── src/
│   ├── server.js          # Servidor principal Express
│   ├── db.js              # Base de datos SQLite + seed inicial
│   ├── middleware.js      # Auth middleware
│   └── routes/
│       ├── auth.js        # Login/logout/me
│       ├── api.js         # API REST (partidos, fotos, artículos, config)
│       └── admin.js       # Servir panel admin
├── public/
│   ├── index.html         # Página principal
│   ├── galeria.html       # Galería pública
│   ├── logo.png           # ← Pon aquí tu logo
│   └── uploads/
│       ├── galeria/       # Fotos de partidos (auto-creado)
│       └── articulos/     # Imágenes de artículos (auto-creado)
├── admin/
│   ├── index.html         # Panel admin (SPA)
│   └── login.html         # Página de login
├── jujonestv.db           # Base de datos (se crea al arrancar)
└── package.json
```

---

## Panel de administración

El panel (`/admin`) permite:

### ⚽ Galería / Partidos
- Crear un nuevo partido (con ID slug, título, fecha, descripción)
- Subir fotos por arrastrar y soltar o seleccionando archivos
- Eliminar fotos individualmente
- Marcar la foto de portada
- Editar datos del partido
- Eliminar partido completo

### 📝 Artículos
- Crear y editar artículos con imagen destacada
- Publicar o mantener como borrador
- Eliminar artículos

### ⚙️ Configuración
- Editar las estadísticas del hero (+120 vídeos, 35 clubes, etc.)
- Actualizar el Channel ID y handle de YouTube

---

## API REST

### Pública (sin auth)

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/partidos` | Lista de partidos |
| GET | `/api/partidos/:id` | Detalle + fotos de un partido |
| GET | `/api/articulos` | Artículos publicados |
| GET | `/api/articulos/:slug` | Artículo por slug |
| GET | `/api/config` | Configuración (stats, YouTube) |

### Admin (requiere sesión)

| Método | Ruta | Descripción |
|--------|------|-------------|
| POST | `/api/partidos` | Crear partido |
| PUT | `/api/partidos/:id` | Editar partido |
| DELETE | `/api/partidos/:id` | Eliminar partido |
| POST | `/api/partidos/:id/fotos` | Subir fotos |
| DELETE | `/api/fotos/:id` | Eliminar foto |
| PUT | `/api/fotos/:id/portada` | Marcar portada |
| GET | `/api/admin/articulos` | Todos los artículos (inc. borradores) |
| POST | `/api/articulos` | Crear artículo |
| PUT | `/api/articulos/:id` | Editar artículo |
| DELETE | `/api/articulos/:id` | Eliminar artículo |
| PUT | `/api/config` | Actualizar config |

---

## Deploy en Railway (recomendado, gratis)

1. Sube el proyecto a GitHub
2. Ve a [railway.app](https://railway.app) → New Project → Deploy from GitHub
3. Railway detecta Node.js automáticamente
4. En Variables de entorno añade:
   - `SESSION_SECRET` = una cadena aleatoria larga
   - `PORT` = 3000 (o Railway lo asigna automáticamente)
5. Para persistir la base de datos y uploads, añade un **Volume** en Railway montado en `/app`

## Deploy en Render

1. Sube a GitHub
2. New Web Service → conectar repo
3. Build command: `npm install`
4. Start command: `npm start`
5. Para persistir datos: añade un Disk en `/opt/render/project/src`

---

## Añadir un nuevo partido (flujo)

1. Entra al admin → Galería / Partidos → "Nuevo partido"
2. Rellena el ID (ej: `recreativo-vs-sevilla`), título, fecha y descripción
3. Haz clic en "Crear partido" — se abrirá automáticamente el editor
4. Arrastra las fotos o haz clic para seleccionarlas
5. Marca la foto de portada con ★
6. ¡Listo! Aparecerá en la web pública

---

## Variables de entorno opcionales

```env
PORT=3000
SESSION_SECRET=cambia-esto-por-algo-seguro-en-produccion
```
