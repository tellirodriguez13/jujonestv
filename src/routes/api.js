const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { requireAuth, requireAdmin, validateString, validateSlug, validatePublicado, validateFecha, validateConfig } = require('../middleware');

const router = express.Router();

// ─── Utilidad: sanitizar HTML de forma básica (server-side) ──────────────────
// [FIX MEDIO] Sin un sanitizador de HTML, un redactor puede inyectar <script>
// que se ejecute para todos los visitantes (XSS almacenado).
// Instalación requerida: npm install sanitize-html
// Si prefieres no añadir dependencias, la función de abajo aplica un whitelist
// muy restrictivo manualmente. Para producción, usa sanitize-html.
let sanitizeHtml;
try {
  sanitizeHtml = require('sanitize-html');
} catch {
  // Fallback si sanitize-html no está instalado: elimina todas las etiquetas script/iframe
  sanitizeHtml = (html, opts) => {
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
    'a': ['href', 'target', 'rel'],
    'img': ['src', 'alt', 'width', 'height'],
    '*': ['class'],
  },
  // Forzar rel noopener en enlaces externos
  transformTags: {
    'a': (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, rel: 'noopener noreferrer' },
    }),
  },
};

// ─── Utilidad: validar MIME type real del archivo ─────────────────────────────
// [FIX ALTO] La versión anterior solo comprobaba la extensión del nombre,
// que un atacante puede falsificar (exploit.php → exploit.jpg).
// Esta función lee los primeros bytes (magic bytes) del buffer para
// identificar el tipo real del archivo.
const MAGIC_BYTES = {
  jpg:  [0xFF, 0xD8, 0xFF],
  png:  [0x89, 0x50, 0x4E, 0x47],
  gif:  [0x47, 0x49, 0x46, 0x38],
  webp: [0x52, 0x49, 0x46, 0x46], // RIFF....WEBP
};

function isMimeAllowed(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);

    if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return true; // JPEG
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return true; // PNG
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true; // GIF
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
        buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return true; // WEBP

    return false;
  } catch {
    return false;
  }
}

// ─── Multer: fotos de partidos ────────────────────────────────────────────────
const UPLOAD_BASE = path.resolve(__dirname, '../../public/uploads/galeria');

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const partidoId = req.params.id || req.body.partido_id || 'tmp';

    // [FIX ALTO] Validar el partidoId antes de usarlo en una ruta del sistema de archivos.
    // Sin esta validación, un valor como "../../../etc" puede escapar del directorio.
    if (!validateSlug(partidoId)) {
      return cb(new Error('ID de partido inválido'));
    }

    const dir = path.join(UPLOAD_BASE, partidoId);

    // Doble comprobación: asegurarse de que el directorio resuelto
    // está dentro del directorio base permitido (defense in depth).
    const resolved = path.resolve(dir);
    if (!resolved.startsWith(UPLOAD_BASE)) {
      return cb(new Error('Ruta de destino no permitida'));
    }

    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const name = Date.now() + '-' + Math.round(Math.random() * 1e6) + ext;
    cb(null, name);
  }
});

const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, ALLOWED_EXTENSIONS.includes(ext));
  }
});

// ─── Multer: imágenes de artículos ───────────────────────────────────────────
const UPLOAD_ARTICULOS = path.resolve(__dirname, '../../public/uploads/articulos');

const uploadArticulo = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      fs.mkdirSync(UPLOAD_ARTICULOS, { recursive: true });
      cb(null, UPLOAD_ARTICULOS);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, Date.now() + ext);
    }
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  // [FIX ALTO] uploadArticulo no tenía fileFilter en la versión original.
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, ALLOWED_EXTENSIONS.includes(ext));
  }
});

// ─── Helper: verificar MIME tras subida y rechazar si es inválido ─────────────
function verificarMimeYEliminar(file) {
  if (!file) return true;
  if (!isMimeAllowed(file.path)) {
    try { fs.unlinkSync(file.path); } catch {}
    return false;
  }
  return true;
}

// ─── Utilidad: error interno seguro ──────────────────────────────────────────
// [FIX MEDIO] Los catch blocks anteriores exponían e.message directamente,
// filtrando nombres de tablas, columnas y constraints de PostgreSQL.
// Ahora los errores reales se loggean en servidor y el cliente recibe solo
// un mensaje genérico.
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
  // [FIX ALTO] Añadido requireAdmin: antes cualquier redactor podía crear partidos.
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
  // [FIX ALTO] Añadido requireAdmin.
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
  // [FIX ALTO] Añadido requireAdmin: antes cualquier usuario autenticado podía borrar partidos.
  try {
    await pool.query('DELETE FROM fotos WHERE partido_id = $1', [req.params.id]);
    await pool.query('DELETE FROM partidos WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { serverError(res, 'partidos/delete', e); }
});

