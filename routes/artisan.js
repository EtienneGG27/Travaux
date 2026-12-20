const router = require('express').Router();
const crypto = require('crypto');
const path = require('path');
const { db, CATEGORIES, PACKS, PLAN, VAT, LEAD_STATUSES, REPORT_REASONS, REFUND_WINDOW_H } = require('../db');
const { flash, requireRole, track } = require('../lib/auth');
const { leadPrice } = require('../lib/pricing');
const { matches, distanceKm } = require('../lib/geo');
const { tx, spend, addTransaction, fulfillPurchase } = require('../lib/credits');
const { notify } = require('../lib/notify');
const { unlockCount, maxFor } = require('../lib/projects');
const { privateDoc, root } = require('../lib/upload');
const payments = require('../lib/payments');

router.use('/artisan', requireRole('artisan'));

// ---------- Fil des projets ----------
router.get('/artisan', (req, res) => {
  const a = req.user;
  const mine = req.query.zone !== 'toutes';
  const tradeFilter = CATEGORIES.some(c => c.slug === req.query.metier) ? req.query.metier : '';
  const sort = req.query.tri === 'proches' ? 'proches' : 'recents';
  let projects = db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM unlocks u WHERE u.project_id=p.id AND u.report_status!='rembourse') unlocks,
      EXISTS(SELECT 1 FROM unlocks u WHERE u.project_id=p.id AND u.artisan_id=?) mine
    FROM projects p WHERE p.status='open' AND p.published=1 AND p.moderation='ok' ORDER BY p.created_at DESC`).all(a.id);
  if (tradeFilter) projects = projects.filter(p => p.category === tradeFilter);
  if (mine) projects = projects.filter(p => tradeFilter ? matches({ ...a, trades: tradeFilter }, p) : matches(a, p));
  projects.forEach(p => { p.distance = distanceKm(a, p); p.pricing = leadPrice(p, a); });
  if (sort === 'proches') projects.sort((x, y) => (x.distance ?? 1e9) - (y.distance ?? 1e9));
  const kpi = db.prepare("SELECT COUNT(*) total, SUM(status='gagne') won FROM unlocks WHERE artisan_id = ? AND report_status != 'rembourse'").get(a.id);
  const todo = [];
  const prog = require('../lib/trust').progress(a);
  if (!prog.complete) todo.push({ text: `Dossier de confiance complété à ${prog.score} % : ${prog.steps.filter(s => !s.done && !s.optional).map(s => s.label.toLowerCase()).slice(0, 2).join(', ') || 'vérification en cours'}.`, link: prog.steps.find(s => !s.done && !s.optional)?.link || '/artisan/dossier' });
  if (a.siret_status !== 'verifie') todo.push({ text: 'Votre SIRET est en cours de vérification par notre équipe.', link: '/artisan/profil' });
  if (a.lat == null) todo.push({ text: 'Indiquez votre adresse de base pour recevoir les chantiers dans un rayon en km.', link: '/artisan/profil#zone' });
  res.render('artisan_feed', { title: 'Projets disponibles', projects, mine, tradeFilter, sort, kpi, todo });
});

router.get('/artisan/projet/:id', (req, res) => {
  const p = db.prepare("SELECT * FROM projects WHERE id = ? AND published = 1 AND moderation = 'ok'").get(req.params.id);
  if (!p) return res.redirect('/artisan');
  db.prepare('UPDATE projects SET views = views + 1 WHERE id = ?').run(p.id);
  const client = db.prepare('SELECT * FROM users WHERE id = ?').get(p.client_id);
  const unlock = db.prepare('SELECT * FROM unlocks WHERE project_id = ? AND artisan_id = ?').get(p.id, req.user.id);
  const count = unlockCount(p.id);
  const quote = unlock && db.prepare('SELECT * FROM quotes WHERE unlock_id = ? ORDER BY id DESC').get(unlock.id);
  const canReport = unlock && unlock.report_status === 'aucun' && db.prepare(`SELECT ? > datetime('now', '-${REFUND_WINDOW_H} hours') ok`).get(unlock.created_at).ok;
  res.render('artisan_project', { title: p.title, p, client, unlock, count, max: maxFor(p), pricing: leadPrice(p, req.user), distance: distanceKm(req.user, p),
    photos: JSON.parse(p.photos || '[]'), quote, canReport });
});

router.post('/artisan/projet/:id/debloquer', (req, res) => {
  const p = db.prepare("SELECT * FROM projects WHERE id = ? AND published = 1 AND moderation = 'ok'").get(req.params.id);
  if (!p) return res.redirect('/artisan');
  const back = `/artisan/projet/${p.id}`;
  const exclusive = req.body.exclusive === '1';
  const result = tx(() => {
    const a = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const fresh = db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id);
    if (db.prepare('SELECT 1 FROM unlocks WHERE project_id = ? AND artisan_id = ?').get(p.id, a.id)) return { already: true };
    const count = unlockCount(p.id);
    if (fresh.status !== 'open' || count >= maxFor(fresh)) return { error: "Ce projet n'est plus disponible." };
    if (exclusive && count > 0) return { error: "L'exclusivité n'est possible que tant qu'aucun artisan n'a débloqué le projet." };
    const price = leadPrice(fresh, a, { exclusive }).price;
    if (a.credits < price) return { missing: price - a.credits };
    db.prepare('INSERT INTO unlocks (project_id, artisan_id, credits_spent, exclusive, pricing_model) VALUES (?,?,?,?,?)').run(p.id, a.id, price, exclusive ? 1 : 0, require('../lib/settings').get('pricing_model'));
    if (exclusive) db.prepare('UPDATE projects SET exclusive = 1 WHERE id = ?').run(p.id);
    spend(a.id, price, `${exclusive ? 'Contact exclusif' : 'Contact'} : ${p.title}`);
    return { ok: true, price, company: a.company };
  });
  if (result.already) return res.redirect(back);
  if (result.error) { flash(req, 'error', result.error); return res.redirect(back); }
  if (result.missing) {
    flash(req, 'error', `Il vous manque ${result.missing} crédit(s) pour débloquer ce contact.`);
    req.session.returnTo = back;
    return res.redirect('/artisan/credits');
  }
  track(req, 'contact_debloque', { project: p.id, credits: result.price, exclusive });
  notify(p.client_id, {
    text: `${result.company} s'intéresse à votre projet « ${p.title} » et va vous contacter.`, link: `/client/projet/${p.id}`,
    email: { subject: `${result.company} va vous contacter`, body: `Bonne nouvelle : l'entreprise ${result.company} a pris votre projet « ${p.title} ». Consultez son profil et ses avis depuis votre espace.` },
    sms: `Batimatch : ${result.company} va vous appeler au sujet de votre projet.`,
  });
  flash(req, 'success', 'Coordonnées débloquées ! Appelez le client rapidement : les premiers artisans à rappeler ont le plus de chances.');
  res.redirect(back);
});

