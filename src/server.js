const express = require('express');
const session = require('express-session');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const db = require('./db');
const authRouter = require('./routes/auth');
const apiRouter = require('./routes/api');
const adminRouter = require('./routes/admin');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'jujonestv-secret-2026',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false, maxAge: 24 * 60 * 60 * 1000 } // 24h
}));

// Static files
app.use(express.static(path.join(__dirname, '../public')));
app.use('/uploads', express.static(path.join(__dirname, '../public/uploads')));

// Routes
app.use('/api/auth', authRouter);
app.use('/api', apiRouter);
app.use('/admin', adminRouter);

// Pages
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.get('/galeria', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/galeria.html'));
});

app.get('/articulos', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/articulos.html'));
});

app.get('/articulos/:slug', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/articulos.html'));
});

// Start
app.listen(PORT, () => {
  console.log(`\n🎬 Jujones TV corriendo en http://localhost:${PORT}`);
  console.log(`📊 Panel admin: http://localhost:${PORT}/admin`);
  console.log(`📰 Artículos:   http://localhost:${PORT}/articulos`);
  console.log(`🔑 Usuario: admin | Contraseña: jujonestv2026\n`);
});
