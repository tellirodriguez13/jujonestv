const express = require('express');
const multer = require('multer');
const path = require('path');
const bcrypt = require('bcryptjs');
const cloudinary = require('cloudinary').v2;
const { pool } = require('../db');
const {
  requireAuth, requireAdmin,
  validateString, validateSlug, validatePublicado, validateFecha, validateConfig,
} = require('../middleware');

const router = express.Router();

// ─── Cloudinary ───────────────────────────────────────────────────────────────
// Variables de entorno requeridas en Railway:
//   CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure:     true,
});

// ─── Sanitizador HTML ─────────────────────────────────────────────────────────
let sanitizeHtml;
try {
  sanitizeHtml = require('sanitize-html');
} catch {
  sanitizeHtml = (html) => {
    if (typeof html !== 'string') return '';
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
      .replace(/on\w+="[^"]*"/gi, '')
      .replace(/on\w+='[^']*'/gi, '')
      .replace(/javascript:/gi, '');
  };
}

const SANITIZE_OPTS = {
  allowedTags: [
    'h1','h2','h3','h4','h5','h6','p','br','ul','ol','li',
    'strong','em','a','img','blockquote','code','pre','table',
    'thead','tbody','tr','th','td','span','div','figure','figcaption',
  ],
  allowedAttributes: {
    'a':   ['href', 'target', 'rel'],
    'img': ['src', 'alt', 'width', 'height'],
    '*':   ['class'],
  },
  transformTags: {
    'a': (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, rel: 'noopener noreferrer' },
    }),
  },
};

// ─── Multer: memoria (los archivos se suben a Cloudinary, no al disco) ────────
const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const ALLOWED_MIMES      = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const storage = multer.memoryStorage();

function fileFilter(req, file, cb) {
  const ext  = path.extname(file.originalname).toLowerCase();
  const mime = file.mimetype;
  cb(null, ALLOWED_EXTENSIONS.includes(ext) && ALLOWED_MIMES.includes(mime));
}

const upload         = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 }, fileFilter });
const uploadArticulo = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 }, fileFilter });

// ─── Helper: subir buffer a Cloudinary ───────────────────────────────────────
function subirACloudinary(buffer, folder) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: 'image' },
      (err, result) => {
        if (err) return reject(err);
        resolve(result);
      }
    );
    stream.end(buffer);
  });
}

// ─── Helper: error interno seguro ────────────────────────────────────────────
function serverError(res, context, err) {
  console.error(`[api/${context}]`, err);
  res.status(500).json({ error: 'Error interno del servidor' });
}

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
  } catch (e) { serverError(res, 'partidos/list', e); }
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
  } catch (e) { serverError(res, 'partidos/get', e); }
});

router.get('/config', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT clave, valor FROM config');
    const config = {};
    rows.forEach(r => { config[r.clave] = r.valor; });
    res.json(config);
  } catch (e) { serverError(res, 'config/get', e); }
});

router.get('/articulos', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, titulo, slug, imagen, contenido, created_at FROM articulos WHERE publicado = 1 ORDER BY created_at DESC'
    );
    res.json(rows);
  } catch (e) { serverError(res, 'articulos/list', e); }
});

router.get('/articulos/:slug', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM articulos WHERE slug = $1 AND publicado = 1',
      [req.params.slug]
    );
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    res.json(rows[0]);
  } catch (e) { serverError(res, 'articulos/get', e); }
});

// ─── PARTIDOS ADMIN ───────────────────────────────────────────────────────────

router.post('/partidos', requireAuth, requireAdmin, async (req, res) => {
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
    serverError(res, 'partidos/create', e);
  }
});

router.put('/partidos/:id', requireAuth, requireAdmin, async (req, res) => {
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
  } catch (e) { serverError(res, 'partidos/update', e); }
});

router.delete('/partidos/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    // Borrar fotos del partido en Cloudinary antes de eliminar de BD
    const { rows: fotos } = await pool.query('SELECT * FROM fotos WHERE partido_id = $1', [req.params.id]);
    for (const foto of fotos) {
      if (foto.cloudinary_id) {
        try { await cloudinary.uploader.destroy(foto.cloudinary_id); } catch {}
      }
    }
    await pool.query('DELETE FROM fotos WHERE partido_id = $1', [req.params.id]);
    await pool.query('DELETE FROM partidos WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { serverError(res, 'partidos/delete', e); }
});

// ─── FOTOS ────────────────────────────────────────────────────────────────────

