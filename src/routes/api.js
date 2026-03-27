const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('../db');
const { requireAuth } = require('../middleware');

const router = express.Router();

// ─── Multer config ────────────────────────────────────────────────────────────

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
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  }
});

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

// ─── PUBLIC ENDPOINTS ─────────────────────────────────────────────────────────

// GET /api/partidos — lista de partidos con conteo de fotos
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

// GET /api/partidos/:id — detalle de un partido con fotos
router.get('/partidos/:id', (req, res) => {
  const partido = db.prepare('SELECT * FROM partidos WHERE id = ?').get(req.params.id);
  if (!partido) return res.status(404).json({ error: 'No encontrado' });

  const fotos = db.prepare(
    'SELECT * FROM fotos WHERE partido_id = ? ORDER BY orden ASC, created_at ASC'
  ).all(req.params.id);

  res.json({ ...partido, fotos });
});

// GET /api/config — configuración pública (stats etc.)
router.get('/config', (req, res) => {
  const rows = db.prepare('SELECT clave, valor FROM config').all();
  const config = {};
  rows.forEach(r => { config[r.clave] = r.valor; });
  res.json(config);
});

// GET /api/articulos — artículos publicados
router.get('/articulos', (req, res) => {
  const articulos = db.prepare(
    'SELECT id, titulo, slug, imagen, created_at FROM articulos WHERE publicado = 1 ORDER BY created_at DESC'
  ).all();
  res.json(articulos);
});

// GET /api/articulos/:slug
router.get('/articulos/:slug', (req, res) => {
  const articulo = db.prepare(
    'SELECT * FROM articulos WHERE slug = ? AND publicado = 1'
  ).get(req.params.slug);
  if (!articulo) return res.status(404).json({ error: 'No encontrado' });
  res.json(articulo);
});

// ─── ADMIN ENDPOINTS (requieren auth) ────────────────────────────────────────

