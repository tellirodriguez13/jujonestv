// ─── Helpers de validación ────────────────────────────────────────────────────

/**
 * Valida que un string no esté vacío y no supere maxLen caracteres.
 */
function validateString(value, maxLen = 500) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen;
}

/**
 * Valida que un valor sea un slug válido (minúsculas, números, guiones).
 */
function validateSlug(value) {
  return typeof value === 'string' && /^[a-z0-9-]+$/.test(value) && value.length <= 100;
}

/**
 * Valida que un valor sea '0' o '1' (campo publicado).
 */
function validatePublicado(value) {
  return value === undefined || value === '0' || value === '1' || value === 0 || value === 1;
}

/**
 * Valida una fecha en formato YYYY-MM-DD o similar (permisivo).
 */
function validateFecha(value) {
  if (!value) return true; // opcional
  return typeof value === 'string' && value.length <= 30 && /^\d{4}-\d{2}-\d{2}/.test(value);
}

/**
 * Sanitiza un objeto config: solo claves conocidas, valores string cortos.
 */
const CONFIG_CLAVES_PERMITIDAS = [
  'stat_videos', 'stat_clubes', 'stat_reproducciones', 'stat_porcentaje',
  'youtube_channel_id', 'youtube_handle'
];
function validateConfig(updates) {
  for (const [k, v] of Object.entries(updates)) {
    if (!CONFIG_CLAVES_PERMITIDAS.includes(k)) return `Clave de config no permitida: ${k}`;
    if (typeof v !== 'string' && typeof v !== 'number') return `Valor inválido para ${k}`;
    if (String(v).length > 200) return `Valor demasiado largo para ${k}`;
  }
  return null;
}


function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    return next();
  }
  if (req.path.startsWith('/api') || req.headers['content-type'] === 'application/json') {
    return res.status(401).json({ error: 'No autorizado' });
  }
  return res.redirect('/admin/login');
}

// Requiere rol admin
function requireAdmin(req, res, next) {
  if (req.session && req.session.userId && req.session.role === 'admin') {
    return next();
  }
  if (req.headers['accept'] && req.headers['accept'].includes('application/json')) {
    return res.status(403).json({ error: 'Acceso restringido a administradores' });
  }
  return res.status(403).json({ error: 'Acceso restringido a administradores' });
}

module.exports = { requireAuth, requireAdmin, validateString, validateSlug, validatePublicado, validateFecha, validateConfig };
