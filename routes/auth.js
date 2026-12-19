const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { db, CATEGORIES, WELCOME_CREDITS, REFERRAL, newReferralCode } = require('../db');
const { flash, login, homeFor, requireRole } = require('../lib/auth');
const { sendEmail } = require('../lib/notify');
const siret = require('../lib/siret');
const sms = require('../lib/sms');
const { addTransaction } = require('../lib/credits');

// Limitation par adresse IP (en mémoire) en plus du verrouillage par compte
const ipHits = new Map();
function ipLimited(ip) {
  const now = Date.now(); const h = (ipHits.get(ip) || []).filter(t => now - t < 15 * 60e3);
  h.push(now); ipHits.set(ip, h); return h.length > 30;
}

router.get('/connexion', (req, res) => res.render('login', { title: 'Connexion', error: null, email: '' }));
router.post('/connexion', async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const fail = (msg, code = 401) => res.status(code).render('login', { title: 'Connexion', error: msg, email });
  if (ipLimited(req.ip)) return fail('Trop de tentatives depuis votre connexion. Réessayez dans 15 minutes.', 429);
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (u && u.locked_until && db.prepare("SELECT ? > datetime('now') l").get(u.locked_until).l) return fail('Compte temporairement verrouillé après plusieurs erreurs. Réessayez dans 15 minutes ou réinitialisez votre mot de passe.', 429);
  if (!u || !bcrypt.compareSync(req.body.password || '', u.password_hash)) {
    if (u) {
      const n = u.failed_logins + 1;
      db.prepare(`UPDATE users SET failed_logins = ?, locked_until = ${n >= 5 ? "datetime('now','+15 minutes')" : 'NULL'} WHERE id = ?`).run(n >= 5 ? 0 : n, u.id);
    }
    return fail('E-mail ou mot de passe incorrect.');
  }
  if (u.suspended) return fail('Ce compte est suspendu. Contactez le support.', 403);
  db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(u.id);
  const to = req.session.returnTo; delete req.session.returnTo;
  await login(req, u);
  res.redirect(to && to.startsWith('/') && !to.startsWith('//') ? to : homeFor(u));
});
router.post('/deconnexion', (req, res) => req.session.destroy(() => res.redirect('/')));

// ----- Mot de passe oublié -----
router.get('/mot-de-passe-oublie', (req, res) => res.render('forgot', { title: 'Mot de passe oublié', sent: false, demoLink: null }));
router.post('/mot-de-passe-oublie', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get((req.body.email || '').trim().toLowerCase());
  let demoLink = null;
  if (u) {
    const token = crypto.randomBytes(24).toString('hex');
    db.prepare("UPDATE users SET reset_token_hash = ?, reset_expires = datetime('now','+1 hour') WHERE id = ?").run(crypto.createHash('sha256').update(token).digest('hex'), u.id);
    const link = `${res.locals.BASE_URL}/reinitialiser/${token}`;
    sendEmail(u.email, 'Réinitialisation de votre mot de passe', `Bonjour ${u.first_name},\n\nPour choisir un nouveau mot de passe, ouvrez ce lien (valable 1 heure) :\n${link}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez ce message.`);
    if (res.locals.DEMO) demoLink = link;
  }
  // Même réponse que le compte existe ou non (pas de fuite d'information)
  res.render('forgot', { title: 'Mot de passe oublié', sent: true, demoLink });
});
function userByToken(token) {
  return db.prepare("SELECT * FROM users WHERE reset_token_hash = ? AND reset_expires > datetime('now')").get(crypto.createHash('sha256').update(token).digest('hex'));
}
router.get('/reinitialiser/:token', (req, res) => {
  if (!userByToken(req.params.token)) return res.render('error', { title: 'Lien expiré', message: 'Ce lien de réinitialisation est invalide ou a expiré.' });
  res.render('reset', { title: 'Nouveau mot de passe', error: null });
});
router.post('/reinitialiser/:token', async (req, res) => {
  const u = userByToken(req.params.token);
  if (!u) return res.render('error', { title: 'Lien expiré', message: 'Ce lien de réinitialisation est invalide ou a expiré.' });
  if (!req.body.password || req.body.password.length < 8) return res.status(400).render('reset', { title: 'Nouveau mot de passe', error: '8 caractères minimum.' });
  db.prepare('UPDATE users SET password_hash = ?, reset_token_hash = NULL, reset_expires = NULL, failed_logins = 0, locked_until = NULL WHERE id = ?').run(bcrypt.hashSync(req.body.password, 10), u.id);
  flash(req, 'success', 'Mot de passe modifié. Vous êtes connecté.');
  await login(req, u);
  res.redirect(homeFor(u));
});

// ----- Vérification du téléphone par SMS -----
router.get('/verification-telephone', requireRole('client', 'artisan'), (req, res) => {
  if (req.user.phone_verified) return res.redirect(req.session.afterVerify || homeFor(req.user));
  if (!req.session.smsSent) { const r = sms.sendCode(req.user); req.session.smsSent = true; req.session.demoCode = r.code; }
  res.render('verify_phone', { title: 'Vérification du téléphone', error: null, demoCode: res.locals.DEMO ? req.session.demoCode : null });
});
router.post('/verification-telephone', requireRole('client', 'artisan'), (req, res) => {
  if (req.body.resend) {
    const r = sms.sendCode(req.user);
    if (r.error) return res.render('verify_phone', { title: 'Vérification du téléphone', error: r.error, demoCode: null });
    req.session.demoCode = r.code; flash(req, 'info', 'Nouveau code envoyé.');
    return res.redirect('/verification-telephone');
  }
  const r = sms.checkCode(req.user, req.body.code || '');
  if (r.error) return res.status(400).render('verify_phone', { title: 'Vérification du téléphone', error: r.error, demoCode: res.locals.DEMO ? req.session.demoCode : null });
  delete req.session.smsSent; delete req.session.demoCode;
  const next = req.session.afterVerify; delete req.session.afterVerify;
  if (req.session.pendingProject) { // finalise la publication du projet déposé avant la vérification
    const pid = req.session.pendingProject; delete req.session.pendingProject;
    require('../lib/projects').publish(pid);
    return res.redirect(`/projet/merci/${pid}`);
  }
  flash(req, 'success', 'Téléphone vérifié ✓');
  res.redirect(next || homeFor(req.user));
});

