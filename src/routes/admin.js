const express = require('express');
const path = require('path');
const { requireAuth } = require('../middleware');

const router = express.Router();

// El login está disponible sin autenticación (lógico).
// Si el usuario ya tiene sesión, lo redirige directamente al panel.
router.get('/login', (req, res) => {
  if (req.session && req.session.userId) return res.redirect('/admin');
  res.sendFile(path.join(__dirname, '../../admin/login.html'));
});

// Todas las demás rutas del panel requieren autenticación.
// requireAuth redirige al login si no hay sesión.
router.get('/', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, '../../admin/index.html'));
});

router.get('/*', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, '../../admin/index.html'));
});

module.exports = router;
