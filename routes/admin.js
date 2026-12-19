const router = require('express').Router();
const path = require('path');
const { db, MAX_UNLOCKS } = require('../db');
const { flash, requireRole } = require('../lib/auth');
const { notify } = require('../lib/notify');
const { addTransaction, tx } = require('../lib/credits');
const { alertArtisans } = require('../lib/projects');
const siret = require('../lib/siret');
const { root } = require('../lib/upload');

router.use('/admin', requireRole('admin'));
const n = (sql, ...a) => db.prepare(sql).get(...a).n;

router.get('/admin', (req, res) => {
  const s = {
    clients: n("SELECT COUNT(*) n FROM users WHERE role='client'"),
    artisans: n("SELECT COUNT(*) n FROM users WHERE role='artisan'"),
    projects: n('SELECT COUNT(*) n FROM projects WHERE published=1'),
    open: n("SELECT COUNT(*) n FROM projects WHERE status='open' AND published=1 AND moderation='ok'"),
    unlocks: n("SELECT COUNT(*) n FROM unlocks WHERE report_status != 'rembourse'"),
    revenue: n("SELECT COALESCE(SUM(amount_eur),0) n FROM transactions WHERE type='achat'"),
    revenue30: n("SELECT COALESCE(SUM(amount_eur),0) n FROM transactions WHERE type='achat' AND created_at > datetime('now','-30 days')"),
    subscribers: n("SELECT COUNT(*) n FROM users WHERE plan='pro_mensuel'"),
    quotesSigned: n("SELECT COUNT(*) n FROM quotes WHERE status='accepte'"),
    gmv: n("SELECT COALESCE(SUM(total_ttc),0) n FROM quotes WHERE status='accepte'"),
    toModerate: n("SELECT COUNT(*) n FROM projects WHERE moderation='en_attente' AND published=1") + n("SELECT COUNT(*) n FROM unlocks WHERE report_status='en_attente'")
      + n("SELECT COUNT(*) n FROM users WHERE insurance_status='en_attente' OR rge_status='en_attente' OR (role='artisan' AND siret_status!='verifie')") + n('SELECT COUNT(*) n FROM reviews WHERE reported=1 AND hidden=0'),
  };
  // Entonnoir du formulaire de dépôt (30 derniers jours, par visiteur)
  const steps = [1, 2, 3, 4, 5].map(k => ({ k, n: n(`SELECT COUNT(DISTINCT sid) n FROM events WHERE name='wizard_etape' AND json_extract(props,'$.step')=? AND created_at > datetime('now','-30 days')`, k) }));
  const funnel = {
    debut: n("SELECT COUNT(DISTINCT sid) n FROM events WHERE name='wizard_debut' AND created_at > datetime('now','-30 days')"),
    steps,
    envoye: n("SELECT COUNT(*) n FROM events WHERE name='wizard_envoye' AND created_at > datetime('now','-30 days')"),
    publie: n("SELECT COUNT(*) n FROM events WHERE name='projet_publie' AND created_at > datetime('now','-30 days')"),
  };
  const visits = n("SELECT COUNT(DISTINCT sid) n FROM events WHERE name='page_vue' AND created_at > datetime('now','-30 days')");
  const topPages = db.prepare("SELECT json_extract(props,'$.path') p, COUNT(*) n FROM events WHERE name='page_vue' AND created_at > datetime('now','-30 days') GROUP BY p ORDER BY n DESC LIMIT 8").all();
  const projects = db.prepare(`SELECT p.*, c.first_name, c.last_name, (SELECT COUNT(*) FROM unlocks u WHERE u.project_id=p.id AND u.report_status!='rembourse') unlocks
    FROM projects p JOIN users c ON c.id=p.client_id ORDER BY p.created_at DESC LIMIT 30`).all();
  const tx30 = db.prepare(`SELECT t.*, a.company FROM transactions t JOIN users a ON a.id=t.artisan_id ORDER BY t.created_at DESC, t.id DESC LIMIT 15`).all();
  res.render('admin/dashboard', { title: 'Administration', s, funnel, visits, topPages, projects, tx: tx30 });
});

