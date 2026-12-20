// Fonctions partagées particulier / artisan : notifications, messagerie, devis signés, suivi de chantier.
const router = require('express').Router();
const crypto = require('crypto');
const { db, WORKSITE_STEPS } = require('../db');
const { flash, requireRole, track } = require('../lib/auth');
const { notify } = require('../lib/notify');
const { tx } = require('../lib/credits');

const auth = requireRole('client', 'artisan');

// ---------- Notifications ----------
router.get('/notifications', auth, (req, res) => {
  const items = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60').all(req.user.id);
  db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user.id);
  res.render('notifications', { title: 'Notifications', items });
});
router.get('/api/notifications/count', (req, res) => {
  if (!req.user) return res.json({ n: 0 });
  const last = db.prepare('SELECT id, text, link FROM notifications WHERE user_id = ? AND read = 0 ORDER BY id DESC LIMIT 1').get(req.user.id);
  res.json({ n: res.locals.unread, last });
});

// ---------- Messagerie (par mise en relation) ----------
function thread(unlockId, user) {
  const t = db.prepare(`SELECT u.*, p.title, p.client_id, p.id pid, a.company, a.first_name a_first, c.first_name c_first, c.last_name c_last
    FROM unlocks u JOIN projects p ON p.id=u.project_id JOIN users a ON a.id=u.artisan_id JOIN users c ON c.id=p.client_id WHERE u.id = ?`).get(unlockId);
  if (!t || (t.artisan_id !== user.id && t.client_id !== user.id) || t.report_status === 'rembourse') return null;
  return t;
}
router.get('/messages', auth, (req, res) => {
  const col = req.user.role === 'artisan' ? 'u.artisan_id' : 'p.client_id';
  const threads = db.prepare(`SELECT u.id, p.title, a.company, c.first_name, c.last_name,
      (SELECT body FROM messages WHERE unlock_id=u.id ORDER BY id DESC LIMIT 1) last, (SELECT created_at FROM messages WHERE unlock_id=u.id ORDER BY id DESC LIMIT 1) last_at,
      (SELECT COUNT(*) FROM messages WHERE unlock_id=u.id AND sender_id != ? AND read=0) unread
    FROM unlocks u JOIN projects p ON p.id=u.project_id JOIN users a ON a.id=u.artisan_id JOIN users c ON c.id=p.client_id
    WHERE ${col} = ? AND u.report_status != 'rembourse' ORDER BY COALESCE(last_at, u.created_at) DESC`).all(req.user.id, req.user.id);
  res.render('messages_list', { title: 'Messages', threads });
});
router.get('/messages/:id', auth, (req, res) => {
  const t = thread(req.params.id, req.user);
  if (!t) return res.redirect('/messages');
  db.prepare('UPDATE messages SET read = 1 WHERE unlock_id = ? AND sender_id != ?').run(t.id, req.user.id);
  const msgs = db.prepare('SELECT * FROM messages WHERE unlock_id = ? ORDER BY id').all(t.id);
  let templates = [];
  if (req.user.role === 'artisan') { require('../lib/pro').ensureTemplates(req.user.id); templates = db.prepare('SELECT * FROM reply_templates WHERE artisan_id = ? ORDER BY id').all(req.user.id); }
  res.render('messages_thread', { title: 'Messages', t, msgs, templates });
});
router.post('/messages/:id', auth, (req, res) => {
  const t = thread(req.params.id, req.user);
  const body = (req.body.body || '').trim().slice(0, 2000);
  if (!t) return res.redirect('/messages');
  if (body) {
    db.prepare('INSERT INTO messages (unlock_id, sender_id, body) VALUES (?,?,?)').run(t.id, req.user.id, body);
    const to = req.user.id === t.artisan_id ? t.client_id : t.artisan_id;
    const from = req.user.role === 'artisan' ? t.company : `${t.c_first} ${t.c_last[0]}.`;
    notify(to, { text: `💬 ${from} : ${body.slice(0, 80)}`, link: `/messages/${t.id}`, email: { subject: `Nouveau message de ${from}`, body: `${from} vous a écrit au sujet de « ${t.title} » :\n\n${body}` } });
    // Réponse automatique de l'artisan (au plus une toutes les 12 h par conversation)
    if (req.user.id === t.client_id) {
      const a = db.prepare('SELECT * FROM users WHERE id = ?').get(t.artisan_id);
      const recent = db.prepare("SELECT 1 FROM messages WHERE unlock_id = ? AND sender_id = ? AND created_at > datetime('now','-12 hours')").get(t.id, a.id);
      if (a.autoreply_on && a.autoreply_text && !recent) {
        db.prepare('INSERT INTO messages (unlock_id, sender_id, body) VALUES (?,?,?)').run(t.id, a.id, `[Réponse automatique] ${a.autoreply_text.replace(/\{prenom\}/g, t.c_first).replace(/\{entreprise\}/g, a.company)}`.slice(0, 2000));
      }
    }
  }
  if (req.get('accept') === 'application/json') return res.json({ ok: true });
  res.redirect(`/messages/${t.id}#bas`);
});

