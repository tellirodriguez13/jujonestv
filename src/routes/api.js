const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { requireAuth, requireAdmin, validateString, validateSlug, validatePublicado, validateFecha, validateConfig } = require('../middleware');

const router = express.Router();

// ─── Multer: fotos de partidos ────────────────────────────────────────────────

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const partidoId = req.params.id || req.body.partido_id || 'tmp';
    const dir = path.join(__dirname, '../../public/uploads/galeria', partidoId);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const name = Date.now() + '-' + Math.round(Math.random() * 1e6) + ext;
    cb(null, name);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  }
});

// ─── Multer: imágenes de artículos ───────────────────────────────────────────

const uploadArticulo = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(__dirname, '../../public/uploads/articulos');
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname);
      cb(null, Date.now() + ext);
    }
  }),
  limits: { fileSize: 20 * 1024 * 1024 }
});

// ─── PUBLIC ───────────────────────────────────────────────────────────────────

router.get('/partidos', (req, res) => {
  const partidos = db.prepare(`
    SELECT p.*, COUNT(f.id) AS num_fotos
    FROM partidos p
    LEFT JOIN fotos f ON f.partido_id = p.id
    GROUP BY p.id
    ORDER BY p.created_at DESC
  `).all();
  res.json(partidos);
});

router.get('/partidos/:id', (req, res) => {
  const partido = db.prepare('SELECT * FROM partidos WHERE id = ?').get(req.params.id);
  if (!partido) return res.status(404).json({ error: 'No encontrado' });
  const fotos = db.prepare(
    'SELECT * FROM fotos WHERE partido_id = ? ORDER BY orden ASC, created_at ASC'
  ).all(req.params.id);
  res.json({ ...partido, fotos });
});

router.get('/config', (req, res) => {
  const rows = db.prepare('SELECT clave, valor FROM config').all();
  const config = {};
  rows.forEach(r => { config[r.clave] = r.valor; });
  res.json(config);
});

router.get('/articulos', (req, res) => {
  const articulos = db.prepare(
    'SELECT id, titulo, slug, imagen, contenido, created_at FROM articulos WHERE publicado = 1 ORDER BY created_at DESC'
  ).all();
  res.json(articulos);
});

router.get('/articulos/:slug', (req, res) => {
  const articulo = db.prepare(
    'SELECT * FROM articulos WHERE slug = ? AND publicado = 1'
  ).get(req.params.slug);
  if (!articulo) return res.status(404).json({ error: 'No encontrado' });
  res.json(articulo);
});

// ─── PARTIDOS ADMIN ───────────────────────────────────────────────────────────

router.post('/partidos', requireAuth, (req, res) => {
  const { id, titulo, fecha, descripcion } = req.body;
  if (!id || !titulo) return res.status(400).json({ error: 'id y titulo son obligatorios' });
  if (!validateSlug(id)) {
    return res.status(400).json({ error: 'El id solo puede contener minúsculas, números y guiones (máx. 100 caracteres)' });
  }
  if (!validateString(titulo, 200)) {
    return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 200 caracteres)' });
  }
  if (!validateFecha(fecha)) {
    return res.status(400).json({ error: 'Formato de fecha inválido (se espera YYYY-MM-DD)' });
  }
  if (descripcion && !validateString(descripcion, 2000)) {
    return res.status(400).json({ error: 'La descripción es demasiado larga (máx. 2000 caracteres)' });
  }
  try {
    db.prepare('INSERT INTO partidos (id, titulo, fecha, descripcion) VALUES (?, ?, ?, ?)').run(id, titulo, fecha || null, descripcion || null);
    res.json({ ok: true, id });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Ya existe un partido con ese id' });
    res.status(500).json({ error: e.message });
  }
});

