const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const router = express.Router();

// ─── Rate limiting de login (en memoria) ─────────────────────────────────────
const MAX_INTENTOS = 3;
const BLOQUEO_MS = 15 * 60 * 1000;
const loginAttempts = new Map();

function checkLoginBlock(username) {
  const estado = loginAttempts.get(username);
  if (!estado) return null;
  if (estado.bloqueadoHasta && Date.now() < estado.bloqueadoHasta) {
    const restante = Math.ceil((estado.bloqueadoHasta - Date.now()) / 1000 / 60);
    return `Cuenta bloqueada. Inténtalo de nuevo en ${restante} minuto(s).`;
  }
  if (estado.bloqueadoHasta && Date.now() >= estado.bloqueadoHasta) {
    loginAttempts.delete(username);
  }
  return null;
}

function registerFailedAttempt(username) {
  const estado = loginAttempts.get(username) || { intentos: 0, bloqueadoHasta: null };
  estado.intentos += 1;
  if (estado.intentos >= MAX_INTENTOS) {
    estado.bloqueadoHasta = Date.now() + BLOQUEO_MS;
  }
  loginAttempts.set(username, estado);
  return estado;
}

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) return res.status(400).json({ error: 'Faltan datos' });
  if (typeof username !== 'string' || typeof password !== 'string') return res.status(400).json({ error: 'Datos inválidos' });
  if (username.length > 64 || password.length > 128) return res.status(400).json({ error: 'Datos demasiado largos' });

  const bloqueado = checkLoginBlock(username);
  if (bloqueado) return res.status(429).json({ error: bloqueado });

  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    const user = rows[0];

    if (!user || !bcrypt.compareSync(password, user.password)) {
      const estado = registerFailedAttempt(username);
      const restantes = MAX_INTENTOS - estado.intentos;
      const msg = estado.bloqueadoHasta
        ? 'Cuenta bloqueada durante 15 minutos por demasiados intentos fallidos.'
        : `Credenciales incorrectas. Intentos restantes: ${restantes}.`;
      return res.status(401).json({ error: msg });
    }

    loginAttempts.delete(username);
    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.role = user.role;
    res.json({ ok: true, username: user.username, role: user.role });
  } catch (e) {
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
