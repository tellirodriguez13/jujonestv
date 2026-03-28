const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const router = express.Router();

// ─── Rate limiting de login (en memoria) ─────────────────────────────────────
const MAX_INTENTOS = 3;
const BLOQUEO_MS = 15 * 60 * 1000; // 15 minutos
const loginAttempts = new Map(); // username → { intentos, bloqueadoHasta }

function checkLoginBlock(username) {
  const estado = loginAttempts.get(username);
  if (!estado) return null;
  if (estado.bloqueadoHasta && Date.now() < estado.bloqueadoHasta) {
    const restante = Math.ceil((estado.bloqueadoHasta - Date.now()) / 1000 / 60);
    return `Cuenta bloqueada. Inténtalo de nuevo en ${restante} minuto(s).`;
  }
  // Bloqueo expirado → limpiar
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
router.post('/login', (req, res) => {
  const { username, password } = req.body;

  // Validación básica de inputs
  if (!username || !password) {
    return res.status(400).json({ error: 'Faltan datos' });
  }
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Datos inválidos' });
  }
  if (username.length > 64 || password.length > 128) {
    return res.status(400).json({ error: 'Datos demasiado largos' });
  }

  // Comprobar si está bloqueado ANTES de consultar la BD
  const bloqueado = checkLoginBlock(username);
  if (bloqueado) {
    return res.status(429).json({ error: bloqueado });
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);

  // Respuesta genérica para no revelar si el usuario existe
  if (!user || !bcrypt.compareSync(password, user.password)) {
    const estado = registerFailedAttempt(username);
    const restantes = MAX_INTENTOS - estado.intentos;
    const msg = estado.bloqueadoHasta
      ? 'Cuenta bloqueada durante 15 minutos por demasiados intentos fallidos.'
      : `Credenciales incorrectas. Intentos restantes: ${restantes}.`;
    return res.status(401).json({ error: msg });
  }

  // Login correcto → resetear intentos
  loginAttempts.delete(username);

  req.session.userId = user.id;
  req.session.username = user.username;
  req.session.role = user.role;
  res.json({ ok: true, username: user.username, role: user.role });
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