router.put('/partidos/:id', requireAuth, (req, res) => {
  const { titulo, fecha, descripcion, portada } = req.body;
  if (titulo !== undefined && !validateString(titulo, 200)) {
    return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 200 caracteres)' });
  }
  if (!validateFecha(fecha)) {
    return res.status(400).json({ error: 'Formato de fecha inválido' });
  }
  if (descripcion && !validateString(descripcion, 2000)) {
    return res.status(400).json({ error: 'La descripción es demasiado larga (máx. 2000 caracteres)' });
  }
  if (portada && !validateString(portada, 300)) {
    return res.status(400).json({ error: 'Valor de portada inválido' });
  }
  db.prepare('UPDATE partidos SET titulo=?, fecha=?, descripcion=?, portada=? WHERE id=?').run(titulo, fecha || null, descripcion || null, portada || null, req.params.id);
  res.json({ ok: true });
});

router.delete('/partidos/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM fotos WHERE partido_id = ?').run(req.params.id);
  db.prepare('DELETE FROM partidos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.post('/partidos/:id/fotos', requireAuth, upload.array('fotos', 200), (req, res) => {
  const partidoId = req.params.id;
  const partido = db.prepare('SELECT * FROM partidos WHERE id = ?').get(partidoId);
  if (!partido) return res.status(404).json({ error: 'Partido no encontrado' });

  const insert = db.prepare('INSERT INTO fotos (partido_id, filename) VALUES (?, ?)');
  const inserted = [];

  req.files.forEach(file => {
    insert.run(partidoId, file.filename);
    inserted.push(file.filename);
    if (!partido.portada) {
      db.prepare('UPDATE partidos SET portada = ? WHERE id = ?').run(file.filename, partidoId);
      partido.portada = file.filename;
    }
  });

  res.json({ ok: true, count: inserted.length, files: inserted });
});

