const router = require('express').Router();
const { db, CATEGORIES, MAX_UNLOCKS } = require('../db');
const { list } = require('../lib/geo');
const estimates = require('../lib/estimates');
const { track } = require('../lib/auth');

router.get('/', (req, res) => {
  const reviews = db.prepare(`SELECT r.*, u.first_name, a.company, a.id artisan_id FROM reviews r JOIN users u ON u.id=r.client_id JOIN users a ON a.id=r.artisan_id
    WHERE r.hidden = 0 ORDER BY r.created_at DESC LIMIT 3`).all();
  const stats = {
    artisans: db.prepare("SELECT COUNT(*) n FROM users WHERE role='artisan' AND suspended=0").get().n,
    projects: db.prepare('SELECT COUNT(*) n FROM projects').get().n,
    rating: db.prepare('SELECT ROUND(AVG(rating),1) r FROM reviews WHERE hidden=0').get().r,
    deps: new Set(db.prepare("SELECT departments FROM users WHERE role='artisan' AND suspended=0").all().flatMap(a => list(a.departments))).size,
  };
  const byCat = Object.fromEntries(db.prepare("SELECT category, COUNT(*) n FROM projects WHERE status='open' GROUP BY category").all().map(r => [r.category, r.n]));
  res.render('home', { title: 'Trouvez le bon artisan pour vos travaux', reviews, stats, byCat });
});
router.get('/credits-photos', (req, res) => res.render('photo_credits', { title: 'Crédits photos', PHOTOS: require('../lib/photos').PHOTOS }));
router.get('/comment-ca-marche', (req, res) => res.render('how', { title: 'Comment ça marche' }));
router.get('/tarifs', (req, res) => res.render('pricing', { title: 'Tarifs artisans' }));
router.get('/aides-renovation', (req, res) => res.render('aides', { title: 'Aides à la rénovation', meta: { description: 'MaPrimeRénov’, CEE, éco-PTZ, TVA réduite : les aides pour financer vos travaux de rénovation énergétique.' } }));
router.get('/prix-travaux', (req, res) => res.render('estimates', { title: 'Prix des travaux', estimates, meta: { description: 'Fourchettes de prix indicatives pour vos travaux : plomberie, électricité, peinture, isolation, toiture…' } }));
router.get('/api/estimations/:cat', (req, res) => res.json(estimates[req.params.cat] || []));

const LEGAL = {
  'mentions-legales': 'Mentions légales', cgu: "Conditions générales d'utilisation", 'cgv-artisans': 'Conditions générales de vente (artisans)',
  confidentialite: 'Politique de confidentialité', cookies: 'Cookies',
};
router.get('/legal/:page', (req, res, next) => {
  if (!LEGAL[req.params.page]) return next();
  res.render(`legal/${req.params.page}`, { title: LEGAL[req.params.page] });
});