router.post('/partidos/:id/fotos', requireAuth, requireAdmin, upload.array('fotos', 200), async (req, res) => {
  const partidoId = req.params.id;

  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: 'No se subió ningún archivo válido' });
  }

  try {
    const { rows } = await pool.query('SELECT * FROM partidos WHERE id = $1', [partidoId]);
    if (!rows[0]) return res.status(404).json({ error: 'Partido no encontrado' });
    const partido = rows[0];

    const inserted  = [];
    const rechazados = [];

    for (const file of req.files) {
      try {
        const result = await subirACloudinary(file.buffer, `jujonestv/galeria/${partidoId}`);
        // Guardamos la URL y el public_id para poder borrar de Cloudinary después
        await pool.query(
          'INSERT INTO fotos (partido_id, filename, cloudinary_id) VALUES ($1, $2, $3)',
          [partidoId, result.secure_url, result.public_id]
        );
        inserted.push(result.secure_url);
        if (!partido.portada) {
          await pool.query('UPDATE partidos SET portada = $1 WHERE id = $2', [result.secure_url, partidoId]);
          partido.portada = result.secure_url;
        }
      } catch (uploadErr) {
        console.error('[api/fotos] Error subiendo a Cloudinary:', uploadErr);
        rechazados.push(file.originalname);
      }
    }

    if (inserted.length === 0) {
      return res.status(500).json({ error: 'No se pudo subir ningún archivo' });
    }

    res.json({ ok: true, count: inserted.length, files: inserted, rechazados });
  } catch (e) { serverError(res, 'fotos/upload', e); }
});

router.delete('/fotos/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM fotos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Foto no encontrada' });
    const foto = rows[0];
    // Borrar de Cloudinary usando el public_id guardado
    if (foto.cloudinary_id) {
      try { await cloudinary.uploader.destroy(foto.cloudinary_id); } catch {}
    }
    await pool.query('DELETE FROM fotos WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { serverError(res, 'fotos/delete', e); }
});

router.put('/fotos/:id/portada', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM fotos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Foto no encontrada' });
    const foto = rows[0];
    await pool.query('UPDATE partidos SET portada = $1 WHERE id = $2', [foto.filename, foto.partido_id]);
    res.json({ ok: true });
  } catch (e) { serverError(res, 'fotos/portada', e); }
});

// ─── ARTÍCULOS ADMIN ──────────────────────────────────────────────────────────

router.get('/admin/articulos', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM articulos ORDER BY created_at DESC');
    res.json(rows);
  } catch (e) { serverError(res, 'admin/articulos/list', e); }
});

router.post('/articulos', requireAuth, uploadArticulo.single('imagen'), async (req, res) => {
  const { titulo, contenido, publicado } = req.body;
  if (!titulo) return res.status(400).json({ error: 'titulo es obligatorio' });
  if (!validateString(titulo, 300)) return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 300 caracteres)' });
  if (!validatePublicado(publicado)) return res.status(400).json({ error: 'El campo publicado debe ser 0 o 1' });
  if (contenido && typeof contenido !== 'string') return res.status(400).json({ error: 'Contenido inválido' });

  const contenidoSanitizado = contenido ? sanitizeHtml(contenido, SANITIZE_OPTS) : '';
  const slug = titulo
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .substring(0, 80);

  let imagen = null;
  if (req.file) {
    try {
      const result = await subirACloudinary(req.file.buffer, 'jujonestv/articulos');
      imagen = result.secure_url;
    } catch (e) {
      return serverError(res, 'articulos/create/imagen', e);
    }
  }

  try {
    const { rows } = await pool.query(
      'INSERT INTO articulos (titulo, slug, contenido, imagen, publicado) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [titulo, slug, contenidoSanitizado, imagen, publicado === '1' ? 1 : 0]
    );
    res.json({ ok: true, id: rows[0].id, slug });
  } catch (e) { serverError(res, 'articulos/create', e); }
});

router.put('/articulos/:id', requireAuth, uploadArticulo.single('imagen'), async (req, res) => {
  const { titulo, contenido, publicado } = req.body;
  if (titulo !== undefined && !validateString(titulo, 300)) return res.status(400).json({ error: 'El título es inválido o demasiado largo (máx. 300 caracteres)' });
  if (!validatePublicado(publicado)) return res.status(400).json({ error: 'El campo publicado debe ser 0 o 1' });
  if (contenido !== undefined && typeof contenido !== 'string') return res.status(400).json({ error: 'Contenido inválido' });

  const contenidoSanitizado = contenido !== undefined ? sanitizeHtml(contenido, SANITIZE_OPTS) : undefined;

  try {
    const { rows } = await pool.query('SELECT * FROM articulos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    const articulo = rows[0];

    let imagen = articulo.imagen;
    if (req.file) {
      try {
        const result = await subirACloudinary(req.file.buffer, 'jujonestv/articulos');
        imagen = result.secure_url;
      } catch (e) {
        return serverError(res, 'articulos/update/imagen', e);
      }
    }

    await pool.query(
      'UPDATE articulos SET titulo=$1, contenido=$2, publicado=$3, imagen=$4, updated_at=NOW() WHERE id=$5',
      [
        titulo || articulo.titulo,
        contenidoSanitizado !== undefined ? contenidoSanitizado : articulo.contenido,
        publicado !== undefined ? (publicado === '1' ? 1 : 0) : articulo.publicado,
        imagen,
        req.params.id,
      ]
    );
    res.json({ ok: true });
  } catch (e) { serverError(res, 'articulos/update', e); }
});

router.delete('/articulos/:id', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM articulos WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { serverError(res, 'articulos/delete', e); }
});

