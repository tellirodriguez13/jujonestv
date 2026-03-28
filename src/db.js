const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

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
        id         SERIAL PRIMARY KEY,
        partido_id TEXT NOT NULL REFERENCES partidos(id) ON DELETE CASCADE,
        filename   TEXT NOT NULL,
        orden      INTEGER DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW()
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
    `);

    // Admin por defecto
    const adminRes = await client.query('SELECT id FROM users WHERE username = $1', ['admin']);
    if (adminRes.rows.length === 0) {
      const hash = bcrypt.hashSync('jujonestv2026', 10);
      await client.query(
        'INSERT INTO users (username, password, role) VALUES ($1, $2, $3)',
        ['admin', hash, 'admin']
      );
      console.log('Admin creado: admin / jujonestv2026');
    } else {
      await client.query("UPDATE users SET role = 'admin' WHERE username = 'admin' AND role != 'admin'");
    }

    // Config por defecto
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

    // Partido de ejemplo
    const partidoRes = await client.query('SELECT id FROM partidos WHERE id = $1', ['recreativo-vs-real-jaen']);
    if (partidoRes.rows.length === 0) {
      await client.query(
        'INSERT INTO partidos (id, titulo, fecha, descripcion, portada) VALUES ($1, $2, $3, $4, $5)',
        ['recreativo-vs-real-jaen', 'Recreativo de Huelva vs Real Jaen', '21/03/2026', 'Partido de la jornada en el Estadio Colombino.', null]
      );
    }

    console.log('Base de datos PostgreSQL lista');
  } finally {
    client.release();
  }
}

module.exports = { pool, initDB };
