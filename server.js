const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const { db, CATEGORIES, BUDGETS, DELAIS, PACKS, MAX_UNLOCKS, WELCOME_CREDITS, leadPrice } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const BRAND = 'Batimatch';

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 24 * 14 },
}));

// ---------- Utilitaires ----------
const cat = slug => CATEGORIES.find(c => c.slug === slug) || { label: slug, icon: '🔧' };
const lbl = (list, slug) => (list.find(x => x.slug === slug) || {}).label || slug;
const esc = s => String(s ?? '');
function ago(dateStr) {
  const d = new Date(dateStr.replace(' ', 'T') + 'Z');
  const s = Math.max(1, Math.round((Date.now() - d) / 1000));
  if (s < 3600) return `il y a ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  const j = Math.round(s / 86400);
  return j === 1 ? 'hier' : `il y a ${j} jours`;
}
function maskName(u) { return `${u.first_name} ${u.last_name[0]}.`; }
function maskPhone(p) { return p ? p.slice(0, 2) + ' •• •• •• ' + p.slice(-2) : '—'; }
function maskEmail(e) { const [a, b] = e.split('@'); return a[0] + '•••••@' + b; }
const LEAD_STATUSES = [
  { slug: 'a_contacter', label: 'À contacter' },
  { slug: 'contacte', label: 'Contacté' },
  { slug: 'devis_envoye', label: 'Devis envoyé' },
  { slug: 'gagne', label: 'Chantier gagné' },
  { slug: 'perdu', label: 'Perdu' },
];

function flash(req, type, msg) { req.session.flash = { type, msg }; }

app.use((req, res, next) => {
  const user = req.session.userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId) : null;
  req.user = user;
  res.locals.user = user;
  res.locals.flash = req.session.flash; delete req.session.flash;
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(16).toString('hex');
  Object.assign(res.locals, {
    BRAND, CATEGORIES, BUDGETS, DELAIS, PACKS, MAX_UNLOCKS, LEAD_STATUSES, WELCOME_CREDITS,
    cat, lbl, ago, esc, maskName, maskPhone, maskEmail, leadPrice,
    path: req.path, csrf: req.session.csrf,
  });
  next();
});

// Protection CSRF simple sur toutes les requêtes POST
app.use((req, res, next) => {
  if (req.method === 'POST' && req.body._csrf !== req.session.csrf) {
    return res.status(403).render('error', { title: 'Session expirée', message: 'Votre session a expiré. Rechargez la page et réessayez.' });
  }
  next();
});

const requireRole = role => (req, res, next) => {
  if (!req.user) { req.session.returnTo = req.originalUrl; return res.redirect('/connexion'); }
  if (req.user.role !== role) return res.status(403).render('error', { title: 'Accès refusé', message: "Cette page n'est pas accessible avec votre type de compte." });
  next();
};

function login(req, user) { req.session.userId = user.id; }
function homeFor(user) { return user.role === 'artisan' ? '/artisan' : user.role === 'admin' ? '/admin' : '/client'; }

// ---------- Pages publiques ----------
app.get('/', (req, res) => {
  const stats = {
    projects: db.prepare('SELECT COUNT(*) n FROM projects').get().n,
    artisans: db.prepare("SELECT COUNT(*) n FROM users WHERE role='artisan'").get().n,
  };
  const reviews = db.prepare(`SELECT r.*, u.first_name, a.company FROM reviews r JOIN users u ON u.id=r.client_id JOIN users a ON a.id=r.artisan_id ORDER BY r.created_at DESC LIMIT 3`).all();
  res.render('home', { title: 'Trouvez le bon artisan pour vos travaux', stats, reviews });
});

app.get('/comment-ca-marche', (req, res) => res.render('how', { title: 'Comment ça marche' }));
app.get('/tarifs', (req, res) => res.render('pricing', { title: 'Tarifs artisans' }));

// ---------- Dépôt de projet (client) ----------
app.get('/projet/nouveau', (req, res) => {
  if (req.user && req.user.role !== 'client') {
    return res.render('error', { title: 'Compte artisan', message: 'Pour déposer un projet, déconnectez-vous et utilisez un compte particulier.' });
  }
  res.render('project_new', { title: 'Déposer mon projet', pre: req.query.categorie || '', errors: [], v: {} });
});

app.post('/projet/nouveau', (req, res) => {
  const v = req.body;
  const errors = [];
  if (!CATEGORIES.some(c => c.slug === v.category)) errors.push('Choisissez un type de travaux.');
  if (!v.description || v.description.trim().length < 20) errors.push('Décrivez votre projet en au moins 20 caractères.');
  if (!BUDGETS.some(b => b.slug === v.budget)) errors.push('Indiquez un budget.');
  if (!DELAIS.some(d => d.slug === v.delai)) errors.push('Indiquez un délai.');
  if (!/^\d{5}$/.test(v.postal_code || '')) errors.push('Le code postal doit contenir 5 chiffres.');
  if (!v.city || !v.city.trim()) errors.push('Indiquez la ville.');

  let client = req.user;
  if (!client) {
    if (!v.first_name || !v.last_name) errors.push('Indiquez vos prénom et nom.');
    if (!/^\S+@\S+\.\S+$/.test(v.email || '')) errors.push('Adresse e-mail invalide.');
    if (!/^0[1-9](\s?\d{2}){4}$/.test((v.phone || '').trim())) errors.push('Numéro de téléphone invalide (ex. 06 12 34 56 78).');
    if (!v.password || v.password.length < 8) errors.push('Le mot de passe doit contenir au moins 8 caractères.');
    if (!v.consent) errors.push('Vous devez accepter que vos coordonnées soient transmises à des artisans.');
    const existing = v.email && db.prepare('SELECT * FROM users WHERE email = ?').get(v.email.trim().toLowerCase());
    if (existing) errors.push('Un compte existe déjà avec cette adresse : connectez-vous d\'abord.');
  }
  if (errors.length) return res.status(400).render('project_new', { title: 'Déposer mon projet', pre: v.category, errors, v });

  if (!client) {
    const phone = v.phone.replace(/\s/g, '').replace(/(\d{2})(?=\d)/g, '$1 ');
    const id = db.prepare(`INSERT INTO users (role, first_name, last_name, email, phone, password_hash) VALUES ('client',?,?,?,?,?)`)
      .run(v.first_name.trim(), v.last_name.trim(), v.email.trim().toLowerCase(), phone, bcrypt.hashSync(v.password, 10)).lastInsertRowid;
    client = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    login(req, client);
  }
  const title = (v.title && v.title.trim()) || `${cat(v.category).label} à ${v.city.trim()}`;
  const pid = db.prepare(`INSERT INTO projects (client_id, category, title, description, budget, delai, property, postal_code, city, department)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(client.id, v.category, title.slice(0, 120), v.description.trim().slice(0, 3000), v.budget, v.delai,
    v.property || null, v.postal_code, v.city.trim(), v.postal_code.slice(0, 2)).lastInsertRowid;
  res.redirect(`/projet/merci/${pid}`);
});

