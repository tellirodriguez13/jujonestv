// Requiere sesión activa (cualquier usuario)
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

module.exports = { requireAuth, requireAdmin };