// ---------- Contacts (mini-CRM) et remboursement ----------
router.get('/artisan/contacts', (req, res) => {
  const leads = db.prepare(`SELECT u.*, p.title, p.category, p.city, p.postal_code, p.budget, c.first_name, c.last_name, c.phone, c.email,
      (SELECT COUNT(*) FROM messages m WHERE m.unlock_id=u.id AND m.sender_id=c.id AND m.read=0) unread
    FROM unlocks u JOIN projects p ON p.id=u.project_id JOIN users c ON c.id=p.client_id WHERE u.artisan_id = ? ORDER BY u.created_at DESC`).all(req.user.id);
  res.render('artisan_contacts', { title: 'Mes contacts', leads });
});
router.post('/artisan/contacts/:id', (req, res) => {
  const status = LEAD_STATUSES.some(s => s.slug === req.body.status) ? req.body.status : 'a_contacter';
  db.prepare('UPDATE unlocks SET status = ?, note = ? WHERE id = ? AND artisan_id = ?').run(status, (req.body.note || '').slice(0, 1000), req.params.id, req.user.id);
  flash(req, 'success', 'Suivi mis à jour.');
  const back = req.body.back || '';
  res.redirect(/^\/artisan\/[\w/-]*$/.test(back) ? back : '/artisan/contacts');
});