app.get('/projet/merci/:id', requireRole('client'), (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND client_id = ?').get(req.params.id, req.user.id);
  if (!p) return res.redirect('/client');
  const matching = db.prepare("SELECT COUNT(*) n FROM users WHERE role='artisan' AND (','||trades||',') LIKE ? AND (','||departments||',') LIKE ?")
    .get(`%,${p.category},%`, `%,${p.department},%`).n;
  res.render('project_thanks', { title: 'Projet publié', p, matching });
});

// ---------- Authentification ----------
app.get('/connexion', (req, res) => res.render('login', { title: 'Connexion', error: null, email: '' }));
app.post('/connexion', (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!u || !bcrypt.compareSync(req.body.password || '', u.password_hash)) {
    return res.status(401).render('login', { title: 'Connexion', error: 'E-mail ou mot de passe incorrect.', email });
  }
  login(req, u);
  const to = req.session.returnTo; delete req.session.returnTo;
  res.redirect(to || homeFor(u));
});
app.post('/deconnexion', (req, res) => req.session.destroy(() => res.redirect('/')));

app.get('/inscription/artisan', (req, res) => res.render('signup_artisan', { title: 'Inscription artisan', errors: [], v: {} }));
app.post('/inscription/artisan', (req, res) => {
  const v = req.body;
  const trades = [].concat(v.trades || []).filter(t => CATEGORIES.some(c => c.slug === t));
  const deps = (v.departments || '').split(/[\s,;]+/).filter(d => /^(\d{2}|2A|2B)$/i.test(d)).map(d => d.toUpperCase());
  const errors = [];
  if (!v.first_name || !v.last_name) errors.push('Indiquez vos prénom et nom.');
  if (!v.company) errors.push("Indiquez le nom de l'entreprise.");
  if (!/^\d{14}$/.test((v.siret || '').replace(/\s/g, ''))) errors.push('Le SIRET doit contenir 14 chiffres.');
  if (!/^\S+@\S+\.\S+$/.test(v.email || '')) errors.push('Adresse e-mail invalide.');
  if (!/^0[1-9](\s?\d{2}){4}$/.test((v.phone || '').trim())) errors.push('Numéro de téléphone invalide.');
  if (!trades.length) errors.push('Choisissez au moins un métier.');
  if (!deps.length) errors.push("Indiquez au moins un département d'intervention (ex. 75, 92).");
  if (!v.password || v.password.length < 8) errors.push('Le mot de passe doit contenir au moins 8 caractères.');
  if (v.email && db.prepare('SELECT 1 FROM users WHERE email = ?').get(v.email.trim().toLowerCase())) errors.push('Un compte existe déjà avec cette adresse.');
  if (errors.length) return res.status(400).render('signup_artisan', { title: 'Inscription artisan', errors, v });
  const siret = v.siret.replace(/\s/g, '');
  const id = db.prepare(`INSERT INTO users (role, first_name, last_name, email, phone, password_hash, company, siret, trades, departments, bio, credits)
    VALUES ('artisan',?,?,?,?,?,?,?,?,?,?,?)`).run(v.first_name.trim(), v.last_name.trim(), v.email.trim().toLowerCase(), v.phone.trim(),
    bcrypt.hashSync(v.password, 10), v.company.trim(), `${siret.slice(0, 3)} ${siret.slice(3, 6)} ${siret.slice(6, 9)} ${siret.slice(9)}`,
    trades.join(','), deps.join(','), (v.bio || '').trim().slice(0, 600), WELCOME_CREDITS).lastInsertRowid;
  db.prepare("INSERT INTO transactions (artisan_id, type, credits, label) VALUES (?, 'bonus', ?, 'Crédits de bienvenue')").run(id, WELCOME_CREDITS);
  login(req, { id });
  flash(req, 'success', `Bienvenue ! ${WELCOME_CREDITS} crédits vous sont offerts pour débloquer votre premier contact.`);
  res.redirect('/artisan');
});

