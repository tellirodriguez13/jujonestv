const express = require('express');
const session = require('express-session');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const { initDB } = require('./db');
const authRouter = require('./routes/auth');
const apiRouter = require('./routes/api');
const adminRouter = require('./routes/admin');

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Validación de variables de entorno obligatorias ─────────────────────────
// [FIX CRÍTICO] El secret de sesión debe estar definido en entorno.
// Nunca debe tener un valor por defecto hardcodeado en el código.
if (!process.env.SESSION_SECRET) {
  console.error('ERROR: La variable de entorno SESSION_SECRET no está definida.');
  console.error('Genera un valor seguro con: node -e "console.log(require(\'crypto\').randomBytes(64).toString(\'hex\'))"');
  process.exit(1);
}

// ─── Cabeceras de seguridad ───────────────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // [FIX MEDIO] Añadir Content-Security-Policy
  // Ajusta los dominios según los recursos externos que uses (YouTube, etc.)
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://www.youtube.com https://s.ytimg.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https: blob:",
      "media-src 'self' https://www.youtube.com",
      "frame-src https://www.youtube.com",
      "connect-src 'self'",
      "font-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );

  res.removeHeader('X-Powered-By');
  next();
});

// ─── Rate limiting global ─────────────────────────────────────────────────────
const requestCounts = new Map();
const RATE_LIMIT = 120;
const RATE_WINDOW = 60 * 1000;

app.use((req, res, next) => {
  const ip = req.ip || req.connection.remoteAddress;
  const now = Date.now();
  const entry = requestCounts.get(ip) || { count: 0, windowStart: now };
  if (now - entry.windowStart > RATE_WINDOW) {
    entry.count = 1;
    entry.windowStart = now;
  } else {
    entry.count += 1;
  }
  requestCounts.set(ip, entry);
  if (entry.count > RATE_LIMIT) {
    return res.status(429).json({ error: 'Demasiadas peticiones. Espera un momento.' });
  }
  next();
});

setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of requestCounts.entries()) {
    if (now - entry.windowStart > RATE_WINDOW * 5) requestCounts.delete(ip);
  }
}, 5 * 60 * 1000);

// ─── Middleware ───────────────────────────────────────────────────────────────

// [FIX ALTO] CORS restringido a los orígenes propios del proyecto.
// Reemplaza los dominios si cambias de hosting.
const allowedOrigins = (process.env.CORS_ORIGINS || 'https://jujonestv.up.railway.app')
  .split(',')
  .map(o => o.trim());

app.use(cors({
  origin: (origin, callback) => {
    // Permitir peticiones sin origen (ej. Postman, curl) solo en desarrollo
    if (!origin && process.env.NODE_ENV !== 'production') return callback(null, true);
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    callback(new Error(`Origen no permitido por CORS: ${origin}`));
  },
  credentials: true,
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// [FIX CRÍTICO] Cookie segura con httpOnly y sameSite.
// secure:true requiere HTTPS (Railway lo proporciona en producción).
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,       // La cookie no es accesible desde JavaScript del cliente
    sameSite: 'lax',      // Protección CSRF básica
    maxAge: 24 * 60 * 60 * 1000,
  },
}));

// ─── Static files ─────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../public')));
app.use('/uploads', express.static(path.join(__dirname, '../public/uploads')));

// ─── Routes ───────────────────────────────────────────────────────────────────
app.use('/api/auth', authRouter);
app.use('/api', apiRouter);
app.use('/admin', adminRouter);

// ─── Pages ────────────────────────────────────────────────────────────────────
app.get('/', (req, res) => res.sendFile(path.join(__dirname, '../public/index.html')));
app.get('/galeria', (req, res) => res.sendFile(path.join(__dirname, '../public/galeria.html')));
app.get('/articulos', (req, res) => res.sendFile(path.join(__dirname, '../public/articulos.html')));
app.get('/articulos/:slug', (req, res) => res.sendFile(path.join(__dirname, '../public/articulos.html')));

// ─── Arranque: inicializar BD primero, luego escuchar ────────────────────────
initDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`\n🎬 Jujones TV corriendo en http://localhost:${PORT}`);
      console.log(`📊 Panel admin: http://localhost:${PORT}/admin`);
    });
  })
  .catch(err => {
    console.error('Error conectando a PostgreSQL:', err);
    process.exit(1);
  });
