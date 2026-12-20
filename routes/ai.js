// Fonctions d'IA pour les particuliers : estimation, aide à la rédaction, plan 2D, analyse de devis (bêta).
const router = require('express').Router();
const { db, CATEGORIES } = require('../db');
const { requireRole, track } = require('../lib/auth');
const ai = require('../lib/ai');
const ref = require('../lib/referentiel');

// Limite simple par session (évite les abus et maîtrise le coût de l'API)
function limited(req, max = 30) {
  const now = Date.now();
  req.session.aiHits = (req.session.aiHits || []).filter(t => now - t < 3600e3);
  if (req.session.aiHits.length >= max) return true;
  req.session.aiHits.push(now); return false;
}
function input(b) {
  const category = CATEGORIES.some(c => c.slug === b.category) ? b.category : null;
  const answers = {};
  (ref.R[category]?.questions || []).forEach(q => { if (q.options.includes(b.answers?.[q.name])) answers[q.name] = b.answers[q.name]; });
  return { category, item: ref.item(category, b.item) ? b.item : null, qty: Number(b.qty) || null, answers,
    description: String(b.description || '').slice(0, 3000), department: /^\d{5}$/.test(b.postal_code || '') ? b.postal_code.slice(0, 2) : null, budget: b.budget };
}

// Page publique « Estimer mes travaux » (références et ordres de grandeur)
router.get('/estimer', (req, res) => {
  track(req, 'estimateur_vu', { categorie: req.query.categorie || null });
  res.render('estimer', { title: 'Estimer le prix de mes travaux', REF: ref.R, pre: req.query.categorie || '',
    meta: { description: 'Estimez gratuitement le prix de vos travaux : fourchette de prix, détail des postes, conseils et questions à poser aux artisans.' } });
});
router.get('/api/referentiel/:cat', (req, res) => res.json(ref.R[req.params.cat] || { items: [], questions: [] }));

router.post('/api/ia/estimation', async (req, res) => {
  const p = input(req.body || {});
  if (!p.category) return res.status(400).json({ error: 'Choisissez un métier.' });
  if (limited(req)) return res.json(ai.rulesEstimate(p));
  track(req, 'ia_estimation', { categorie: p.category });
  res.json(await ai.estimate(p, req.user?.id));
});
router.post('/api/ia/description', async (req, res) => {
  const p = input(req.body || {});
  if (!p.category) return res.status(400).json({ error: 'Choisissez un métier.' });
  if (limited(req)) return res.json({ source: 'regles', description: p.description, missing: [] });
  track(req, 'ia_description', { categorie: p.category });
  res.json(await ai.improveDescription(p, req.user?.id));
});

// ---------- Plan 2D (maquette simple d'une pièce) ----------
router.get('/outils/plan', (req, res) => {
  let project = null;
  if (req.query.projet && req.user?.role === 'client') project = db.prepare('SELECT * FROM projects WHERE id = ? AND client_id = ?').get(req.query.projet, req.user.id);
  res.render('planner', { title: 'Plan 2D de ma pièce', FURNITURE: ai.FURNITURE, project, layout: project?.layout ? JSON.parse(project.layout) : null,
    meta: { description: 'Dessinez le plan de votre pièce et testez des aménagements avant de demander vos devis.' } });
});
router.post('/api/ia/plan', async (req, res) => {
  const b = req.body || {};
  const width = Math.min(2000, Math.max(100, Number(b.width) || 300)), length = Math.min(2000, Math.max(100, Number(b.length) || 250));
  const items = [].concat(b.items || []).filter(t => ai.FURNITURE[t]).slice(0, 15);
  const room = String(b.room || 'Pièce').slice(0, 40);
  if (limited(req, 15)) return res.json(ai.rulesLayout({ width, length, items }));
  track(req, 'ia_plan', { room });
  res.json(await ai.suggestLayout({ room, width, length, items, wishes: b.wishes }, req.user?.id));
});
router.post('/client/projet/:id/plan', requireRole('client'), (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND client_id = ?').get(req.params.id, req.user.id);
  if (!p) return res.status(404).json({ error: 'Projet introuvable' });
  const b = req.body || {};
  const els = [].concat(b.elements || []).filter(e => ai.FURNITURE[e.type]).slice(0, 40)
    .map(e => ({ type: e.type, x: Math.round(+e.x || 0), y: Math.round(+e.y || 0), w: Math.round(+e.w || 10), h: Math.round(+e.h || 10) }));
  const layout = { room: String(b.room || '').slice(0, 40), width: Math.min(2000, +b.width || 300), length: Math.min(2000, +b.length || 250), elements: els };
  db.prepare('UPDATE projects SET layout = ? WHERE id = ?').run(JSON.stringify(layout), p.id);
  track(req, 'plan_enregistre', { project: p.id });
  res.json({ ok: true, link: `/client/projet/${p.id}` });
});

// ---------- Aide à l'évaluation d'un devis (bêta) ----------
router.get('/devis/:id/analyse', requireRole('client', 'admin'), async (req, res) => {
  const q = db.prepare('SELECT * FROM quotes WHERE id = ?').get(req.params.id);
  if (!q || (req.user.role === 'client' && q.client_id !== req.user.id)) return res.redirect('/client');
  q.lines = JSON.parse(q.lines);
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(q.project_id);
  const artisan = db.prepare('SELECT * FROM users WHERE id = ?').get(q.artisan_id);
  const analysis = limited(req) ? ai.rulesQuoteAnalysis(q, project, artisan) : await ai.analyzeQuote(q, project, artisan, req.user.id);
  track(req, 'ia_analyse_devis', { quote: q.id, source: analysis.source });
  res.render('quote_analysis', { title: `Analyse du devis ${q.number}`, q, project, artisan, analysis });
});
module.exports = router;