// ---------- Devis ----------
function quoteFor(id, user) {
  const q = db.prepare(`SELECT q.*, p.title, p.city, p.postal_code, p.category, a.company, a.siret, a.phone a_phone, a.email a_email, a.first_name a_first, a.last_name a_last,
      a.insurance_status, a.rge_status, c.first_name c_first, c.last_name c_last, c.email c_email
    FROM quotes q JOIN projects p ON p.id=q.project_id JOIN users a ON a.id=q.artisan_id JOIN users c ON c.id=q.client_id WHERE q.id = ?`).get(id);
  if (!q || (q.artisan_id !== user.id && q.client_id !== user.id && user.role !== 'admin')) return null;
  q.lines = JSON.parse(q.lines);
  return q;
}
router.get('/devis/nouveau/:unlockId', requireRole('artisan'), (req, res) => {
  const t = thread(req.params.unlockId, req.user);
  if (!t || t.artisan_id !== req.user.id) return res.redirect('/artisan/contacts');
  res.render('quote_new', { title: 'Nouveau devis', t, error: null, catalog: db.prepare('SELECT * FROM catalog_items WHERE artisan_id = ? ORDER BY label').all(req.user.id) });
});
router.post('/devis/nouveau/:unlockId', requireRole('artisan'), (req, res) => {
  const t = thread(req.params.unlockId, req.user);
  if (!t || t.artisan_id !== req.user.id) return res.redirect('/artisan/contacts');
  const labels = [].concat(req.body.label || []), qtys = [].concat(req.body.qty || []), units = [].concat(req.body.unit || []), prices = [].concat(req.body.price || []);
  const lines = labels.map((l, i) => ({ label: String(l).trim().slice(0, 200), qty: +String(qtys[i]).replace(',', '.'), unit: String(units[i] || 'u').slice(0, 20), price: +String(prices[i]).replace(',', '.') }))
    .filter(l => l.label && l.qty > 0 && l.price >= 0);
  const vat = [5.5, 10, 20].includes(+req.body.vat_rate) ? +req.body.vat_rate : 10;
  if (!lines.length) return res.status(400).render('quote_new', { title: 'Nouveau devis', t, error: 'Ajoutez au moins une ligne avec une quantité et un prix.', catalog: [] });
  const ht = +lines.reduce((s, l) => s + l.qty * l.price, 0).toFixed(2);
  const year = new Date().getFullYear();
  const n = db.prepare('SELECT COUNT(*) n FROM quotes WHERE number LIKE ?').get(`DEV-${year}-%`).n + 1;
  const id = db.prepare(`INSERT INTO quotes (number, unlock_id, project_id, artisan_id, client_id, lines, total_ht, vat_rate, total_ttc, duration, start_date, validity_days, deposit_pct, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(`DEV-${year}-${String(n).padStart(4, '0')}`, t.id, t.pid, req.user.id, t.client_id, JSON.stringify(lines), ht, vat,
    +(ht * (1 + vat / 100)).toFixed(2), (req.body.duration || '').slice(0, 60) || null, /^\d{4}-\d{2}-\d{2}$/.test(req.body.start_date || '') ? req.body.start_date : null,
    Math.min(90, Math.max(7, parseInt(req.body.validity_days, 10) || 30)), Math.min(50, Math.max(0, parseInt(req.body.deposit_pct, 10) || 30)), (req.body.notes || '').slice(0, 1000) || null).lastInsertRowid;
  db.prepare("UPDATE unlocks SET status = 'devis_envoye' WHERE id = ? AND status IN ('a_contacter','contacte')").run(t.id);
  notify(t.client_id, { text: `📄 ${t.company} vous a envoyé un devis.`, link: `/devis/${id}`, email: { subject: `Nouveau devis de ${t.company}`, body: `Vous avez reçu un devis pour « ${t.title} ». Comparez-le et signez-le en ligne depuis votre espace.` } });
  track(req, 'devis_envoye', { id });
  flash(req, 'success', 'Devis envoyé au client.');
  res.redirect(`/devis/${id}`);
});
router.get('/devis/:id', auth, (req, res) => {
  const q = quoteFor(req.params.id, req.user);
  if (!q) return res.redirect('/');
  const worksite = db.prepare('SELECT id FROM worksites WHERE quote_id = ?').get(q.id);
  const expired = q.status === 'envoye' && db.prepare(`SELECT datetime(?, '+' || ? || ' days') < datetime('now') e`).get(q.created_at, q.validity_days).e;
  res.render('quote_view', { title: `Devis ${q.number}`, q, worksite, expired });
});
// Signature électronique simple : nom + tracé + case à cocher, horodatage, IP et empreinte du devis.
router.post('/devis/:id/signer', requireRole('client'), (req, res) => {
  const q = quoteFor(req.params.id, req.user);
  if (!q || q.client_id !== req.user.id || q.status !== 'envoye') return res.redirect('/client');
  const name = (req.body.signed_name || '').trim();
  const sig = req.body.signature || '';
  if (!req.body.agree || name.length < 3 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig) || sig.length > 500000) {
    flash(req, 'error', 'Pour signer : tracez votre signature, saisissez votre nom et cochez « Bon pour accord ».');
    return res.redirect(`/devis/${q.id}#signer`);
  }
  const hash = crypto.createHash('sha256').update(JSON.stringify({ n: q.number, l: q.lines, ttc: q.total_ttc, name, at: Date.now() })).digest('hex');
  const wid = tx(() => {
    db.prepare("UPDATE quotes SET status='accepte', signed_name=?, signature=?, signed_at=datetime('now'), signed_ip=?, sign_hash=? WHERE id=?").run(name, sig, req.ip, hash, q.id);
    db.prepare("UPDATE quotes SET status='non_retenu' WHERE project_id=? AND id != ? AND status='envoye'").run(q.project_id, q.id);
    db.prepare("UPDATE projects SET status='closed' WHERE id=?").run(q.project_id);
    db.prepare("UPDATE unlocks SET status='gagne' WHERE id=?").run(q.unlock_id);
    db.prepare("UPDATE unlocks SET status='perdu' WHERE project_id=? AND id != ? AND status != 'gagne'").run(q.project_id, q.unlock_id);
    const w = db.prepare('INSERT INTO worksites (quote_id, start_date) VALUES (?, ?)').run(q.id, q.start_date).lastInsertRowid;
    const dep = +(q.total_ttc * q.deposit_pct / 100).toFixed(2);
    const ms = q.deposit_pct ? [['Acompte à la signature', dep], ['Solde à la réception des travaux', +(q.total_ttc - dep).toFixed(2)]] : [['Paiement à la réception des travaux', q.total_ttc]];
    ms.forEach(([label, amount], i) => db.prepare('INSERT INTO milestones (worksite_id, position, label, amount) VALUES (?,?,?,?)').run(w, i, label, amount));
    return w;
  });
  notify(q.artisan_id, { text: `🎉 Devis ${q.number} signé par ${q.c_first} ${q.c_last} !`, link: `/chantier/${wid}`, email: { subject: `Devis ${q.number} accepté`, body: `${q.c_first} ${q.c_last} a signé votre devis de ${q.total_ttc} € TTC.` }, sms: `Batimatch : votre devis ${q.number} a été signé !` });
  db.prepare("SELECT artisan_id, number FROM quotes WHERE project_id=? AND status='non_retenu'").all(q.project_id)
    .forEach(o => notify(o.artisan_id, { text: `Votre devis ${o.number} n'a pas été retenu.`, link: '/artisan/contacts' }));
  track(req, 'devis_signe', { id: q.id, ttc: q.total_ttc });
  flash(req, 'success', 'Devis signé ! Suivez votre chantier ici.');
  res.redirect(`/chantier/${wid}`);
});
router.post('/devis/:id/refuser', requireRole('client'), (req, res) => {
  const q = quoteFor(req.params.id, req.user);
  if (!q || q.client_id !== req.user.id || q.status !== 'envoye') return res.redirect('/client');
  db.prepare("UPDATE quotes SET status='refuse' WHERE id=?").run(q.id);
  notify(q.artisan_id, { text: `Votre devis ${q.number} a été refusé.`, link: `/devis/${q.id}` });
  flash(req, 'success', 'Devis refusé. L’artisan est prévenu.');
  res.redirect(`/client/projet/${q.project_id}`);
});
router.get('/client/projet/:id/comparer', requireRole('client'), (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND client_id = ?').get(req.params.id, req.user.id);
  if (!p) return res.redirect('/client');
  const quotes = db.prepare(`SELECT q.*, a.company, a.insurance_status, a.rge_status, a.id aid,
      (SELECT ROUND(AVG(rating),1) FROM reviews WHERE artisan_id=a.id AND hidden=0) rating, (SELECT COUNT(*) FROM reviews WHERE artisan_id=a.id AND hidden=0) nb
    FROM quotes q JOIN users a ON a.id=q.artisan_id WHERE q.project_id = ? ORDER BY q.total_ttc`).all(p.id);
  quotes.forEach(q => { q.lines = JSON.parse(q.lines); });
  res.render('quote_compare', { title: 'Comparer les devis', p, quotes });
});

