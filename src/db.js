const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');
```

const DB_PATH = path.join(__dirname, '../jujonestv.db');
const db = new Database(DB_PATH);

// Enable WAL mode for performance
db.pragma('journal_mode = WAL');

// ─── Schema ───────────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    username   TEXT UNIQUE NOT NULL,
    password   TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS partidos (
    id          TEXT PRIMARY KEY,
    titulo      TEXT NOT NULL,
    fecha       TEXT,
    descripcion TEXT,
    portada     TEXT,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS fotos (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    partido_id TEXT NOT NULL,
    filename   TEXT NOT NULL,
    orden      INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (partido_id) REFERENCES partidos(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS articulos (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo     TEXT NOT NULL,
    slug       TEXT UNIQUE NOT NULL,
    contenido  TEXT,
    imagen     TEXT,
    publicado  INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS config (
    clave TEXT PRIMARY KEY,
    valor TEXT NOT NULL
  );
`);

// ─── Seed admin user ──────────────────────────────────────────────────────────

const adminExists = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
if (!adminExists) {
  const hash = bcrypt.hashSync('jujonestv2026', 10);
  db.prepare('INSERT INTO users (username, password) VALUES (?, ?)').run('admin', hash);
  console.log('✅ Admin creado: admin / jujonestv2026');
}

// ─── Seed config ─────────────────────────────────────────────────────────────

const configDefaults = [
  ['stat_videos', '+120'],
  ['stat_clubes', '35'],
  ['stat_reproducciones', '4M+'],
  ['stat_porcentaje', '100%'],
  ['youtube_channel_id', 'UCqQhqzgZnTCtHaxCFv6wRhw'],
  ['youtube_handle', 'jujonestv'],
];
const insertConfig = db.prepare('INSERT OR IGNORE INTO config (clave, valor) VALUES (?, ?)');
configDefaults.forEach(([k, v]) => insertConfig.run(k, v));

// ─── Seed partido inicial ─────────────────────────────────────────────────────

const partidoExists = db.prepare('SELECT id FROM partidos WHERE id = ?').get('recreativo-vs-real-jaen');
if (!partidoExists) {
  db.prepare(`
    INSERT INTO partidos (id, titulo, fecha, descripcion, portada)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    'recreativo-vs-real-jaen',
    'Recreativo de Huelva vs Real Jaén',
    '21/03/2026',
    'Partido de la jornada en el Estadio Colombino.',
    null
  );
}

module.exports = db;
