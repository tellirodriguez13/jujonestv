const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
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

router.get('/partidos', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT p.*, COUNT(f.id)::int AS num_fotos
      FROM partidos p
      LEFT JOIN fotos f ON f.partido_id = p.id
      GROUP BY p.id
      ORDER BY p.created_at DESC
    `);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/partidos/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM partidos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    const fotos = await pool.query(
      'SELECT * FROM fotos WHERE partido_id = $1 ORDER BY orden ASC, created_at ASC',
      [req.params.id]
    );
    res.json({ ...rows[0], fotos: fotos.rows });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/config', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT clave, valor FROM config');
    const config = {};
    rows.forEach(r => { config[r.clave] = r.valor; });
    res.json(config);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/articulos', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, titulo, slug, imagen, contenido, created_at FROM articulos WHERE publicado = 1 ORDER BY created_at DESC'
    );
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/articulos/:slug', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM articulos WHERE slug = $1 AND publicado = 1',
      [req.params.slug]
    );
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── PARTIDOS ADMIN ───────────────────────────────────────────────────────────

router.post('/partidos', requireAuth, async (req, res) => {
  const { id, titulo, fecha, descripcion } = req.body;
  if (!id || !titulo) return res.status(400).json({ error: 'id y titulo son obligatorios' });
  if (!validateSlug(id)) return res.status(400).json({ error: 'El id solo puede contener minúsculas, números y guiones (máx. 100 caracteres)' });
  if (!validateString(titulo, 200)) return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 200 caracteres)' });
  if (!validateFecha(fecha)) return res.status(400).json({ error: 'Formato de fecha inválido' });
  if (descripcion && !validateString(descripcion, 2000)) return res.status(400).json({ error: 'La descripción es demasiado larga (máx. 2000 caracteres)' });
  try {
    await pool.query(
      'INSERT INTO partidos (id, titulo, fecha, descripcion) VALUES ($1, $2, $3, $4)',
      [id, titulo, fecha || null, descripcion || null]
    );
    res.json({ ok: true, id });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Ya existe un partido con ese id' });
    res.status(500).json({ error: e.message });
  }
});

router.put('/partidos/:id', requireAuth, async (req, res) => {
  const { titulo, fecha, descripcion, portada } = req.body;
  if (titulo !== undefined && !validateString(titulo, 200)) return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 200 caracteres)' });
  if (!validateFecha(fecha)) return res.status(400).json({ error: 'Formato de fecha inválido' });
  if (descripcion && !validateString(descripcion, 2000)) return res.status(400).json({ error: 'La descripción es demasiado larga (máx. 2000 caracteres)' });
  if (portada && !validateString(portada, 300)) return res.status(400).json({ error: 'Valor de portada inválido' });
  try {
    await pool.query(
      'UPDATE partidos SET titulo=$1, fecha=$2, descripcion=$3, portada=$4 WHERE id=$5',
      [titulo, fecha || null, descripcion || null, portada || null, req.params.id]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/partidos/:id', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM fotos WHERE partido_id = $1', [req.params.id]);
    await pool.query('DELETE FROM partidos WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/partidos/:id/fotos', requireAuth, upload.array('fotos', 200), async (req, res) => {
  const partidoId = req.params.id;
  try {
    const { rows } = await pool.query('SELECT * FROM partidos WHERE id = $1', [partidoId]);
    if (!rows[0]) return res.status(404).json({ error: 'Partido no encontrado' });
    const partido = rows[0];

    const inserted = [];
    for (const file of req.files) {
      await pool.query('INSERT INTO fotos (partido_id, filename) VALUES ($1, $2)', [partidoId, file.filename]);
      inserted.push(file.filename);
      if (!partido.portada) {
        await pool.query('UPDATE partidos SET portada = $1 WHERE id = $2', [file.filename, partidoId]);
        partido.portada = file.filename;
      }
    }
    res.json({ ok: true, count: inserted.length, files: inserted });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/fotos/:id', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM fotos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Foto no encontrada' });
    const foto = rows[0];
    const filePath = path.join(__dirname, '../../public/uploads/galeria', foto.partido_id, foto.filename);
    try { fs.unlinkSync(filePath); } catch (e) { /* ok */ }
    await pool.query('DELETE FROM fotos WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/fotos/:id/portada', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM fotos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Foto no encontrada' });
    const foto = rows[0];
    await pool.query('UPDATE partidos SET portada = $1 WHERE id = $2', [foto.filename, foto.partido_id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ARTÍCULOS ADMIN ──────────────────────────────────────────────────────────

router.get('/admin/articulos', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM articulos ORDER BY created_at DESC');
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/articulos', requireAuth, uploadArticulo.single('imagen'), async (req, res) => {
  const { titulo, contenido, publicado } = req.body;
  if (!titulo) return res.status(400).json({ error: 'titulo es obligatorio' });
  if (!validateString(titulo, 300)) return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 300 caracteres)' });
  if (!validatePublicado(publicado)) return res.status(400).json({ error: 'El campo publicado debe ser 0 o 1' });
  if (contenido && typeof contenido !== 'string') return res.status(400).json({ error: 'Contenido inválido' });

  const slug = titulo
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .substring(0, 80);

  const imagen = req.file ? `/uploads/articulos/${req.file.filename}` : null;

  try {
    const { rows } = await pool.query(
      'INSERT INTO articulos (titulo, slug, contenido, imagen, publicado) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [titulo, slug, contenido || '', imagen, publicado === '1' ? 1 : 0]
    );
    res.json({ ok: true, id: rows[0].id, slug });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/articulos/:id', requireAuth, uploadArticulo.single('imagen'), async (req, res) => {
  const { titulo, contenido, publicado } = req.body;
  if (titulo !== undefined && !validateString(titulo, 300)) return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 300 caracteres)' });
  if (!validatePublicado(publicado)) return res.status(400).json({ error: 'El campo publicado debe ser 0 o 1' });
  if (contenido !== undefined && typeof contenido !== 'string') return res.status(400).json({ error: 'Contenido inválido' });

  try {
    const { rows } = await pool.query('SELECT * FROM articulos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    const articulo = rows[0];
    const imagen = req.file ? `/uploads/articulos/${req.file.filename}` : articulo.imagen;

    await pool.query(
      'UPDATE articulos SET titulo=$1, contenido=$2, publicado=$3, imagen=$4, updated_at=NOW() WHERE id=$5',
      [
        titulo || articulo.titulo,
        contenido !== undefined ? contenido : articulo.contenido,
        publicado !== undefined ? (publicado === '1' ? 1 : 0) : articulo.publicado,
        imagen,
        req.params.id
      ]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/articulos/:id', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM articulos WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── CONFIG ADMIN ─────────────────────────────────────────────────────────────

router.put('/config', requireAuth, async (req, res) => {
  const updates = req.body;
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return res.status(400).json({ error: 'Body inválido' });
  }
  const error = validateConfig(updates);
  if (error) return res.status(400).json({ error });
  try {
    for (const [k, v] of Object.entries(updates)) {
      await pool.query(
        'INSERT INTO config (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET valor = $2',
        [k, String(v)]
      );
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── USUARIOS ADMIN ───────────────────────────────────────────────────────────

router.get('/admin/usuarios', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, username, role, created_at FROM users ORDER BY created_at DESC');
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/admin/usuarios', requireAuth, requireAdmin, async (req, res) => {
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
  try {
    const hash = bcrypt.hashSync(password, 10);
    const { rows } = await pool.query(
      'INSERT INTO users (username, password, role) VALUES ($1, $2, $3) RETURNING id',
      [username, hash, userRole]
    );
    res.json({ ok: true, id: rows[0].id });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Ese nombre de usuario ya existe' });
    res.status(500).json({ error: e.message });
  }
});

router.put('/admin/usuarios/:id', requireAuth, requireAdmin, async (req, res) => {
  const { password, role } = req.body;
  if (password !== undefined && (typeof password !== 'string' || password.length < 8 || password.length > 128)) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres' });
  }
  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Usuario no encontrado' });
    const user = rows[0];

    if (user.username === 'admin' && role && role !== 'admin') {
      return res.status(403).json({ error: 'No se puede cambiar el rol del admin principal' });
    }
    const validRoles = ['admin', 'redactor'];
    const newRole = validRoles.includes(role) ? role : user.role;

    if (password) {
      const hash = bcrypt.hashSync(password, 10);
      await pool.query('UPDATE users SET password=$1, role=$2 WHERE id=$3', [hash, newRole, req.params.id]);
    } else {
      await pool.query('UPDATE users SET role=$1 WHERE id=$2', [newRole, req.params.id]);
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/admin/usuarios/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Usuario no encontrado' });
    if (rows[0].username === 'admin') return res.status(403).json({ error: 'No se puede eliminar el admin principal' });
    await pool.query('DELETE FROM users WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