// ---------- Suivi de chantier ----------
function worksiteFor(id, user) {
  const w = db.prepare(`SELECT w.*, q.number, q.total_ttc, q.artisan_id, q.client_id, q.id qid, q.unlock_id, p.id pid, p.title, p.city, a.company, c.first_name c_first, c.last_name c_last
    FROM worksites w JOIN quotes q ON q.id=w.quote_id JOIN projects p ON p.id=q.project_id JOIN users a ON a.id=q.artisan_id JOIN users c ON c.id=q.client_id WHERE w.id = ?`).get(id);
  if (!w || (w.artisan_id !== user.id && w.client_id !== user.id)) return null;
  return w;
}
router.get('/chantier/:id', auth, (req, res) => {
  const w = worksiteFor(req.params.id, req.user);
  if (!w) return res.redirect('/');
  const ms = db.prepare('SELECT * FROM milestones WHERE worksite_id = ? ORDER BY position').all(w.id);
  res.render('worksite', { title: 'Suivi de chantier', w, ms });
});
router.post('/chantier/:id/etape', auth, (req, res) => {
  const w = worksiteFor(req.params.id, req.user);
  if (!w) return res.redirect('/');
  const order = WORKSITE_STEPS.map(s => s.slug);
  const target = req.body.status;
  // L'artisan fait avancer jusqu'à « terminé » ; seule la réception est faite par le particulier.
  const allowed = req.user.id === w.artisan_id ? ['en_cours', 'termine'] : ['receptionne'];
  if (!allowed.includes(target) || order.indexOf(target) !== order.indexOf(w.status) + 1) return res.redirect(`/chantier/${w.id}`);
  db.prepare(`UPDATE worksites SET status = ?, reserves = COALESCE(?, reserves), received_at = CASE WHEN ? = 'receptionne' THEN datetime('now') ELSE received_at END WHERE id = ?`)
    .run(target, target === 'receptionne' ? (req.body.reserves || '').trim().slice(0, 2000) || null : null, target, w.id);
  const label = WORKSITE_STEPS.find(s => s.slug === target).label;
  notify(req.user.id === w.artisan_id ? w.client_id : w.artisan_id, { text: `🏗️ Chantier « ${w.title} » : ${label}`, link: `/chantier/${w.id}`, email: { subject: `Votre chantier : ${label}`, body: `Le chantier « ${w.title} » est passé à l'étape « ${label} ».` } });
  if (target === 'termine') notify(w.client_id, { text: 'Les travaux sont terminés : réceptionnez le chantier et laissez un avis.', link: `/chantier/${w.id}` });
  flash(req, 'success', `Étape mise à jour : ${label}.`);
  res.redirect(`/chantier/${w.id}`);
});
// Échéancier : le particulier déclare avoir payé, l'artisan confirme la réception (aucun argent ne transite par la plateforme).
router.post('/chantier/:id/echeance/:mid', auth, (req, res) => {
  const w = worksiteFor(req.params.id, req.user);
  const m = w && db.prepare('SELECT * FROM milestones WHERE id = ? AND worksite_id = ?').get(req.params.mid, w.id);
  if (!m) return res.redirect('/');
  if (req.user.id === w.client_id && m.status === 'a_payer') {
    db.prepare("UPDATE milestones SET status = 'declare_paye' WHERE id = ?").run(m.id);
    notify(w.artisan_id, { text: `💶 ${w.c_first} indique avoir réglé : ${m.label} (${m.amount} €). Confirmez la réception.`, link: `/chantier/${w.id}` });
  } else if (req.user.id === w.artisan_id && m.status !== 'confirme') {
    db.prepare("UPDATE milestones SET status = 'confirme' WHERE id = ?").run(m.id);
    notify(w.client_id, { text: `✓ ${w.company} confirme la réception du paiement : ${m.label}.`, link: `/chantier/${w.id}` });
  }
  res.redirect(`/chantier/${w.id}`);
});

// ---------- Avis : réponse et signalement par l'artisan ----------
router.post('/avis/:id/repondre', requireRole('artisan'), (req, res) => {
  db.prepare('UPDATE reviews SET reply = ? WHERE id = ? AND artisan_id = ?').run((req.body.reply || '').trim().slice(0, 800) || null, req.params.id, req.user.id);
  flash(req, 'success', 'Réponse publiée.');
  res.redirect(`/artisans/${req.user.id}`);
});
router.post('/avis/:id/signaler', requireRole('artisan'), (req, res) => {
  const r = db.prepare('UPDATE reviews SET reported = 1 WHERE id = ? AND artisan_id = ?').run(req.params.id, req.user.id);
  if (r.changes) db.prepare("SELECT id FROM users WHERE role='admin'").all().forEach(a => notify(a.id, { text: `Avis signalé par ${req.user.company}`, link: '/admin/moderation' }));
  flash(req, 'success', 'Avis signalé : il sera examiné par notre équipe.');
  res.redirect(`/artisans/${req.user.id}`);
});
module.exports = router;