// ---------- Espace client ----------
app.get('/client', requireRole('client'), (req, res) => {
  const projects = db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM unlocks u WHERE u.project_id = p.id) unlocks
    FROM projects p WHERE client_id = ? ORDER BY created_at DESC`).all(req.user.id);
  res.render('client_dashboard', { title: 'Mes projets', projects });
});

app.get('/client/projet/:id', requireRole('client'), (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND client_id = ?').get(req.params.id, req.user.id);
  if (!p) return res.redirect('/client');
  const artisans = db.prepare(`SELECT a.*, u.created_at unlocked_at, u.status lead_status,
      (SELECT ROUND(AVG(rating),1) FROM reviews WHERE artisan_id=a.id) rating,
      (SELECT COUNT(*) FROM reviews WHERE artisan_id=a.id) nb_reviews,
      (SELECT rating FROM reviews WHERE artisan_id=a.id AND project_id=p.id) my_rating
    FROM unlocks u JOIN users a ON a.id = u.artisan_id JOIN projects p ON p.id = u.project_id WHERE u.project_id = ? ORDER BY u.created_at`).all(p.id);
  res.render('client_project', { title: p.title, p, artisans });
});

app.post('/client/projet/:id/statut', requireRole('client'), (req, res) => {
  const status = req.body.status === 'closed' ? 'closed' : 'open';
  db.prepare('UPDATE projects SET status = ? WHERE id = ? AND client_id = ?').run(status, req.params.id, req.user.id);
  flash(req, 'success', status === 'closed' ? 'Projet clôturé : plus aucun artisan ne pourra débloquer vos coordonnées.' : 'Projet réouvert.');
  res.redirect(`/client/projet/${req.params.id}`);
});

app.post('/client/projet/:id/avis', requireRole('client'), (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND client_id = ?').get(req.params.id, req.user.id);
  const ok = p && db.prepare('SELECT 1 FROM unlocks WHERE project_id = ? AND artisan_id = ?').get(p.id, req.body.artisan_id);
  const rating = parseInt(req.body.rating, 10);
  if (ok && rating >= 1 && rating <= 5) {
    db.prepare(`INSERT INTO reviews (project_id, artisan_id, client_id, rating, comment) VALUES (?,?,?,?,?)
      ON CONFLICT(project_id, artisan_id) DO UPDATE SET rating=excluded.rating, comment=excluded.comment`)
      .run(p.id, req.body.artisan_id, req.user.id, rating, (req.body.comment || '').trim().slice(0, 1000));
    flash(req, 'success', 'Merci pour votre avis !');
  }
  res.redirect(`/client/projet/${req.params.id}`);
});

// ---------- Espace artisan ----------
app.get('/artisan', requireRole('artisan'), (req, res) => {
  const a = req.user;
  const mine = req.query.zone !== 'toutes';
  const tradeFilter = req.query.metier || '';
  const where = ["p.status = 'open'"]; const params = [];
  if (mine) {
    const deps = (a.departments || '').split(',').filter(Boolean);
    where.push(`p.department IN (${deps.map(() => '?').join(',') || "''"})`); params.push(...deps);
  }
  if (tradeFilter) { where.push('p.category = ?'); params.push(tradeFilter); }
  else if (mine) {
    const trades = (a.trades || '').split(',').filter(Boolean);
    where.push(`p.category IN (${trades.map(() => '?').join(',') || "''"})`); params.push(...trades);
  }
  const projects = db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM unlocks u WHERE u.project_id=p.id) unlocks,
      EXISTS(SELECT 1 FROM unlocks u WHERE u.project_id=p.id AND u.artisan_id=?) mine
    FROM projects p WHERE ${where.join(' AND ')} ORDER BY p.created_at DESC`).all(a.id, ...params);
  const kpi = db.prepare(`SELECT COUNT(*) total, SUM(status='gagne') won FROM unlocks WHERE artisan_id = ?`).get(a.id);
  res.render('artisan_feed', { title: 'Projets disponibles', projects, mine, tradeFilter, kpi });
});

