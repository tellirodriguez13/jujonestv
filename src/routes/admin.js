const express = require('express');
const path = require('path');
const { requireAuth } = require('../middleware');

const router = express.Router();

router.get('/login', (req, res) => {
  if (req.session && req.session.userId) return res.redirect('/admin');
  res.sendFile(path.join(__dirname, '../../admin/login.html'));
});

router.get('/', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, '../../admin/index.html'));
});

router.get('/*', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, '../../admin/index.html'));
});

module.exports = router;
