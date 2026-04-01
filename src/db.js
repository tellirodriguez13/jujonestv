const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

// ─── Conexión a PostgreSQL ────────────────────────────────────────────────────
// Railway inyecta DATABASE_URL automáticamente cuando enlazas el servicio
// de PostgreSQL a tu proyecto. No necesitas configurar nada a mano.
if (!process.env.DATABASE_URL) {
  console.error('ERROR: La variable DATABASE_URL no está definida.');
  console.error('Asegúrate de haber enlazado el servicio de PostgreSQL en Railway.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }, // Necesario en Railway
});

// ─── Inicialización de tablas ─────────────────────────────────────────────────
async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id         SERIAL PRIMARY KEY,
        username   TEXT UNIQUE NOT NULL,
        password   TEXT NOT NULL,
        role       TEXT NOT NULL DEFAULT 'redactor',
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS partidos (
        id          TEXT PRIMARY KEY,
        titulo      TEXT NOT NULL,
        fecha       TEXT,
        descripcion TEXT,
        portada     TEXT,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS fotos (
        id            SERIAL PRIMARY KEY,
        partido_id    TEXT NOT NULL REFERENCES partidos(id) ON DELETE CASCADE,
        filename      TEXT NOT NULL,
        cloudinary_id TEXT,
        orden         INTEGER DEFAULT 0,
        created_at    TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS articulos (
        id         SERIAL PRIMARY KEY,
        titulo     TEXT NOT NULL,
        slug       TEXT UNIQUE NOT NULL,
        contenido  TEXT,
        imagen     TEXT,
        publicado  INTEGER DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS config (
        clave TEXT PRIMARY KEY,
        valor TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS login_attempts (
        username        VARCHAR(64) PRIMARY KEY,
        intentos        INT NOT NULL DEFAULT 0,
        bloqueado_hasta TIMESTAMPTZ
      );
    `);

    // Migración: añadir cloudinary_id si la tabla fotos ya existía sin esa columna
    await client.query(`
      ALTER TABLE fotos ADD COLUMN IF NOT EXISTS cloudinary_id TEXT;
    `);

    // ─── Config por defecto ───────────────────────────────────────────────────
    const configDefaults = [
      ['stat_videos', '+120'],
      ['stat_clubes', '35'],
      ['stat_reproducciones', '4M+'],
      ['stat_porcentaje', '100%'],
      ['youtube_channel_id', 'UCqQhqzgZnTCtHaxCFv6wRhw'],
      ['youtube_handle', 'jujonestv'],
    ];
    for (const [clave, valor] of configDefaults) {
      await client.query(
        'INSERT INTO config (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO NOTHING',
        [clave, valor]
      );
    }

    // ─── Admin por defecto ────────────────────────────────────────────────────
    // IMPORTANTE: cambia esta contraseña desde el panel de admin
    // en cuanto el deploy esté activo. No la dejes como está.
    const { rows } = await client.query(
      'SELECT id FROM users WHERE username = $1', ['admin']
    );
    if (rows.length === 0) {
      // Contraseña temporal — cámbiala inmediatamente tras el primer login
      const hash = bcrypt.hashSync('CambiaEsto2026!', 10);
      await client.query(
        'INSERT INTO users (username, password, role) VALUES ($1, $2, $3)',
        ['admin', hash, 'admin']
      );
      console.log('──────────────────────────────────────────────');
      console.log('Admin creado con contraseña temporal.');
      console.log('Usuario: admin');
      console.log('Contraseña: CambiaEsto2026!');
      console.log('CÁMBIALA DESDE EL PANEL EN CUANTO ENTRES.');
      console.log('──────────────────────────────────────────────');
    } else {
      // Asegurar que el admin tiene rol admin
      await client.query(
        "UPDATE users SET role = 'admin' WHERE username = 'admin' AND role != 'admin'"
      );
    }

    // ─── Partido de ejemplo ───────────────────────────────────────────────────
    await client.query(`
      INSERT INTO partidos (id, titulo, fecha, descripcion, portada)
      VALUES ('recreativo-vs-real-jaen', 'Recreativo de Huelva vs Real Jaen', '21/03/2026', 'Partido de la jornada en el Estadio Colombino.', null)
      ON CONFLICT (id) DO NOTHING
    `);

    console.log('Base de datos PostgreSQL inicializada correctamente.');
  } finally {
    client.release();
  }
}

module.exports = { pool, initDB };