// Signalement d'un contact non valable : remboursement automatique si le motif est vérifiable
// ou si l'artisan signale peu (moins de 20 % de ses contacts), sinon examen par l'équipe.
router.post('/artisan/contacts/:id/signaler', (req, res) => {
  const u = db.prepare('SELECT u.*, p.title, p.client_id FROM unlocks u JOIN projects p ON p.id=u.project_id WHERE u.id = ? AND u.artisan_id = ?').get(req.params.id, req.user.id);
  const reason = REPORT_REASONS.find(r => r.slug === req.body.reason);
  if (!u || !reason || u.report_status !== 'aucun') return res.redirect('/artisan/contacts');
  const inWindow = db.prepare(`SELECT ? > datetime('now', '-${REFUND_WINDOW_H} hours') ok`).get(u.created_at).ok;
  if (!inWindow) { flash(req, 'error', `Le signalement doit être fait dans les ${REFUND_WINDOW_H} h suivant le déblocage.`); return res.redirect(`/artisan/projet/${u.project_id}`); }
  const stats = db.prepare("SELECT COUNT(*) total, SUM(report_status != 'aucun') reported FROM unlocks WHERE artisan_id = ?").get(req.user.id);
  const client = db.prepare('SELECT * FROM users WHERE id = ?').get(u.client_id);
  const ratio = (stats.reported + 1) / Math.max(stats.total, 1);
  const auto = (reason.slug === 'faux_numero' && !client.phone_verified) || (stats.total >= 3 && ratio <= 0.2) || reason.slug === 'deja_trouve' && db.prepare("SELECT status FROM projects WHERE id = ?").get(u.project_id).status === 'closed';
  tx(() => {
    db.prepare("UPDATE unlocks SET report_reason = ?, reported_at = datetime('now'), report_status = ? WHERE id = ?").run(reason.slug, auto ? 'rembourse' : 'en_attente', u.id);
    if (auto) addTransaction(req.user.id, 'remboursement', u.credits_spent, `Remboursement : ${u.title} (${reason.label})`);
  });
  if (!auto) db.prepare("SELECT id FROM users WHERE role='admin'").all().forEach(a => notify(a.id, { text: `Demande de remboursement : ${req.user.company} – ${reason.label}`, link: '/admin/moderation' }));
  flash(req, 'success', auto ? `Remboursé : ${u.credits_spent} crédits recrédités.` : 'Signalement enregistré : notre équipe vous répond sous 48 h.');
  res.redirect('/artisan/contacts');
});

// ---------- Crédits, factures, abonnement ----------
router.get('/artisan/credits', (req, res) => {
  const txs = db.prepare('SELECT * FROM transactions WHERE artisan_id = ? ORDER BY created_at DESC, id DESC LIMIT 100').all(req.user.id);
  res.render('artisan_credits', { title: 'Mes crédits', tx: txs });
});
router.get('/artisan/factures/:id', (req, res) => {
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ? AND artisan_id = ?').get(req.params.id, req.user.id);
  if (!inv) return res.redirect('/artisan/credits');
  res.render('invoice', { title: `Facture ${inv.number}`, inv, a: req.user });
});

