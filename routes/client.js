const router = require('express').Router();
const { db, MAX_UNLOCKS } = require('../db');
const { flash, requireRole } = require('../lib/auth');
const { notify } = require('../lib/notify');
const { unlockCount } = require('../lib/projects');

router.use('/client', requireRole('client'));

router.get('/client', (req, res) => {
  const projects = db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM unlocks u WHERE u.project_id = p.id AND u.report_status != 'rembourse') unlocks,
      (SELECT COUNT(*) FROM quotes q WHERE q.project_id = p.id) quotes,
      (SELECT COUNT(*) FROM messages m JOIN unlocks u ON u.id=m.unlock_id WHERE u.project_id=p.id AND m.sender_id != p.client_id AND m.read=0) unread
    FROM projects p WHERE client_id = ? ORDER BY created_at DESC`).all(req.user.id);
  const worksites = db.prepare(`SELECT w.*, q.number, p.title, a.company FROM worksites w JOIN quotes q ON q.id=w.quote_id JOIN projects p ON p.id=q.project_id
    JOIN users a ON a.id=q.artisan_id WHERE q.client_id = ? ORDER BY w.created_at DESC`).all(req.user.id);
  res.render('client_dashboard', { title: 'Mes projets', projects, worksites });
});

router.get('/client/projet/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND client_id = ?').get(req.params.id, req.user.id);
  if (!p) return res.redirect('/client');
  const artisans = db.prepare(`SELECT a.*, u.id unlock_id, u.created_at unlocked_at, u.exclusive,
      (SELECT ROUND(AVG(rating),1) FROM reviews WHERE artisan_id=a.id AND hidden=0) rating,
      (SELECT COUNT(*) FROM reviews WHERE artisan_id=a.id AND hidden=0) nb_reviews,
      (SELECT rating FROM reviews WHERE artisan_id=a.id AND project_id=u.project_id) my_rating,
      (SELECT COUNT(*) FROM messages m WHERE m.unlock_id=u.id AND m.sender_id=a.id AND m.read=0) unread
    FROM unlocks u JOIN users a ON a.id = u.artisan_id WHERE u.project_id = ? AND u.report_status != 'rembourse' ORDER BY u.created_at`).all(p.id);
  const quotes = db.prepare(`SELECT q.*, a.company, a.insurance_status, a.rge_status,
      (SELECT ROUND(AVG(rating),1) FROM reviews WHERE artisan_id=a.id AND hidden=0) rating
    FROM quotes q JOIN users a ON a.id=q.artisan_id WHERE q.project_id = ? ORDER BY q.total_ttc`).all(p.id);
  res.render('client_project', { title: p.title, p, artisans, quotes, photos: JSON.parse(p.photos || '[]') });
});

router.post('/client/projet/:id/statut', (req, res) => {
  const status = req.body.status === 'closed' ? 'closed' : 'open';
  db.prepare('UPDATE projects SET status = ? WHERE id = ? AND client_id = ?').run(status, req.params.id, req.user.id);
  flash(req, 'success', status === 'closed' ? 'Projet clôturé : plus aucun artisan ne pourra débloquer vos coordonnées.' : 'Projet remis en ligne.');
  res.redirect(`/client/projet/${req.params.id}`);
});

router.post('/client/projet/:id/avis', (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND client_id = ?').get(req.params.id, req.user.id);
  const ok = p && db.prepare('SELECT 1 FROM unlocks WHERE project_id = ? AND artisan_id = ?').get(p.id, req.body.artisan_id);
  const rating = parseInt(req.body.rating, 10);
  if (ok && rating >= 1 && rating <= 5) {
    db.prepare(`INSERT INTO reviews (project_id, artisan_id, client_id, rating, comment) VALUES (?,?,?,?,?)
      ON CONFLICT(project_id, artisan_id) DO UPDATE SET rating=excluded.rating, comment=excluded.comment, hidden=0, reported=0`)
      .run(p.id, req.body.artisan_id, req.user.id, rating, (req.body.comment || '').trim().slice(0, 1000));
    notify(+req.body.artisan_id, { text: `Nouvel avis ${'★'.repeat(rating)} de ${req.user.first_name}.`, link: `/artisans/${req.body.artisan_id}` });
    flash(req, 'success', 'Merci pour votre avis !');
  }
  res.redirect(`/client/projet/${req.params.id}`);
});
module.exports = router;