router.delete('/fotos/:id', requireAuth, (req, res) => {
  const foto = db.prepare('SELECT * FROM fotos WHERE id = ?').get(req.params.id);
  if (!foto) return res.status(404).json({ error: 'Foto no encontrada' });
  const filePath = path.join(__dirname, '../../public/uploads/galeria', foto.partido_id, foto.filename);
  try { fs.unlinkSync(filePath); } catch (e) { /* ok */ }
  db.prepare('DELETE FROM fotos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.put('/fotos/:id/portada', requireAuth, (req, res) => {
  const foto = db.prepare('SELECT * FROM fotos WHERE id = ?').get(req.params.id);
  if (!foto) return res.status(404).json({ error: 'Foto no encontrada' });
  db.prepare('UPDATE partidos SET portada = ? WHERE id = ?').run(foto.filename, foto.partido_id);
  res.json({ ok: true });
});

// ─── ARTÍCULOS ADMIN ──────────────────────────────────────────────────────────

router.get('/admin/articulos', requireAuth, (req, res) => {
  const articulos = db.prepare('SELECT * FROM articulos ORDER BY created_at DESC').all();
  res.json(articulos);
});

router.post('/articulos', requireAuth, uploadArticulo.single('imagen'), (req, res) => {
  const { titulo, contenido, publicado } = req.body;
  if (!titulo) return res.status(400).json({ error: 'titulo es obligatorio' });
  if (!validateString(titulo, 300)) {
    return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 300 caracteres)' });
  }
  if (!validatePublicado(publicado)) {
    return res.status(400).json({ error: 'El campo publicado debe ser 0 o 1' });
  }
  if (contenido && typeof contenido !== 'string') {
    return res.status(400).json({ error: 'Contenido inválido' });
  }

  const slug = titulo
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .substring(0, 80);

  const imagen = req.file ? `/uploads/articulos/${req.file.filename}` : null;

  try {
    const result = db.prepare('INSERT INTO articulos (titulo, slug, contenido, imagen, publicado) VALUES (?, ?, ?, ?, ?)').run(titulo, slug, contenido || '', imagen, publicado === '1' ? 1 : 0);
    res.json({ ok: true, id: result.lastInsertRowid, slug });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.put('/articulos/:id', requireAuth, uploadArticulo.single('imagen'), (req, res) => {
  const { titulo, contenido, publicado } = req.body;
  if (titulo !== undefined && !validateString(titulo, 300)) {
    return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 300 caracteres)' });
  }
  if (!validatePublicado(publicado)) {
    return res.status(400).json({ error: 'El campo publicado debe ser 0 o 1' });
  }
  if (contenido !== undefined && typeof contenido !== 'string') {
    return res.status(400).json({ error: 'Contenido inválido' });
  }
  const imagen = req.file ? `/uploads/articulos/${req.file.filename}` : undefined;
  const articulo = db.prepare('SELECT * FROM articulos WHERE id = ?').get(req.params.id);
  if (!articulo) return res.status(404).json({ error: 'No encontrado' });

  db.prepare(`UPDATE articulos SET titulo=?, contenido=?, publicado=?, imagen=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(
    titulo || articulo.titulo,
    contenido !== undefined ? contenido : articulo.contenido,
    publicado !== undefined ? (publicado === '1' ? 1 : 0) : articulo.publicado,
    imagen !== undefined ? imagen : articulo.imagen,
    req.params.id
  );
  res.json({ ok: true });
});

router.delete('/articulos/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM articulos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ─── CONFIG ADMIN ─────────────────────────────────────────────────────────────

router.put('/config', requireAuth, (req, res) => {
  const updates = req.body;
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return res.status(400).json({ error: 'Body inválido' });
  }
  const error = validateConfig(updates);
  if (error) return res.status(400).json({ error });
  const upsert = db.prepare('INSERT OR REPLACE INTO config (clave, valor) VALUES (?, ?)');
  Object.entries(updates).forEach(([k, v]) => upsert.run(k, String(v)));
  res.json({ ok: true });
});

// ─── USUARIOS ADMIN (solo admin) ──────────────────────────────────────────────

// GET /api/admin/usuarios — listar todos los usuarios
router.get('/admin/usuarios', requireAuth, requireAdmin, (req, res) => {
  const users = db.prepare('SELECT id, username, role, created_at FROM users ORDER BY created_at DESC').all();
  res.json(users);
});

// POST /api/admin/usuarios — crear usuario redactor
router.post('/admin/usuarios', requireAuth, requireAdmin, (req, res) => {
  const { username, password, role } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'username y password son obligatorios' });
  if (!validateString(username, 64) || !/^[a-zA-Z0-9_.-]+$/.test(username)) {
    return res.status(400).json({ error: 'Username inválido (solo letras, números, _ . -; máx. 64 caracteres)' });
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres' });
  }

  const validRoles = ['admin', 'redactor'];
  const userRole = validRoles.includes(role) ? role : 'redactor';

  // No permitir crear otro admin salvo que el solicitante sea admin (ya lo es por requireAdmin)
  try {
    const hash = bcrypt.hashSync(password, 10);
    const result = db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)').run(username, hash, userRole);
    res.json({ ok: true, id: result.lastInsertRowid });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Ese nombre de usuario ya existe' });
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/admin/usuarios/:id — editar usuario (contraseña o rol)
router.put('/admin/usuarios/:id', requireAuth, requireAdmin, (req, res) => {
  const { password, role } = req.body;
  if (password !== undefined && (typeof password !== 'string' || password.length < 8 || password.length > 128)) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

  // Proteger al admin principal
  if (user.username === 'admin' && role && role !== 'admin') {
    return res.status(403).json({ error: 'No se puede cambiar el rol del admin principal' });
  }

  const validRoles = ['admin', 'redactor'];
  const newRole = validRoles.includes(role) ? role : user.role;

  if (password) {
    const hash = bcrypt.hashSync(password, 10);
    db.prepare('UPDATE users SET password=?, role=? WHERE id=?').run(hash, newRole, req.params.id);
  } else {
    db.prepare('UPDATE users SET role=? WHERE id=?').run(newRole, req.params.id);
  }
  res.json({ ok: true });
});

// DELETE /api/admin/usuarios/:id — eliminar usuario
router.delete('/admin/usuarios/:id', requireAuth, requireAdmin, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  if (user.username === 'admin') return res.status(403).json({ error: 'No se puede eliminar el admin principal' });
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

module.exports = router;