function productOf(params) {
  if (params.pack === PLAN.slug) return { kind: 'plan', slug: PLAN.slug, label: PLAN.label, credits: PLAN.credits, price: PLAN.price };
  const p = PACKS.find(x => x.slug === params.pack);
  return p && { kind: 'pack', slug: p.slug, label: `Pack ${p.label}`, credits: p.credits, price: p.price };
}
router.get('/artisan/paiement/retour', async (req, res, next) => {
  if (payments.mode !== 'stripe') return res.redirect('/artisan/credits');
  try {
    const s = await payments.retrieve(req.query.session_id);
    if (s.payment_status !== 'paid' || s.metadata.artisan_id !== String(req.user.id)) { flash(req, 'error', 'Paiement non confirmé.'); return res.redirect('/artisan/credits'); }
    const r = fulfillPurchase(req.user.id, { kind: s.metadata.kind, slug: s.metadata.slug, ref: s.id });
    flash(req, 'success', r.already ? 'Paiement déjà pris en compte.' : `Paiement accepté : +${r.credits} crédits.`);
    const to = req.session.returnTo; delete req.session.returnTo;
    res.redirect(to || '/artisan/credits');
  } catch (e) { next(e); }
});
router.get('/artisan/paiement/:pack', (req, res) => {
  const product = productOf(req.params);
  if (!product) return res.redirect('/artisan/credits');
  res.render('checkout', { title: 'Paiement', product, error: null, vat: VAT });
});
router.post('/artisan/paiement/:pack', async (req, res, next) => {
  const product = productOf(req.params);
  if (!product) return res.redirect('/artisan/credits');
  if (payments.mode === 'stripe') {
    try { return res.redirect(303, await payments.createCheckout({ kind: product.kind, slug: product.slug, user: req.user, baseUrl: res.locals.BASE_URL })); }
    catch (e) { return next(e); }
  }
  // Paiement SIMULÉ : aucune banque n'est contactée.
  const card = (req.body.card || '').replace(/\s/g, '');
  if (card === '4000000000000002') return res.status(402).render('checkout', { title: 'Paiement', product, vat: VAT, error: 'Paiement refusé par la banque (carte de test « refusée »).' });
  if (!/^\d{16}$/.test(card)) return res.status(400).render('checkout', { title: 'Paiement', product, vat: VAT, error: 'Numéro de carte invalide.' });
  const ref = 'TEST-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const r = fulfillPurchase(req.user.id, { kind: product.kind, slug: product.slug, ref });
  track(req, 'achat', { kind: product.kind, slug: product.slug, ht: product.price });
  flash(req, 'success', `Paiement accepté (mode test, réf. ${ref}) : +${r.credits} crédits. Facture disponible dans l'historique.`);
  const to = req.session.returnTo; delete req.session.returnTo;
  res.redirect(to || '/artisan/credits');
});
router.post('/artisan/abonnement/resilier', (req, res) => {
  db.prepare("UPDATE users SET plan = 'aucun', plan_renews_at = NULL WHERE id = ?").run(req.user.id);
  flash(req, 'success', "Abonnement résilié. Vos crédits restent utilisables, sans date d'expiration.");
  res.redirect('/artisan/credits');
});