// POST /api/partidos — crear partido
router.post('/partidos', requireAuth, (req, res) => {
  const { id, titulo, fecha, descripcion } = req.body;
  if (!id || !titulo) return res.status(400).json({ error: 'id y titulo son obligatorios' });

  // Validate id format (slug)
  if (!/^[a-z0-9-]+$/.test(id)) {
    return res.status(400).json({ error: 'El id solo puede contener minúsculas, números y guiones' });
  }

  try {
    db.prepare(
      'INSERT INTO partidos (id, titulo, fecha, descripcion) VALUES (?, ?, ?, ?)'
    ).run(id, titulo, fecha || null, descripcion || null);
    res.json({ ok: true, id });
  } catch (e) {
    if (e.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Ya existe un partido con ese id' });
    }
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/partidos/:id — editar partido
router.put('/partidos/:id', requireAuth, (req, res) => {
  const { titulo, fecha, descripcion, portada } = req.body;
  db.prepare(
    'UPDATE partidos SET titulo=?, fecha=?, descripcion=?, portada=? WHERE id=?'
  ).run(titulo, fecha || null, descripcion || null, portada || null, req.params.id);
  res.json({ ok: true });
});

// DELETE /api/partidos/:id — eliminar partido y sus fotos
router.delete('/partidos/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM fotos WHERE partido_id = ?').run(req.params.id);
  db.prepare('DELETE FROM partidos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// POST /api/partidos/:id/fotos — subir fotos a un partido
router.post('/partidos/:id/fotos', requireAuth, upload.array('fotos', 200), (req, res) => {
  const partidoId = req.params.id;
  const partido = db.prepare('SELECT * FROM partidos WHERE id = ?').get(partidoId);
  if (!partido) return res.status(404).json({ error: 'Partido no encontrado' });

  const insert = db.prepare('INSERT INTO fotos (partido_id, filename) VALUES (?, ?)');
  const inserted = [];

  req.files.forEach(file => {
    insert.run(partidoId, file.filename);
    inserted.push(file.filename);

    // Si no hay portada, usar la primera foto
    if (!partido.portada) {
      db.prepare('UPDATE partidos SET portada = ? WHERE id = ?').run(file.filename, partidoId);
      partido.portada = file.filename;
    }
  });

  res.json({ ok: true, count: inserted.length, files: inserted });
});

// DELETE /api/fotos/:id — eliminar una foto
router.delete('/fotos/:id', requireAuth, (req, res) => {
  const foto = db.prepare('SELECT * FROM fotos WHERE id = ?').get(req.params.id);
  if (!foto) return res.status(404).json({ error: 'Foto no encontrada' });

  // Delete file from disk
  const filePath = path.join(
    __dirname, '../../public/uploads/galeria', foto.partido_id, foto.filename
  );
  try { fs.unlinkSync(filePath); } catch (e) { /* file might not exist */ }

  db.prepare('DELETE FROM fotos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// PUT /api/fotos/:id/portada — marcar como portada del partido
router.put('/fotos/:id/portada', requireAuth, (req, res) => {
  const foto = db.prepare('SELECT * FROM fotos WHERE id = ?').get(req.params.id);
  if (!foto) return res.status(404).json({ error: 'Foto no encontrada' });

  db.prepare('UPDATE partidos SET portada = ? WHERE id = ?').run(foto.filename, foto.partido_id);
  res.json({ ok: true });
});

// ─── ARTÍCULOS ADMIN ──────────────────────────────────────────────────────────

// GET /api/admin/articulos — todos (incl. borradores)
router.get('/admin/articulos', requireAuth, (req, res) => {
  const articulos = db.prepare('SELECT * FROM articulos ORDER BY created_at DESC').all();
  res.json(articulos);
});

// POST /api/articulos — crear artículo
router.post('/articulos', requireAuth, uploadArticulo.single('imagen'), (req, res) => {
  const { titulo, contenido, publicado } = req.body;
  if (!titulo) return res.status(400).json({ error: 'titulo es obligatorio' });

  const slug = titulo
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .substring(0, 80);

  const imagen = req.file ? `/uploads/articulos/${req.file.filename}` : null;

  try {
    const result = db.prepare(
      'INSERT INTO articulos (titulo, slug, contenido, imagen, publicado) VALUES (?, ?, ?, ?, ?)'
    ).run(titulo, slug, contenido || '', imagen, publicado === '1' ? 1 : 0);
    res.json({ ok: true, id: result.lastInsertRowid, slug });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/articulos/:id — editar artículo
router.put('/articulos/:id', requireAuth, uploadArticulo.single('imagen'), (req, res) => {
  const { titulo, contenido, publicado } = req.body;
  const imagen = req.file ? `/uploads/articulos/${req.file.filename}` : undefined;

  const articulo = db.prepare('SELECT * FROM articulos WHERE id = ?').get(req.params.id);
  if (!articulo) return res.status(404).json({ error: 'No encontrado' });

  db.prepare(`
    UPDATE articulos
    SET titulo=?, contenido=?, publicado=?, imagen=?, updated_at=CURRENT_TIMESTAMP
    WHERE id=?
  `).run(
    titulo || articulo.titulo,
    contenido !== undefined ? contenido : articulo.contenido,
    publicado !== undefined ? (publicado === '1' ? 1 : 0) : articulo.publicado,
    imagen !== undefined ? imagen : articulo.imagen,
    req.params.id
  );
  res.json({ ok: true });
});

// DELETE /api/articulos/:id
router.delete('/articulos/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM articulos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ─── CONFIG ADMIN ─────────────────────────────────────────────────────────────

// PUT /api/config — actualizar config
router.put('/config', requireAuth, (req, res) => {
  const updates = req.body; // { clave: valor, ... }
  const upsert = db.prepare('INSERT OR REPLACE INTO config (clave, valor) VALUES (?, ?)');
  Object.entries(updates).forEach(([k, v]) => upsert.run(k, String(v)));
  res.json({ ok: true });
});

module.exports = router;
