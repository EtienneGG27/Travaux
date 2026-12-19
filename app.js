const express = require('express');
const session = require('express-session');
const crypto = require('crypto');
const path = require('path');
const { db, ...C } = require('./db');
const { leadPrice } = require('./lib/pricing');
const { renewPlanIfDue } = require('./lib/credits');
const payments = require('./lib/payments');
const { ico } = require('./lib/icons');
const photos = require('./lib/photos');
const ai = require('./lib/ai');
const trust = require('./lib/trust');
require('./lib/seed-v4').seedV4();

const app = express();
const BRAND = 'Batimatch';
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Contrôle de santé pour l'hébergeur (avant le mot de passe, sinon Render reçoit un 401)
app.get('/healthz', (req, res) => res.type('text').send('ok'));

// Protection par mot de passe pour un test en ligne (ex. DEMO_PASSWORD=batimatch2026)
if (process.env.DEMO_PASSWORD) {
  app.use((req, res, next) => {
    // Les contrôles de santé de l'hébergeur passent sans mot de passe (ancien réglage /robots.txt compris)
    if (req.path === '/healthz' || req.path === '/robots.txt') return next();
    const [, b64] = (req.get('authorization') || '').split(' ');
    const [, pass] = Buffer.from(b64 || '', 'base64').toString().split(':');
    if (pass === process.env.DEMO_PASSWORD) return next();
    res.set('WWW-Authenticate', 'Basic realm="Batimatch (demo)", charset="UTF-8"').status(401).send('Accès réservé aux testeurs.');
  });
}

// Le webhook Stripe a besoin du corps brut : il est déclaré avant les analyseurs.
app.use('/stripe/webhook', require('./routes/webhook'));

app.use(express.urlencoded({ extended: false, limit: '600kb' })); // signature de devis en image
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0 }));
app.use('/uploads/photos', express.static(path.join(__dirname, 'uploads', 'photos'), { maxAge: '7d' }));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});
app.use(session({
  name: 'bm.sid',
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 24 * 14 },
}));

// ---------- Utilitaires de vue ----------
const cat = slug => C.CATEGORIES.find(c => c.slug === slug) || { label: slug, icon: '🔧', slug };
const lbl = (list, slug) => (list.find(x => x.slug === slug) || {}).label || slug;
const toDate = s => new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') || String(s).length <= 10 ? '' : 'Z'));
function ago(s) {
  const sec = Math.max(1, Math.round((Date.now() - toDate(s)) / 1000));
  if (sec < 3600) return `il y a ${Math.max(1, Math.round(sec / 60))} min`;
  if (sec < 86400) return `il y a ${Math.round(sec / 3600)} h`;
  const j = Math.round(sec / 86400);
  return j === 1 ? 'hier' : `il y a ${j} jours`;
}
const fmtDate = s => s ? toDate(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
const eur = n => (Math.round(n * 100) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const maskName = u => `${u.first_name} ${u.last_name[0]}.`;
const maskPhone = p => p ? p.slice(0, 2) + ' •• •• •• ' + p.slice(-2) : '—';
const maskEmail = e => { const [a, b] = e.split('@'); return a[0] + '•••••@' + b; };
const slugify = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

app.locals.helpers = true;
app.use((req, res, next) => {
  let user = req.session.userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId) : null;
  if (user && user.suspended) { req.session.userId = null; user = null; }
  if (user) { renewPlanIfDue(user); user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id); }
  req.user = user;
  res.locals.user = user;
  res.locals.flash = req.session.flash; delete req.session.flash;
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(16).toString('hex');
  if (!req.session.sid) req.session.sid = crypto.randomBytes(8).toString('hex');
  const unread = user ? db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read = 0').get(user.id).n : 0;
  Object.assign(res.locals, C, {
    BRAND, cat, lbl, ago, ico, img: photos.img, photoUrl: photos.photoUrl, photo: photos.photo, CAT_PHOTO: photos.CAT_PHOTO, fmtDate, eur, maskName, maskPhone, maskEmail, slugify, leadPrice, unread,
    PAYMENT_MODE: payments.mode, path: req.path, csrf: req.session.csrf,
    BASE_URL: process.env.BASE_URL || `${req.protocol}://${req.get('host')}`,
    meta: { description: 'Batimatch met en relation les particuliers qui ont des travaux avec des artisans vérifiés de leur secteur. Gratuit pour les particuliers.' },
    DEMO: process.env.NODE_ENV !== 'production',
    // Photo de réalisation : fichier envoyé (uploads) ou photo d'exemple (« demo:clé »)
    pf: f => !f ? '' : String(f).startsWith('demo:') ? photos.photoUrl(String(f).slice(5), 900, 675) : `/uploads/photos/${encodeURIComponent(f)}`,
    FURN: ai.FURNITURE, require_ref: c => require('./lib/referentiel').R[c] || { items: [], questions: [] }, AI_ON: ai.enabled(), URSSAF_API: !!process.env.URSSAF_CLIENT_ID, verifiedBadge: trust.verifiedBadge,
  });
  next();
});

