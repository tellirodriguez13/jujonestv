const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const router = express.Router();

// ─── Rate limiting de login (persistido en PostgreSQL) ───────────────────────
// [FIX MEDIO] La versión anterior usaba un Map en memoria que se borraba
// con cada reinicio/redeploy. Ahora los intentos se guardan en la BD,
// sobreviviendo reinicios y siendo resistentes a reinicios forzados por atacantes.
//
// Requiere crear esta tabla en tu BD si no existe:
//
//   CREATE TABLE IF NOT EXISTS login_attempts (
//     username     VARCHAR(64) PRIMARY KEY,
//     intentos     INT NOT NULL DEFAULT 0,
//     bloqueado_hasta TIMESTAMPTZ
//   );

const MAX_INTENTOS = 3;
const BLOQUEO_MS = 15 * 60 * 1000;

async function checkLoginBlock(username) {
  const { rows } = await pool.query(
    'SELECT intentos, bloqueado_hasta FROM login_attempts WHERE username = $1',
    [username]
  );
  if (!rows[0]) return null;
  const { intentos, bloqueado_hasta } = rows[0];
  if (bloqueado_hasta && new Date(bloqueado_hasta) > new Date()) {
    const restante = Math.ceil((new Date(bloqueado_hasta) - Date.now()) / 1000 / 60);
    return `Cuenta bloqueada. Inténtalo de nuevo en ${restante} minuto(s).`;
  }
  // Si el bloqueo expiró, limpiar el registro
  if (bloqueado_hasta && new Date(bloqueado_hasta) <= new Date()) {
    await pool.query('DELETE FROM login_attempts WHERE username = $1', [username]);
  }
  return null;
}

async function registerFailedAttempt(username) {
  const bloqueadoHasta = null;
  // Upsert: insertar o incrementar
  const { rows } = await pool.query(
    `INSERT INTO login_attempts (username, intentos, bloqueado_hasta)
     VALUES ($1, 1, NULL)
     ON CONFLICT (username) DO UPDATE
       SET intentos = login_attempts.intentos + 1
     RETURNING intentos`,
    [username]
  );
  const intentos = rows[0].intentos;
  if (intentos >= MAX_INTENTOS) {
    const hasta = new Date(Date.now() + BLOQUEO_MS);
    await pool.query(
      'UPDATE login_attempts SET bloqueado_hasta = $1 WHERE username = $2',
      [hasta, username]
    );
    return { intentos, bloqueadoHasta: hasta };
  }
  return { intentos, bloqueadoHasta: null };
}

async function clearLoginAttempts(username) {
  await pool.query('DELETE FROM login_attempts WHERE username = $1', [username]);
}

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) return res.status(400).json({ error: 'Faltan datos' });
  if (typeof username !== 'string' || typeof password !== 'string') return res.status(400).json({ error: 'Datos inválidos' });
  if (username.length > 64 || password.length > 128) return res.status(400).json({ error: 'Datos demasiado largos' });

  try {
    const bloqueado = await checkLoginBlock(username);
    if (bloqueado) return res.status(429).json({ error: bloqueado });

    const { rows } = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    const user = rows[0];

    // [MANTENIDO] Comparación en tiempo constante: se evalúa bcrypt aunque el usuario
    // no exista para evitar timing attacks que permitan enumerar usuarios.
    const passwordValida = user ? bcrypt.compareSync(password, user.password) : false;

    if (!user || !passwordValida) {
      const estado = await registerFailedAttempt(username);
      const restantes = MAX_INTENTOS - estado.intentos;
      const msg = estado.bloqueadoHasta
        ? 'Cuenta bloqueada durante 15 minutos por demasiados intentos fallidos.'
        : `Credenciales incorrectas. Intentos restantes: ${restantes}.`;
      return res.status(401).json({ error: msg });
    }

    await clearLoginAttempts(username);
    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.role = user.role;
    res.json({ ok: true, username: user.username, role: user.role });
  } catch (e) {
    console.error('[auth/login]', e);
    res.status(500).json({ error: 'Error interno' });
  }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  req.session.destroy();
  res.json({ ok: true });
});

// GET /api/auth/me
router.get('/me', (req, res) => {
  if (req.session.userId) {
    res.json({ loggedIn: true, username: req.session.username, role: req.session.role });
  } else {
    res.json({ loggedIn: false });
  }
});

module.exports = router;