// ─── CONFIG ADMIN ─────────────────────────────────────────────────────────────

router.put('/config', requireAuth, requireAdmin, async (req, res) => {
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
  } catch (e) { serverError(res, 'config/update', e); }
});

// ─── USUARIOS ADMIN ───────────────────────────────────────────────────────────

router.get('/admin/usuarios', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, username, role, created_at FROM users ORDER BY created_at DESC');
    res.json(rows);
  } catch (e) { serverError(res, 'admin/usuarios/list', e); }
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
  const userRole = ['admin', 'redactor'].includes(role) ? role : 'redactor';
  try {
    const hash = bcrypt.hashSync(password, 10);
    const { rows } = await pool.query(
      'INSERT INTO users (username, password, role) VALUES ($1, $2, $3) RETURNING id',
      [username, hash, userRole]
    );
    res.json({ ok: true, id: rows[0].id });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Ese nombre de usuario ya existe' });
    serverError(res, 'admin/usuarios/create', e);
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
    const newRole = ['admin', 'redactor'].includes(role) ? role : user.role;
    if (password) {
      const hash = bcrypt.hashSync(password, 10);
      await pool.query('UPDATE users SET password=$1, role=$2 WHERE id=$3', [hash, newRole, req.params.id]);
    } else {
      await pool.query('UPDATE users SET role=$1 WHERE id=$2', [newRole, req.params.id]);
    }
    res.json({ ok: true });
  } catch (e) { serverError(res, 'admin/usuarios/update', e); }
});

router.delete('/admin/usuarios/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Usuario no encontrado' });
    if (rows[0].username === 'admin') return res.status(403).json({ error: 'No se puede eliminar el admin principal' });
    await pool.query('DELETE FROM users WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { serverError(res, 'admin/usuarios/delete', e); }
});

// ─────────────────────────────────────────────────────────────────────────────
// AÑADIR ESTO AL FINAL DE api.js (antes del module.exports = router)
// Endpoints para canales en directo — guardados en PostgreSQL
// ─────────────────────────────────────────────────────────────────────────────

// La tabla se crea automáticamente si no existe
async function initCanalesTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS canales (
      id          SERIAL PRIMARY KEY,
      title       TEXT NOT NULL,
      url         TEXT NOT NULL,
      thumbnail   TEXT,
      description TEXT,
      is_live     BOOLEAN DEFAULT false,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  // Seed si está vacía
  const { rows } = await pool.query('SELECT COUNT(*) as c FROM canales');
  if (parseInt(rows[0].c) === 0) {
    await pool.query(`
      INSERT INTO canales (title, url, thumbnail, description, is_live) VALUES
      ('JujonesTV — Canal Principal', 'https://www.youtube.com/@jujonestv', '', 'Canal oficial de JujonesTV en YouTube.', true),
      ('JujonesTV — Directos', 'https://www.youtube.com/@jujonestv/streams', '', 'Todos los directos y emisiones.', false)
    `);
  }
}
initCanalesTable().catch(console.error);

// GET /api/canales — público
router.get('/canales', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM canales ORDER BY created_at ASC');
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/canales — requiere auth
router.post('/canales', requireAuth, async (req, res) => {
  const { title, url, thumbnail, description, is_live } = req.body;
  if (!title || !url) return res.status(400).json({ error: 'title y url son obligatorios' });
  try {
    const { rows } = await pool.query(
      'INSERT INTO canales (title, url, thumbnail, description, is_live) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [title, url, thumbnail || '', description || '', !!is_live]
    );
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /api/canales/:id — requiere auth
router.put('/canales/:id', requireAuth, async (req, res) => {
  const { title, url, thumbnail, description, is_live } = req.body;
  try {
    const { rows } = await pool.query(
      'UPDATE canales SET title=$1, url=$2, thumbnail=$3, description=$4, is_live=$5 WHERE id=$6 RETURNING *',
      [title, url, thumbnail || '', description || '', !!is_live, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Canal no encontrado' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/canales/:id/live — toggle en directo
router.patch('/canales/:id/live', requireAuth, async (req, res) => {
  const { is_live } = req.body;
  try {
    const { rows } = await pool.query(
      'UPDATE canales SET is_live=$1 WHERE id=$2 RETURNING *',
      [!!is_live, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Canal no encontrado' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/canales/:id — requiere auth
router.delete('/canales/:id', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM canales WHERE id=$1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