// Protection CSRF sur toutes les requêtes POST (le jeton peut venir du formulaire, d'un en-tête ou de l'URL pour les envois de fichiers)
app.use((req, res, next) => {
  if (req.method !== 'POST' || req.path === '/e' || req.path.startsWith('/api/inbound/')) return next(); // webhook protégé par INBOUND_SECRET
  const token = (req.body && req.body._csrf) || req.get('x-csrf-token') || req.query._csrf;
  if (token !== req.session.csrf) {
    return res.status(403).render('error', { title: 'Session expirée', message: 'Votre session a expiré. Rechargez la page et réessayez.' });
  }
  next();
});

// Origine des visiteurs (premier contact) : paramètres utm_* ou ?src=, sinon site d'où ils arrivent.
// Sert à mesurer ce que rapportent les groupes Facebook, Instagram, TikTok, la publicité et le bouche-à-oreille.
const SOCIAL = [['facebook', /facebook\.|fb\.me|m\.me/], ['instagram', /instagram\./], ['tiktok', /tiktok\./], ['google', /google\./], ['whatsapp', /whatsapp\./], ['youtube', /youtube\.|youtu\.be/]];
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.session.acq && !req.path.match(/\.\w+$/) && !req.path.startsWith('/api')) {
    const q = req.query;
    let source = String(q.utm_source || q.src || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);
    const refHost = (() => { try { return new URL(req.get('referer') || '').hostname; } catch { return ''; } })();
    if (!source && refHost && refHost !== req.hostname) source = (SOCIAL.find(([, re]) => re.test(refHost)) || ['autre-site'])[0];
    if (source || q.parrain) {
      req.session.acq = { source: source || 'parrainage', medium: String(q.utm_medium || '').slice(0, 30) || null, campaign: String(q.utm_campaign || '').slice(0, 60) || null };
      db.prepare("INSERT INTO events (name, sid, props) VALUES ('arrivee', ?, ?)").run(req.session.sid || null, JSON.stringify(req.session.acq));
    } else if (!req.session.acqDirect) {
      req.session.acqDirect = 1;
      db.prepare("INSERT INTO events (name, sid, props) VALUES ('arrivee', ?, ?)").run(req.session.sid || null, JSON.stringify({ source: 'direct' }));
    }
  }
  next();
});

// Mesure d'audience interne (sans cookie tiers)
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.match(/\.\w+$/) && !/^\/(admin|api|hors-ligne|e$)/.test(req.path)) {
    db.prepare("INSERT INTO events (name, sid, user_id, props) VALUES ('page_vue', ?, ?, ?)").run(req.session.sid, req.user?.id ?? null, JSON.stringify({ path: req.path }));
  }
  next();
});

app.use(require('./routes/public'));
app.use(require('./routes/auth'));
app.use(require('./routes/project'));
app.use(require('./routes/client'));
app.use(require('./routes/artisan'));
app.use(require('./routes/shared'));
app.use(require('./routes/admin'));
app.use(require('./routes/trust'));
app.use(require('./routes/ai'));
app.use(require('./routes/pro'));

app.use((req, res) => res.status(404).render('error', { title: 'Page introuvable', message: "Cette page n'existe pas ou a été déplacée." }));
app.use((err, req, res, next) => {
  console.error(err);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Fichier trop volumineux (5 Mo maximum).' : err.userMessage || 'Une erreur est survenue. Réessayez dans un instant.';
  res.status(err.status || 500).render('error', { title: 'Erreur', message: msg });
});

module.exports = app;
