const router = require('express').Router();
const bcrypt = require('bcryptjs');
const fs = require('fs');
const { db, CATEGORIES, BUDGETS, DELAIS } = require('../db');
const { flash, login, requireRole, track } = require('../lib/auth');
const { photos } = require('../lib/upload');
const { checkProject, phoneShared } = require('../lib/moderation');
const projects = require('../lib/projects');
const estimates = require('../lib/estimates');
const ref = require('../lib/referentiel');
const ai = require('../lib/ai');
const R = ref.R;

router.get('/projet/nouveau', (req, res) => {
  if (req.user && req.user.role !== 'client') {
    return res.render('error', { title: 'Compte professionnel', message: 'Pour déposer un projet, déconnectez-vous et utilisez un compte particulier.' });
  }
  track(req, 'wizard_debut', { categorie: req.query.categorie || null });
  res.render('project_new', { title: 'Déposer mon projet', pre: req.query.categorie || '', preItem: req.query.prestation || '', preQty: req.query.qte || '', errors: [], v: {}, estimates, REF: R });
});

router.post('/projet/nouveau', photos.array('photos', 5), async (req, res) => {
  const v = req.body;
  const files = req.files || [];
  const cleanup = () => files.forEach(f => fs.unlink(f.path, () => {}));
  const errors = [];
  if (req.user && req.user.role !== 'client') { cleanup(); return res.redirect('/projet/nouveau'); }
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
    if (v.email && db.prepare('SELECT 1 FROM users WHERE email = ?').get(v.email.trim().toLowerCase())) errors.push("Un compte existe déjà avec cette adresse : connectez-vous d'abord.");
  }
  if (errors.length) { cleanup(); return res.status(400).render('project_new', { title: 'Déposer mon projet', pre: v.category, preItem: '', preQty: '', errors, v, estimates, REF: R }); }

  if (!client) {
    const phone = v.phone.replace(/\s/g, '').replace(/(\d{2})(?=\d)/g, '$1 ');
    const id = db.prepare(`INSERT INTO users (role, first_name, last_name, email, phone, password_hash, phone_verified, acq_source) VALUES ('client',?,?,?,?,?,0,?)`)
      .run(v.first_name.trim(), v.last_name.trim(), v.email.trim().toLowerCase(), phone, bcrypt.hashSync(v.password, 10), req.session.acq?.source || null).lastInsertRowid;
    client = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    await login(req, client);
  }
  const city = v.city.trim();
  const title = ((v.title && v.title.trim()) || `${CATEGORIES.find(c => c.slug === v.category).label} à ${city}`).slice(0, 120);
  const draft = { title, description: v.description.trim().slice(0, 3000), category: v.category };
  const reasons = checkProject(draft, client.id);
  if (phoneShared(client.phone, client.id)) reasons.push('Téléphone utilisé par un autre compte');
  const lat = parseFloat(v.lat), lng = parseFloat(v.lng);
  // Demande guidée : prestation, quantité et réponses aux questions du métier
  const it = ref.item(v.category, v.item);
  const answers = {};
  (R[v.category]?.questions || []).forEach(q => { if (q.options.includes(v['q_' + q.name])) answers[q.name] = v['q_' + q.name]; });
  const details = { item: it ? v.item : null, qty: it && it.unit !== 'forfait' ? Math.min(10000, Math.max(1, Number(v.qty) || 0)) || null : null, answers };
  const est = ai.rulesEstimate({ category: v.category, item: details.item, qty: details.qty, answers, department: v.postal_code.slice(0, 2), budget: v.budget });
  const pid = db.prepare(`INSERT INTO projects (client_id, category, title, description, budget, delai, property, postal_code, city, department, lat, lng, photos, moderation, moderation_reason, published,
      details, estimate_low, estimate_high, ai_estimate, acq_source)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?)`).run(client.id, v.category, title, draft.description, v.budget, v.delai, v.property || null, v.postal_code, city,
    v.postal_code.slice(0, 2), isFinite(lat) ? lat : null, isFinite(lng) ? lng : null, JSON.stringify(files.map(f => f.filename)),
    reasons.length ? 'en_attente' : 'ok', reasons.join(' · ') || null, JSON.stringify(details), est.low, est.high, JSON.stringify(est), req.session.acq?.source || null).lastInsertRowid;
  // Affinage par l'IA en arrière-plan (avant la publication qui suit la vérification SMS)
  if (ai.enabled()) ai.estimate({ category: v.category, item: details.item, qty: details.qty, answers, description: draft.description, department: v.postal_code.slice(0, 2), budget: v.budget }, client.id)
    .then(e => { if (e.source === 'ia') db.prepare('UPDATE projects SET estimate_low = ?, estimate_high = ?, ai_estimate = ? WHERE id = ?').run(e.low, e.high, JSON.stringify(e), pid); }).catch(() => {});
  track(req, 'wizard_envoye', { id: pid });
  if (!client.phone_verified) {
    req.session.pendingProject = pid;
    return res.redirect('/verification-telephone');
  }
  projects.publish(pid);
  res.redirect(`/projet/merci/${pid}`);
});

router.get('/projet/merci/:id', requireRole('client'), (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND client_id = ?').get(req.params.id, req.user.id);
  if (!p) return res.redirect('/client');
  const matching = p.moderation === 'ok' ? projects.matchingArtisans(p).length : 0;
  res.render('project_thanks', { title: 'Projet publié', p, matching });
});
module.exports = router;