// ----- Annuaire public (référencement naturel) -----
function artisansFor(category, dep) {
  return db.prepare(`SELECT a.*, (SELECT ROUND(AVG(rating),1) FROM reviews WHERE artisan_id=a.id AND hidden=0) rating,
      (SELECT COUNT(*) FROM reviews WHERE artisan_id=a.id AND hidden=0) nb_reviews
    FROM users a WHERE role='artisan' AND suspended=0 AND (','||trades||',') LIKE ? AND (','||departments||',') LIKE ? ORDER BY rating DESC NULLS LAST, nb_reviews DESC`)
    .all(`%,${category},%`, `%,${dep},%`);
}
router.get('/annuaire', (req, res) => {
  const artisans = db.prepare("SELECT trades, departments FROM users WHERE role='artisan' AND suspended=0").all();
  const combos = {};
  artisans.forEach(a => list(a.trades).forEach(t => list(a.departments).forEach(d => { const k = `${t}|${d}`; combos[k] = (combos[k] || 0) + 1; })));
  const rows = Object.entries(combos).map(([k, n]) => { const [t, d] = k.split('|'); return { t, d, n }; }).sort((a, b) => a.d.localeCompare(b.d) || a.t.localeCompare(b.t));
  res.render('directory', { title: 'Annuaire des artisans', rows, meta: { description: 'Trouvez un artisan vérifié près de chez vous : plombier, électricien, peintre, couvreur… par département.' } });
});
router.get('/artisans/:metier/:dep', (req, res, next) => {
  const c = CATEGORIES.find(x => x.slug === req.params.metier);
  if (!c || !/^(\d{2}|2A|2B)$/.test(req.params.dep)) return next();
  const artisans = artisansFor(c.slug, req.params.dep);
  const projects = db.prepare("SELECT COUNT(*) n FROM projects WHERE category=? AND department=?").get(c.slug, req.params.dep).n;
  res.render('directory_list', { title: `${c.label} dans le ${req.params.dep}`, c, dep: req.params.dep, artisans, projects, estimates: estimates[c.slug] || [],
    meta: { description: `${artisans.length} artisan(s) en ${c.label.toLowerCase()} dans le département ${req.params.dep}. Comparez les avis et recevez jusqu'à ${MAX_UNLOCKS} devis gratuits.` } });
});
router.get('/artisans/:id', (req, res) => {
  const a = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'artisan' AND suspended = 0").get(req.params.id);
  if (!a) return res.status(404).render('error', { title: 'Introuvable', message: "Cet artisan n'existe pas." });
  const reviews = db.prepare('SELECT r.*, u.first_name FROM reviews r JOIN users u ON u.id = r.client_id WHERE artisan_id = ? AND hidden = 0 ORDER BY r.created_at DESC').all(a.id);
  const avg = reviews.length ? (reviews.reduce((s, r) => s + r.rating, 0) / reviews.length).toFixed(1) : null;
  const done = db.prepare("SELECT COUNT(*) n FROM quotes WHERE artisan_id = ? AND status = 'accepte'").get(a.id).n;
  const trust = require('../lib/trust');
  const prog = trust.progress(a);
  const works = db.prepare('SELECT * FROM portfolio WHERE artisan_id = ? ORDER BY position, id DESC').all(a.id).map(w => ({ ...w, photos: JSON.parse(w.photos) }));
  res.render('artisan_public', { title: a.company, a, reviews, avg, done, prog, works, meta: { description: `${a.company} : ${(a.bio || '').slice(0, 140)}` } });
});
router.get('/sitemap.xml', (req, res) => {
  const base = res.locals.BASE_URL;
  const urls = ['/', '/comment-ca-marche', '/tarifs', '/annuaire', '/aides-renovation', '/prix-travaux'];
  const artisans = db.prepare("SELECT id, trades, departments FROM users WHERE role='artisan' AND suspended=0").all();
  const combos = new Set();
  artisans.forEach(a => { urls.push(`/artisans/${a.id}`); list(a.trades).forEach(t => list(a.departments).forEach(d => combos.add(`/artisans/${t}/${d}`))); });
  urls.push(...combos);
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${base}${u}</loc></url>`).join('\n')}\n</urlset>`);
});
router.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nDisallow: /artisan/\nDisallow: /client/\nDisallow: /admin\nDisallow: /chantier/\nDisallow: /devis/\nDisallow: /messages/\nSitemap: ${res.locals.BASE_URL}/sitemap.xml\n`));
router.get('/hors-ligne', (req, res) => res.render('offline', { title: 'Hors ligne' }));

// Événements envoyés par le navigateur (étapes du formulaire de dépôt)
const ALLOWED_EVENTS = ['wizard_etape', 'wizard_abandon', 'pwa_installee'];
router.post('/e', (req, res) => {
  const name = req.body && req.body.name;
  if (ALLOWED_EVENTS.includes(name)) track(req, name, { step: Number(req.body.step) || null });
  res.status(204).end();
});
module.exports = router;