// ----- Inscription artisan -----
router.get('/inscription/artisan', (req, res) => res.render('signup_artisan', { title: 'Inscription artisan', errors: [], v: { referral: req.query.parrain || '' } }));
router.post('/inscription/artisan', async (req, res) => {
  const v = req.body;
  const trades = [].concat(v.trades || []).filter(t => CATEGORIES.some(c => c.slug === t));
  const deps = (v.departments || '').split(/[\s,;]+/).filter(d => /^(\d{2}|2A|2B)$/i.test(d)).map(d => d.toUpperCase());
  const errors = [];
  if (!v.first_name || !v.last_name) errors.push('Indiquez vos prénom et nom.');
  if (!v.company) errors.push("Indiquez le nom de l'entreprise.");
  if (!siret.isValidSiret(v.siret)) errors.push('Ce numéro SIRET est invalide (14 chiffres, clé de contrôle incorrecte).');
  if (!/^\S+@\S+\.\S+$/.test(v.email || '')) errors.push('Adresse e-mail invalide.');
  if (!/^0[1-9](\s?\d{2}){4}$/.test((v.phone || '').trim())) errors.push('Numéro de téléphone invalide.');
  if (!trades.length) errors.push('Choisissez au moins un métier.');
  if (!deps.length && !/^\d{5}$/.test(v.base_postal_code || '')) errors.push("Indiquez votre code postal ou au moins un département d'intervention.");
  if (!v.password || v.password.length < 8) errors.push('Le mot de passe doit contenir au moins 8 caractères.');
  if (!v.cgv) errors.push('Vous devez accepter les conditions générales de vente.');
  if (v.email && db.prepare('SELECT 1 FROM users WHERE email = ?').get(v.email.trim().toLowerCase())) errors.push('Un compte existe déjà avec cette adresse.');
  const s = siret.format(v.siret || '00000000000000');
  if (siret.isValidSiret(v.siret) && db.prepare('SELECT 1 FROM users WHERE siret = ?').get(s)) errors.push('Ce SIRET est déjà inscrit.');
  const sponsor = v.referral ? db.prepare("SELECT * FROM users WHERE referral_code = ? AND role='artisan'").get(v.referral.trim().toUpperCase()) : null;
  if (v.referral && !sponsor) errors.push('Code de parrainage inconnu.');
  if (errors.length) return res.status(400).render('signup_artisan', { title: 'Inscription artisan', errors, v });

  const check = await siret.lookup(v.siret);
  if (check.status === 'echec') return res.status(400).render('signup_artisan', { title: 'Inscription artisan', errors: ["Ce SIRET n'existe pas ou l'établissement est fermé (source : INSEE)."], v });
  const dep0 = /^\d{5}$/.test(v.base_postal_code || '') ? v.base_postal_code.slice(0, 2) : null;
  if (dep0 && !deps.includes(dep0)) deps.unshift(dep0);
  const lat = parseFloat(v.lat), lng = parseFloat(v.lng);
  const id = db.prepare(`INSERT INTO users (role, first_name, last_name, email, phone, password_hash, company, siret, trades, departments, bio, credits,
      siret_status, siret_name, base_postal_code, base_city, lat, lng, radius_km, referral_code, referred_by, rge, rge_status)
    VALUES ('artisan',?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?)`).run(v.first_name.trim(), v.last_name.trim(), v.email.trim().toLowerCase(), v.phone.trim(),
    bcrypt.hashSync(v.password, 10), v.company.trim(), s, trades.join(','), deps.join(','), (v.bio || '').trim().slice(0, 600),
    check.status, check.name || null, v.base_postal_code || null, (v.base_city || '').trim() || null, isFinite(lat) ? lat : null, isFinite(lng) ? lng : null,
    Math.min(150, Math.max(5, parseInt(v.radius_km, 10) || 30)), newReferralCode(), sponsor ? sponsor.id : null, v.rge ? 1 : 0, v.rge ? 'en_attente' : 'non').lastInsertRowid;
  db.prepare('UPDATE users SET acq_source = ? WHERE id = ?').run(req.session.acq?.source || null, id);
  addTransaction(id, 'bonus', WELCOME_CREDITS, 'Crédits de bienvenue');
  if (sponsor) addTransaction(id, 'bonus', REFERRAL.referee, `Parrainage par ${sponsor.company}`);
  const total = WELCOME_CREDITS + (sponsor ? REFERRAL.referee : 0);
  await login(req, { id });
  flash(req, 'success', `Bienvenue ! ${total} crédits vous sont offerts. Vérifiez votre téléphone, puis complétez votre dossier (Kbis, décennale, URSSAF, réalisations).`);
  req.session.afterVerify = '/artisan/dossier?bienvenue=1';
  res.redirect('/verification-telephone');
});
module.exports = router;
