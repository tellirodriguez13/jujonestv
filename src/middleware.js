// Middleware: require authenticated session
function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    return next();
  }
  // If API request, return 401 JSON
  if (req.path.startsWith('/api') || req.headers['content-type'] === 'application/json') {
    return res.status(401).json({ error: 'No autorizado' });
  }
  // Otherwise redirect to login
  return res.redirect('/admin/login');
}

module.exports = { requireAuth };