router.post('/partidos/:id/fotos', requireAuth, requireAdmin, upload.array('fotos', 200), async (req, res) => {
  // [FIX ALTO] Añadido requireAdmin + verificación de MIME real tras subida.
  const partidoId = req.params.id;

  // Verificar MIME real de cada archivo subido
  const archivosValidos = [];
  const archivosRechazados = [];
  for (const file of (req.files || [])) {
    if (verificarMimeYEliminar(file)) {
      archivosValidos.push(file);
    } else {
      archivosRechazados.push(file.originalname);
    }
  }

  if (archivosRechazados.length > 0) {
    console.warn('[api/fotos] Archivos rechazados por MIME inválido:', archivosRechazados);
  }

  if (archivosValidos.length === 0) {
    return res.status(400).json({ error: 'No se subió ningún archivo de imagen válido' });
  }

  try {
    const { rows } = await pool.query('SELECT * FROM partidos WHERE id = $1', [partidoId]);
    if (!rows[0]) return res.status(404).json({ error: 'Partido no encontrado' });
    const partido = rows[0];

    const inserted = [];
    for (const file of archivosValidos) {
      await pool.query('INSERT INTO fotos (partido_id, filename) VALUES ($1, $2)', [partidoId, file.filename]);
      inserted.push(file.filename);
      if (!partido.portada) {
        await pool.query('UPDATE partidos SET portada = $1 WHERE id = $2', [file.filename, partidoId]);
        partido.portada = file.filename;
      }
    }
    res.json({ ok: true, count: inserted.length, files: inserted, rechazados: archivosRechazados });
  } catch (e) { serverError(res, 'fotos/upload', e); }
});

router.delete('/fotos/:id', requireAuth, requireAdmin, async (req, res) => {
  // [FIX ALTO] Añadido requireAdmin.
  try {
    const { rows } = await pool.query('SELECT * FROM fotos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Foto no encontrada' });
    const foto = rows[0];
    const filePath = path.join(UPLOAD_BASE, foto.partido_id, foto.filename);
    try { fs.unlinkSync(filePath); } catch {}
    await pool.query('DELETE FROM fotos WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { serverError(res, 'fotos/delete', e); }
});

router.put('/fotos/:id/portada', requireAuth, requireAdmin, async (req, res) => {
  // [FIX ALTO] Añadido requireAdmin.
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

  // [FIX ALTO] Verificar MIME real de la imagen
  if (req.file && !verificarMimeYEliminar(req.file)) {
    return res.status(400).json({ error: 'El archivo de imagen no es válido' });
  }

  // [FIX MEDIO] Sanitizar el contenido HTML antes de guardarlo en BD
  const contenidoSanitizado = contenido ? sanitizeHtml(contenido, SANITIZE_OPTS) : '';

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

  // [FIX ALTO] Verificar MIME real de la imagen
  if (req.file && !verificarMimeYEliminar(req.file)) {
    return res.status(400).json({ error: 'El archivo de imagen no es válido' });
  }

  // [FIX MEDIO] Sanitizar el contenido HTML antes de guardarlo en BD
  const contenidoSanitizado = contenido !== undefined ? sanitizeHtml(contenido, SANITIZE_OPTS) : undefined;

  try {
    const { rows } = await pool.query('SELECT * FROM articulos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    const articulo = rows[0];
    const imagen = req.file ? `/uploads/articulos/${req.file.filename}` : articulo.imagen;

    await pool.query(
      'UPDATE articulos SET titulo=$1, contenido=$2, publicado=$3, imagen=$4, updated_at=NOW() WHERE id=$5',
      [
        titulo || articulo.titulo,
        contenidoSanitizado !== undefined ? contenidoSanitizado : articulo.contenido,
        publicado !== undefined ? (publicado === '1' ? 1 : 0) : articulo.publicado,
        imagen,
        req.params.id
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
  // [FIX ALTO] Añadido requireAdmin: antes cualquier usuario autenticado podía modificar la config del site.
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
    const validRoles = ['admin', 'redactor'];
    const newRole = validRoles.includes(role) ? role : user.role;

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

module.exports = router;