router.get('/admin/artisans', (req, res) => {
  const artisans = db.prepare(`SELECT a.*, (SELECT COUNT(*) FROM unlocks WHERE artisan_id=a.id) unlocks,
      (SELECT COUNT(*) FROM unlocks WHERE artisan_id=a.id AND report_status!='aucun') reports,
      (SELECT COALESCE(SUM(amount_eur),0) FROM transactions WHERE artisan_id=a.id AND type='achat') spent
    FROM users a WHERE role='artisan' ORDER BY created_at DESC`).all();
  res.render('admin/artisans', { title: 'Artisans', artisans });
});
router.post('/admin/artisan/:id/credits', (req, res) => {
  const c = parseInt(req.body.credits, 10);
  if (c) addTransaction(req.params.id, c > 0 ? 'bonus' : 'depense', c, c > 0 ? 'Geste commercial' : 'Ajustement administrateur');
  res.redirect('/admin/artisans');
});
router.post('/admin/utilisateur/:id/suspendre', (req, res) => {
  db.prepare("UPDATE users SET suspended = 1 - suspended WHERE id = ? AND role != 'admin'").run(req.params.id);
  res.redirect(req.get('referer') || '/admin');
});
router.post('/admin/artisan/:id/siret', async (req, res) => {
  const a = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (req.body.force) db.prepare('UPDATE users SET siret_status = ? WHERE id = ?').run(req.body.force === 'ok' ? 'verifie' : 'echec', a.id);
  else {
    const r = await siret.lookup(a.siret);
    db.prepare('UPDATE users SET siret_status = ?, siret_name = COALESCE(?, siret_name) WHERE id = ?').run(r.status, r.name || null, a.id);
    flash(req, r.status === 'non_verifie' ? 'error' : 'success', r.status === 'non_verifie' ? "L'API Sirene est injoignable : validez manuellement après contrôle sur annuaire-entreprises.data.gouv.fr." : `Résultat : ${r.status}${r.name ? ` (${r.name})` : ''}`);
  }
  res.redirect('/admin/moderation');
});
router.post('/admin/artisan/:id/assurance', (req, res) => {
  const ok = req.body.decision === 'ok';
  db.prepare('UPDATE users SET insurance_status = ? WHERE id = ?').run(ok ? 'validee' : 'refusee', req.params.id);
  // Garde le dossier de justificatifs cohérent avec cette décision
  db.prepare("UPDATE documents SET status = ?, check_method = 'controle_visuel', checked_at = datetime('now') WHERE artisan_id = ? AND kind = 'decennale' AND status = 'en_attente'").run(ok ? 'validee' : 'refusee', req.params.id);
  notify(+req.params.id, { text: ok ? '✓ Attestation décennale validée : badge « Assuré » affiché.' : 'Attestation décennale refusée : merci d’envoyer un document lisible et en cours de validité.', link: '/artisan/profil#assurance' });
  res.redirect('/admin/moderation');
});
router.post('/admin/artisan/:id/rge', (req, res) => {
  const ok = req.body.decision === 'ok';
  db.prepare('UPDATE users SET rge_status = ? WHERE id = ?').run(ok ? 'validee' : 'refusee', req.params.id);
  notify(+req.params.id, { text: ok ? '✓ Qualification RGE validée.' : 'Qualification RGE non validée.', link: '/artisan/profil' });
  res.redirect('/admin/moderation');
});
router.get('/admin/artisan/:id/assurance', (req, res) => {
  const a = db.prepare('SELECT insurance_file FROM users WHERE id = ?').get(req.params.id);
  if (!a || !a.insurance_file) return res.redirect('/admin/moderation');
  res.sendFile(path.join(root, 'private', path.basename(a.insurance_file)));
});