app.get('/artisan/projet/:id', requireRole('artisan'), (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  if (!p) return res.redirect('/artisan');
  const client = db.prepare('SELECT * FROM users WHERE id = ?').get(p.client_id);
  const unlock = db.prepare('SELECT * FROM unlocks WHERE project_id = ? AND artisan_id = ?').get(p.id, req.user.id);
  const count = db.prepare('SELECT COUNT(*) n FROM unlocks WHERE project_id = ?').get(p.id).n;
  res.render('artisan_project', { title: p.title, p, client, unlock, count, price: leadPrice(p) });
});

app.post('/artisan/projet/:id/debloquer', requireRole('artisan'), (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  if (!p) return res.redirect('/artisan');
  const price = leadPrice(p);
  const back = `/artisan/projet/${p.id}`;
  // Transaction atomique : vérification du solde, du quota et débit
  db.exec('BEGIN IMMEDIATE');
  try {
    const a = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const already = db.prepare('SELECT 1 FROM unlocks WHERE project_id = ? AND artisan_id = ?').get(p.id, a.id);
    const count = db.prepare('SELECT COUNT(*) n FROM unlocks WHERE project_id = ?').get(p.id).n;
    if (already) { db.exec('ROLLBACK'); return res.redirect(back); }
    if (p.status !== 'open' || count >= MAX_UNLOCKS) { db.exec('ROLLBACK'); flash(req, 'error', "Ce projet n'est plus disponible."); return res.redirect(back); }
    if (a.credits < price) {
      db.exec('ROLLBACK');
      flash(req, 'error', `Il vous manque ${price - a.credits} crédit(s) pour débloquer ce contact.`);
      req.session.returnTo = back;
      return res.redirect('/artisan/credits');
    }
    db.prepare('UPDATE users SET credits = credits - ? WHERE id = ?').run(price, a.id);
    db.prepare('INSERT INTO unlocks (project_id, artisan_id, credits_spent) VALUES (?,?,?)').run(p.id, a.id, price);
    db.prepare("INSERT INTO transactions (artisan_id, type, credits, label) VALUES (?, 'depense', ?, ?)").run(a.id, -price, `Contact : ${p.title}`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  flash(req, 'success', 'Coordonnées débloquées ! Appelez le client rapidement : les premiers artisans à rappeler ont le plus de chances.');
  res.redirect(back);
});

app.get('/artisan/contacts', requireRole('artisan'), (req, res) => {
  const leads = db.prepare(`SELECT u.*, p.title, p.category, p.city, p.postal_code, p.budget, c.first_name, c.last_name, c.phone, c.email
    FROM unlocks u JOIN projects p ON p.id=u.project_id JOIN users c ON c.id=p.client_id WHERE u.artisan_id = ? ORDER BY u.created_at DESC`).all(req.user.id);
  res.render('artisan_contacts', { title: 'Mes contacts', leads });
});

app.post('/artisan/contacts/:id', requireRole('artisan'), (req, res) => {
  const status = LEAD_STATUSES.some(s => s.slug === req.body.status) ? req.body.status : 'a_contacter';
  db.prepare('UPDATE unlocks SET status = ?, note = ? WHERE id = ? AND artisan_id = ?').run(status, (req.body.note || '').slice(0, 1000), req.params.id, req.user.id);
  flash(req, 'success', 'Suivi mis à jour.');
  res.redirect(req.body.back && req.body.back.startsWith('/artisan') ? req.body.back : '/artisan/contacts');
});

app.get('/artisan/credits', requireRole('artisan'), (req, res) => {
  const tx = db.prepare('SELECT * FROM transactions WHERE artisan_id = ? ORDER BY created_at DESC, id DESC LIMIT 50').all(req.user.id);
  res.render('artisan_credits', { title: 'Mes crédits', tx });
});

app.get('/artisan/paiement/:pack', requireRole('artisan'), (req, res) => {
  const pack = PACKS.find(p => p.slug === req.params.pack);
  if (!pack) return res.redirect('/artisan/credits');
  res.render('checkout', { title: 'Paiement', pack, error: null });
});

// Paiement SIMULÉ : aucune banque n'est contactée. À remplacer par Stripe Checkout + webhook.
app.post('/artisan/paiement/:pack', requireRole('artisan'), (req, res) => {
  const pack = PACKS.find(p => p.slug === req.params.pack);
  if (!pack) return res.redirect('/artisan/credits');
  const card = (req.body.card || '').replace(/\s/g, '');
  if (card === '4000000000000002') return res.status(402).render('checkout', { title: 'Paiement', pack, error: 'Paiement refusé par la banque (carte de test « refusée »).' });
  if (!/^\d{16}$/.test(card)) return res.status(400).render('checkout', { title: 'Paiement', pack, error: 'Numéro de carte invalide.' });
  const ref = 'TEST-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  db.exec('BEGIN');
  db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(pack.credits, req.user.id);
  db.prepare("INSERT INTO transactions (artisan_id, type, credits, amount_eur, label, payment_ref) VALUES (?, 'achat', ?, ?, ?, ?)")
    .run(req.user.id, pack.credits, pack.price, `Pack ${pack.label} (mode test)`, ref);
  db.exec('COMMIT');
  flash(req, 'success', `Paiement accepté (mode test, réf. ${ref}) : +${pack.credits} crédits.`);
  const to = req.session.returnTo; delete req.session.returnTo;
  res.redirect(to || '/artisan/credits');
});

app.get('/artisan/profil', requireRole('artisan'), (req, res) => res.render('artisan_profile_edit', { title: 'Mon profil', v: req.user, errors: [] }));
app.post('/artisan/profil', requireRole('artisan'), (req, res) => {
  const v = req.body;
  const trades = [].concat(v.trades || []).filter(t => CATEGORIES.some(c => c.slug === t));
  const deps = (v.departments || '').split(/[\s,;]+/).filter(d => /^(\d{2}|2A|2B)$/i.test(d)).map(d => d.toUpperCase());
  const errors = [];
  if (!trades.length) errors.push('Choisissez au moins un métier.');
  if (!deps.length) errors.push('Indiquez au moins un département.');
  if (errors.length) return res.status(400).render('artisan_profile_edit', { title: 'Mon profil', v: { ...req.user, ...v, trades: trades.join(',') }, errors });
  db.prepare('UPDATE users SET company=?, phone=?, bio=?, trades=?, departments=? WHERE id=?')
    .run((v.company || req.user.company).trim(), (v.phone || req.user.phone).trim(), (v.bio || '').trim().slice(0, 600), trades.join(','), deps.join(','), req.user.id);
  flash(req, 'success', 'Profil enregistré.');
  res.redirect('/artisan/profil');
});

app.get('/artisans/:id', (req, res) => {
  const a = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'artisan'").get(req.params.id);
  if (!a) return res.status(404).render('error', { title: 'Introuvable', message: "Cet artisan n'existe pas." });
  const reviews = db.prepare('SELECT r.*, u.first_name FROM reviews r JOIN users u ON u.id = r.client_id WHERE artisan_id = ? ORDER BY r.created_at DESC').all(a.id);
  const avg = reviews.length ? (reviews.reduce((s, r) => s + r.rating, 0) / reviews.length).toFixed(1) : null;
  res.render('artisan_public', { title: a.company, a, reviews, avg });
});

// ---------- Administration ----------
app.get('/admin', requireRole('admin'), (req, res) => {
  const s = {
    clients: db.prepare("SELECT COUNT(*) n FROM users WHERE role='client'").get().n,
    artisans: db.prepare("SELECT COUNT(*) n FROM users WHERE role='artisan'").get().n,
    projects: db.prepare('SELECT COUNT(*) n FROM projects').get().n,
    open: db.prepare("SELECT COUNT(*) n FROM projects WHERE status='open'").get().n,
    unlocks: db.prepare('SELECT COUNT(*) n FROM unlocks').get().n,
    revenue: db.prepare("SELECT COALESCE(SUM(amount_eur),0) n FROM transactions WHERE type='achat'").get().n,
  };
  const projects = db.prepare(`SELECT p.*, c.first_name, c.last_name, (SELECT COUNT(*) FROM unlocks u WHERE u.project_id=p.id) unlocks
    FROM projects p JOIN users c ON c.id=p.client_id ORDER BY p.created_at DESC LIMIT 30`).all();
  const artisans = db.prepare(`SELECT a.*, (SELECT COUNT(*) FROM unlocks WHERE artisan_id=a.id) unlocks,
      (SELECT COALESCE(SUM(amount_eur),0) FROM transactions WHERE artisan_id=a.id AND type='achat') spent
    FROM users a WHERE role='artisan' ORDER BY created_at DESC`).all();
  const tx = db.prepare(`SELECT t.*, a.company FROM transactions t JOIN users a ON a.id=t.artisan_id ORDER BY t.created_at DESC, t.id DESC LIMIT 20`).all();
  res.render('admin', { title: 'Administration', s, projects, artisans, tx });
});

app.post('/admin/projet/:id/statut', requireRole('admin'), (req, res) => {
  db.prepare('UPDATE projects SET status = ? WHERE id = ?').run(req.body.status === 'closed' ? 'closed' : 'open', req.params.id);
  res.redirect('/admin');
});

app.post('/admin/artisan/:id/credits', requireRole('admin'), (req, res) => {
  const n = parseInt(req.body.credits, 10);
  if (n) {
    db.prepare('UPDATE users SET credits = MAX(0, credits + ?) WHERE id = ? AND role = \'artisan\'').run(n, req.params.id);
    db.prepare("INSERT INTO transactions (artisan_id, type, credits, label) VALUES (?, ?, ?, ?)")
      .run(req.params.id, n > 0 ? 'remboursement' : 'depense', n, n > 0 ? 'Geste commercial / remboursement' : 'Ajustement administrateur');
  }
  res.redirect('/admin');
});

app.use((req, res) => res.status(404).render('error', { title: 'Page introuvable', message: "Cette page n'existe pas ou a été déplacée." }));
app.use((err, req, res, next) => { console.error(err); res.status(500).render('error', { title: 'Erreur', message: 'Une erreur est survenue. Réessayez dans un instant.' }); });

app.listen(PORT, () => console.log(`${BRAND} : http://localhost:${PORT}`));