// ---------- Profil, vérifications, zone ----------
router.get('/artisan/profil', (req, res) => res.render('artisan_profile_edit', { title: 'Mon profil', v: req.user, errors: [] }));
router.post('/artisan/profil', (req, res) => {
  const v = req.body;
  const trades = [].concat(v.trades || []).filter(t => CATEGORIES.some(c => c.slug === t));
  const deps = (v.departments || '').split(/[\s,;]+/).filter(d => /^(\d{2}|2A|2B)$/i.test(d)).map(d => d.toUpperCase());
  const errors = [];
  if (!trades.length) errors.push('Choisissez au moins un métier.');
  if (!deps.length) errors.push('Indiquez au moins un département.');
  if (v.phone && !/^0[1-9](\s?\d{2}){4}$/.test(v.phone.trim())) errors.push('Téléphone invalide.');
  if (errors.length) return res.status(400).render('artisan_profile_edit', { title: 'Mon profil', v: { ...req.user, ...v, trades: trades.join(',') }, errors });
  const lat = parseFloat(v.lat), lng = parseFloat(v.lng);
  const phone = (v.phone || req.user.phone).trim();
  db.prepare(`UPDATE users SET company=?, phone=?, bio=?, trades=?, departments=?, base_postal_code=?, base_city=?, lat=?, lng=?, radius_km=?, notify_email=?, notify_sms=?,
      phone_verified = CASE WHEN phone = ? THEN phone_verified ELSE 0 END WHERE id=?`)
    .run((v.company || req.user.company).trim(), phone, (v.bio || '').trim().slice(0, 600), trades.join(','), deps.join(','),
      /^\d{5}$/.test(v.base_postal_code || '') ? v.base_postal_code : req.user.base_postal_code, (v.base_city || req.user.base_city || '').trim() || null,
      isFinite(lat) ? lat : req.user.lat, isFinite(lng) ? lng : req.user.lng, Math.min(150, Math.max(5, parseInt(v.radius_km, 10) || 30)),
      v.notify_email ? 1 : 0, v.notify_sms ? 1 : 0, phone, req.user.id);
  flash(req, 'success', 'Profil enregistré.');
  res.redirect('/artisan/profil');
});
router.post('/artisan/profil/assurance', privateDoc.single('insurance'), (req, res) => {
  if (!req.file) { flash(req, 'error', 'Ajoutez un fichier PDF, JPG ou PNG (5 Mo maximum).'); return res.redirect('/artisan/profil#assurance'); }
  const exp = /^\d{4}-\d{2}-\d{2}$/.test(req.body.expires || '') ? req.body.expires : null;
  db.prepare("UPDATE users SET insurance_file = ?, insurance_status = 'en_attente', insurance_expires = ?, rge = ?, rge_status = CASE WHEN ? = 1 AND rge_status != 'validee' THEN 'en_attente' WHEN ? = 0 THEN 'non' ELSE rge_status END WHERE id = ?")
    .run(req.file.filename, exp, req.body.rge ? 1 : 0, req.body.rge ? 1 : 0, req.body.rge ? 1 : 0, req.user.id);
  db.prepare("UPDATE documents SET status = 'remplacee' WHERE artisan_id = ? AND kind = 'decennale' AND status != 'remplacee'").run(req.user.id);
  db.prepare("INSERT INTO documents (artisan_id, kind, file, status, expires_on, meta) VALUES (?, 'decennale', ?, 'en_attente', ?, ?)").run(req.user.id, req.file.filename, exp, JSON.stringify({ activities: (req.user.trades || '').split(',').filter(Boolean) }));
  db.prepare("SELECT id FROM users WHERE role='admin'").all().forEach(a => notify(a.id, { text: `Attestation d'assurance à valider : ${req.user.company}`, link: '/admin/verifications' }));
  flash(req, 'success', 'Attestation envoyée : elle sera vérifiée sous 48 h.');
  res.redirect('/artisan/profil#assurance');
});
router.get('/artisan/profil/assurance/fichier', (req, res) => {
  if (!req.user.insurance_file) return res.redirect('/artisan/profil');
  res.sendFile(path.join(root, 'private', path.basename(req.user.insurance_file)));
});

// ---------- Statistiques ----------
router.get('/artisan/stats', (req, res) => {
  const id = req.user.id;
  const s = db.prepare(`SELECT COUNT(*) contacts, COALESCE(SUM(credits_spent),0) credits, SUM(status='gagne') gagnes, SUM(report_status='rembourse') rembourses
    FROM unlocks WHERE artisan_id = ?`).get(id);
  const bought = db.prepare("SELECT COALESCE(SUM(credits),0) c, COALESCE(SUM(amount_eur),0) e FROM transactions WHERE artisan_id = ? AND type='achat'").get(id);
  const creditValue = bought.c ? bought.e / bought.c : PACKS[1].price / PACKS[1].credits;
  const q = db.prepare("SELECT COUNT(*) sent, SUM(status='accepte') won, COALESCE(SUM(CASE WHEN status='accepte' THEN total_ht END),0) ca FROM quotes WHERE artisan_id = ?").get(id);
  const spentEur = s.credits * creditValue;
  const byCat = db.prepare(`SELECT p.category, COUNT(*) n, SUM(u.status='gagne') won, SUM(u.credits_spent) credits FROM unlocks u JOIN projects p ON p.id=u.project_id
    WHERE u.artisan_id = ? GROUP BY p.category ORDER BY n DESC`).all(id);
  const monthly = db.prepare(`SELECT strftime('%Y-%m', created_at) m, COUNT(*) n FROM unlocks WHERE artisan_id = ? AND created_at > datetime('now','-6 months') GROUP BY m ORDER BY m`).all(id);
  res.render('artisan_stats', { title: 'Mes statistiques', s, q, spentEur, creditValue, byCat, monthly, roi: spentEur ? q.ca / spentEur : null });
});

// ---------- Parrainage ----------
router.get('/artisan/parrainage', (req, res) => {
  const filleuls = db.prepare('SELECT company, created_at, referral_rewarded FROM users WHERE referred_by = ? ORDER BY created_at DESC').all(req.user.id);
  res.render('artisan_referral', { title: 'Parrainage', filleuls });
});
module.exports = router;