router.get('/admin/moderation', (req, res) => {
  const projects = db.prepare(`SELECT p.*, c.first_name, c.last_name, c.email FROM projects p JOIN users c ON c.id=p.client_id WHERE p.moderation='en_attente' AND p.published=1 ORDER BY p.created_at`).all();
  const refunds = db.prepare(`SELECT u.*, p.title, a.company, c.phone_verified,
      (SELECT COUNT(*) FROM unlocks WHERE artisan_id=a.id) total, (SELECT COUNT(*) FROM unlocks WHERE artisan_id=a.id AND report_status!='aucun') reports
    FROM unlocks u JOIN projects p ON p.id=u.project_id JOIN users a ON a.id=u.artisan_id JOIN users c ON c.id=p.client_id WHERE u.report_status='en_attente'`).all();
  const checks = db.prepare(`SELECT * FROM users WHERE role='artisan' AND (insurance_status='en_attente' OR rge_status='en_attente' OR siret_status!='verifie') ORDER BY created_at`).all();
  const reviews = db.prepare('SELECT r.*, a.company, c.first_name FROM reviews r JOIN users a ON a.id=r.artisan_id JOIN users c ON c.id=r.client_id WHERE r.reported=1 AND r.hidden=0').all();
  res.render('admin/moderation', { title: 'Modération', projects, refunds, checks, reviews });
});
router.post('/admin/projet/:id/moderer', (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  if (!p) return res.redirect('/admin/moderation');
  if (req.body.decision === 'ok') {
    db.prepare("UPDATE projects SET moderation='ok' WHERE id=?").run(p.id);
    const k = alertArtisans({ ...p, moderation: 'ok' });
    notify(p.client_id, { text: `Votre projet « ${p.title} » est en ligne.`, link: `/client/projet/${p.id}` });
    flash(req, 'success', `Projet validé, ${k} artisan(s) alerté(s).`);
  } else {
    db.prepare("UPDATE projects SET moderation='rejete', status='closed' WHERE id=?").run(p.id);
    notify(p.client_id, { text: `Votre projet « ${p.title} » n'a pas pu être publié : ${req.body.reason || 'non conforme aux conditions d’utilisation'}.`, link: `/client/projet/${p.id}` });
  }
  res.redirect('/admin/moderation');
});
router.post('/admin/projet/:id/statut', (req, res) => {
  db.prepare('UPDATE projects SET status = ? WHERE id = ?').run(req.body.status === 'closed' ? 'closed' : 'open', req.params.id);
  res.redirect('/admin');
});
router.post('/admin/remboursement/:id', (req, res) => {
  const u = db.prepare('SELECT u.*, p.title FROM unlocks u JOIN projects p ON p.id=u.project_id WHERE u.id = ? AND report_status = ?').get(req.params.id, 'en_attente');
  if (!u) return res.redirect('/admin/moderation');
  const ok = req.body.decision === 'ok';
  tx(() => {
    db.prepare('UPDATE unlocks SET report_status = ? WHERE id = ?').run(ok ? 'rembourse' : 'refuse', u.id);
    if (ok) addTransaction(u.artisan_id, 'remboursement', u.credits_spent, `Remboursement : ${u.title}`);
  });
  notify(u.artisan_id, { text: ok ? `Remboursement accepté : +${u.credits_spent} crédits.` : `Remboursement refusé pour « ${u.title} ».`, link: '/artisan/credits' });
  res.redirect('/admin/moderation');
});
router.post('/admin/avis/:id', (req, res) => {
  db.prepare('UPDATE reviews SET hidden = ?, reported = 0 WHERE id = ?').run(req.body.decision === 'masquer' ? 1 : 0, req.params.id);
  res.redirect('/admin/moderation');
});
router.get('/admin/envois', (req, res) => {
  const items = db.prepare('SELECT * FROM outbox ORDER BY id DESC LIMIT 100').all();
  res.render('admin/outbox', { title: 'E-mails et SMS envoyés', items });
});
router.get('/admin/clients', (req, res) => {
  const clients = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM projects WHERE client_id=c.id) projects,
      (SELECT COUNT(*) FROM users o WHERE o.phone=c.phone AND o.id!=c.id) shared FROM users c WHERE role='client' ORDER BY created_at DESC`).all();
  res.render('admin/clients', { title: 'Particuliers', clients });
});
// ---------- Tarification des contacts : choix du modèle et simulateur ----------
const settings = require('../lib/settings');
const { simulate } = require('../lib/pricing');
router.get('/admin/tarification', (req, res) => {
  const cfg = settings.all();
  const test = { ...cfg, ...Object.fromEntries(Object.entries(req.query).filter(([k]) => k in settings.DEFAULTS)) };
  const rows = simulate(test);
  const avg = k => rows.length ? rows.reduce((a, r) => a + k(r), 0) / rows.length : 0;
  const aiStats = db.prepare("SELECT feature, source, COUNT(*) n, ROUND(AVG(ms)) ms FROM ai_calls WHERE created_at > datetime('now','-30 days') GROUP BY feature, source ORDER BY feature").all();
  res.render('admin/pricing', { title: 'Tarification des contacts', cfg, test, rows, avgBudget: avg(r => r.budgetModel), avgScale: avg(r => r.scale.credits), aiStats, aiKey: !!process.env.ANTHROPIC_API_KEY });
});
router.post('/admin/tarification', (req, res) => {
  const v = req.body;
  if (['budget', 'ampleur'].includes(v.pricing_model)) settings.set('pricing_model', v.pricing_model);
  for (const [k, min, max] of [['pricing_pct', 0.05, 10], ['credit_value_eur', 0.5, 20], ['pricing_min', 1, 20], ['pricing_max', 2, 200]]) {
    const n = Number(String(v[k] ?? '').replace(',', '.'));
    if (isFinite(n) && n >= min && n <= max) settings.set(k, n);
  }
  settings.set('ai_enabled', v.ai_enabled ? '1' : '0');
  flash(req, 'success', `Réglages enregistrés. Modèle actif : ${settings.get('pricing_model') === 'ampleur' ? "selon l'ampleur des travaux" : 'grille par budget'}.`);
  res.redirect('/admin/tarification');
});

// ---------- Acquisition : d'où viennent les particuliers ----------
router.get('/admin/acquisition', (req, res) => {
  const since = "datetime('now','-30 days')";
  const sources = db.prepare(`SELECT COALESCE(json_extract(props,'$.source'),'direct') source, COUNT(DISTINCT sid) visits FROM events WHERE name='arrivee' AND created_at > ${since} GROUP BY source`).all();
  const projectsBy = db.prepare(`SELECT COALESCE(acq_source,'direct') source, COUNT(*) n FROM projects WHERE published=1 AND created_at > ${since} GROUP BY source`).all();
  const artisansBy = db.prepare(`SELECT COALESCE(acq_source,'direct') source, COUNT(*) n FROM users WHERE role='artisan' AND created_at > ${since} GROUP BY source`).all();
  const campaigns = db.prepare(`SELECT json_extract(props,'$.source') source, json_extract(props,'$.campaign') campaign, COUNT(DISTINCT sid) visits FROM events WHERE name='arrivee' AND json_extract(props,'$.campaign') IS NOT NULL AND created_at > ${since} GROUP BY source, campaign ORDER BY visits DESC LIMIT 20`).all();
  const all = [...new Set([...sources, ...projectsBy, ...artisansBy].map(r => r.source))];
  const get = (list, s, k = 'n') => (list.find(r => r.source === s) || {})[k] || 0;
  const table = all.map(s => ({ source: s, visits: get(sources, s, 'visits'), projects: get(projectsBy, s), artisans: get(artisansBy, s) })).sort((a, b) => b.visits - a.visits);
  res.render('admin/acquisition', { title: 'Acquisition', table, campaigns });
});
module.exports = router;
