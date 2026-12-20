// Atelier pro : bibliothèque de prix, clients, devis envoyés et signés en ligne, factures électroniques, courriels.
const router = require('express').Router();
const crypto = require('crypto');
const { db, CATEGORIES } = require('../db');
const { flash, requireRole, track } = require('../lib/auth');
const { notify, sendEmail } = require('../lib/notify');
const pro = require('../lib/pro');
const ref = require('../lib/referentiel');
const ai = require('../lib/ai');
const { ciiXml, missingMentions } = require('../lib/facturx');

const own = (table, id, artisanId) => db.prepare(`SELECT * FROM ${table} WHERE id = ? AND artisan_id = ?`).get(id, artisanId);
router.use('/pro', requireRole('artisan'));

// ---------- Tableau de bord ----------
router.get('/pro', (req, res) => {
  const a = req.user.id;
  const n = (sql, ...x) => db.prepare(sql).get(...x).n;
  const s = {
    quotesOpen: n("SELECT COUNT(*) n FROM pro_quotes WHERE artisan_id = ? AND status = 'envoye'", a),
    quotesSigned: n("SELECT COUNT(*) n FROM pro_quotes WHERE artisan_id = ? AND status = 'signe'", a),
    unpaid: n("SELECT COALESCE(SUM(total_ttc),0) n FROM pro_invoices WHERE artisan_id = ? AND status = 'emise'", a),
    overdue: n("SELECT COUNT(*) n FROM pro_invoices WHERE artisan_id = ? AND status = 'emise' AND due_on < date('now')", a),
    unread: n("SELECT COUNT(*) n FROM inbox WHERE artisan_id = ? AND direction = 'recu' AND read = 0", a),
    catalog: n('SELECT COUNT(*) n FROM catalog_items WHERE artisan_id = ?', a),
  };
  const quotes = db.prepare('SELECT q.*, c.name FROM pro_quotes q JOIN pro_clients c ON c.id = q.client_id WHERE q.artisan_id = ? ORDER BY q.id DESC LIMIT 5').all(a);
  const invoices = db.prepare('SELECT i.*, c.name FROM pro_invoices i JOIN pro_clients c ON c.id = i.client_id WHERE i.artisan_id = ? ORDER BY i.id DESC LIMIT 5').all(a);
  res.render('pro/home', { title: 'Atelier pro', s, quotes, invoices });
});

// ---------- Bibliothèque de prix ----------
router.get('/pro/catalogue', (req, res) => {
  const items = db.prepare('SELECT * FROM catalog_items WHERE artisan_id = ? ORDER BY category, label').all(req.user.id);
  res.render('pro/catalog', { title: 'Ma bibliothèque de prix', items, VATS: pro.VATS });
});
router.post('/pro/catalogue', (req, res) => {
  const v = req.body;
  if (v.import) {
    const trades = (req.user.trades || '').split(',').filter(Boolean);
    let k = 0;
    trades.forEach(t => (ref.R[t]?.items || []).forEach(i => {
      if (db.prepare('SELECT 1 FROM catalog_items WHERE artisan_id = ? AND label = ?').get(req.user.id, i.label)) return;
      // Prix HT suggéré : milieu de fourchette TTC ramené au HT (TVA 10 % par défaut en rénovation)
      db.prepare('INSERT INTO catalog_items (artisan_id, label, unit, price, vat, category) VALUES (?,?,?,?,?,?)').run(req.user.id, i.label, i.unit, pro.r2((i.low + i.high) / 2 / 1.1), 10, t); k++;
    }));
    flash(req, 'success', `${k} prestation(s) importée(s) depuis le référentiel. Ajustez les prix à vos tarifs.`);
  } else {
    const price = +String(v.price || '').replace(',', '.');
    if (!(v.label || '').trim() || !(price >= 0)) { flash(req, 'error', 'Indiquez un libellé et un prix.'); return res.redirect('/pro/catalogue'); }
    db.prepare('INSERT INTO catalog_items (artisan_id, label, unit, price, vat, category) VALUES (?,?,?,?,?,?)')
      .run(req.user.id, v.label.trim().slice(0, 200), (v.unit || 'u').slice(0, 12), price, pro.VATS.includes(+v.vat) ? +v.vat : 10, CATEGORIES.some(c => c.slug === v.category) ? v.category : null);
    flash(req, 'success', 'Prestation ajoutée.');
  }
  res.redirect('/pro/catalogue');
});
router.post('/pro/catalogue/:id/supprimer', (req, res) => {
  db.prepare('DELETE FROM catalog_items WHERE id = ? AND artisan_id = ?').run(req.params.id, req.user.id);
  res.redirect('/pro/catalogue');
});

// ---------- Clients ----------
router.get('/pro/clients', (req, res) => {
  const clients = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM pro_quotes q WHERE q.client_id = c.id) quotes FROM pro_clients c WHERE artisan_id = ? ORDER BY name`).all(req.user.id);
  res.render('pro/clients', { title: 'Mes clients', clients });
});
router.post('/pro/clients', (req, res) => {
  const v = req.body;
  if (v.import) { // contacts débloqués sur la plateforme
    const rows = db.prepare(`SELECT DISTINCT c.first_name, c.last_name, c.email, c.phone, p.city, p.postal_code FROM unlocks u JOIN projects p ON p.id = u.project_id JOIN users c ON c.id = p.client_id WHERE u.artisan_id = ? AND u.report_status != 'rembourse'`).all(req.user.id);
    let k = 0;
    rows.forEach(r => { if (!db.prepare('SELECT 1 FROM pro_clients WHERE artisan_id = ? AND email = ?').get(req.user.id, r.email)) { db.prepare('INSERT INTO pro_clients (artisan_id, name, email, phone, address) VALUES (?,?,?,?,?)').run(req.user.id, `${r.first_name} ${r.last_name}`, r.email, r.phone, `${r.postal_code} ${r.city}`); k++; } });
    flash(req, 'success', `${k} contact(s) importé(s).`);
    return res.redirect('/pro/clients');
  }
  if (!(v.name || '').trim()) { flash(req, 'error', 'Indiquez le nom du client.'); return res.redirect('/pro/clients'); }
  const siren = (v.siren || '').replace(/\s/g, '');
  db.prepare('INSERT INTO pro_clients (artisan_id, name, email, phone, address, siren, is_company) VALUES (?,?,?,?,?,?,?)')
    .run(req.user.id, v.name.trim().slice(0, 120), (v.email || '').trim().toLowerCase().slice(0, 120) || null, (v.phone || '').trim().slice(0, 20) || null,
      (v.address || '').trim().slice(0, 200) || null, /^\d{9}$/.test(siren) ? siren : null, v.is_company ? 1 : 0);
  flash(req, 'success', 'Client ajouté.');
  res.redirect(req.body.back === 'devis' ? '/pro/devis/nouveau' : '/pro/clients');
});

// ---------- Devis ----------
router.get('/pro/devis', (req, res) => {
  const quotes = db.prepare('SELECT q.*, c.name FROM pro_quotes q JOIN pro_clients c ON c.id = q.client_id WHERE q.artisan_id = ? ORDER BY q.id DESC').all(req.user.id);
  res.render('pro/quotes', { title: 'Mes devis', quotes });
});
router.get('/pro/devis/nouveau', (req, res) => {
  const clients = db.prepare('SELECT * FROM pro_clients WHERE artisan_id = ? ORDER BY name').all(req.user.id);
  const catalog = db.prepare('SELECT * FROM catalog_items WHERE artisan_id = ? ORDER BY label').all(req.user.id);
  res.render('pro/quote_new', { title: 'Nouveau devis', clients, catalog, VATS: pro.VATS, error: null, v: {} });
});
router.post('/pro/devis/nouveau', (req, res) => {
  const v = req.body;
  const client = own('pro_clients', v.client_id, req.user.id);
  const lines = pro.parseLines(v);
  const error = !client ? 'Choisissez un client (ou créez-le).' : !(v.title || '').trim() ? 'Donnez un titre au devis.' : !lines.length ? 'Ajoutez au moins une ligne avec quantité et prix.' : null;
  if (error) {
    const clients = db.prepare('SELECT * FROM pro_clients WHERE artisan_id = ? ORDER BY name').all(req.user.id);
    const catalog = db.prepare('SELECT * FROM catalog_items WHERE artisan_id = ? ORDER BY label').all(req.user.id);
    return res.status(400).render('pro/quote_new', { title: 'Nouveau devis', clients, catalog, VATS: pro.VATS, error, v });
  }
  const t = pro.totals(lines);
  const id = db.prepare(`INSERT INTO pro_quotes (artisan_id, client_id, number, title, site_address, lines, total_ht, total_vat, total_ttc, deposit_pct, validity_days, notes, token)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.user.id, client.id, pro.nextNumber('pro_quotes', 'D', req.user.id), v.title.trim().slice(0, 150), (v.site_address || '').trim().slice(0, 200) || null,
      JSON.stringify(lines), t.ht, t.vat, t.ttc, Math.min(50, Math.max(0, parseInt(v.deposit_pct, 10) || 30)), Math.min(90, Math.max(7, parseInt(v.validity_days, 10) || 30)),
      (v.notes || '').trim().slice(0, 1500) || null, pro.token()).lastInsertRowid;
  if (v.send) {
    const q = own('pro_quotes', id, req.user.id);
    const ok = pro.sendQuote(q, req.user, client, res.locals.BASE_URL);
    flash(req, ok ? 'success' : 'error', ok ? `Devis envoyé à ${client.email}. Il sera relancé automatiquement dans 7 jours s'il n'est pas signé.` : "Devis enregistré, mais le client n'a pas d'adresse e-mail : copiez le lien de signature.");
  } else flash(req, 'success', 'Devis enregistré en brouillon.');
  track(req, 'pro_devis_cree', { id, envoye: !!v.send });
  res.redirect(`/pro/devis/${id}`);
});
router.get('/pro/devis/:id', (req, res) => {
  const q = own('pro_quotes', req.params.id, req.user.id);
  if (!q) return res.redirect('/pro/devis');
  const client = db.prepare('SELECT * FROM pro_clients WHERE id = ?').get(q.client_id);
  const invoices = db.prepare('SELECT * FROM pro_invoices WHERE quote_id = ? ORDER BY id').all(q.id);
  res.render('pro/quote_view', { title: `Devis ${q.number}`, q: { ...q, lines: JSON.parse(q.lines) }, client, invoices, artisan: req.user, publicView: false });
});
router.post('/pro/devis/:id/envoyer', (req, res) => {
  const q = own('pro_quotes', req.params.id, req.user.id);
  if (!q || q.status === 'signe') return res.redirect('/pro/devis');
  const client = db.prepare('SELECT * FROM pro_clients WHERE id = ?').get(q.client_id);
  const ok = pro.sendQuote(q, req.user, client, res.locals.BASE_URL);
  flash(req, ok ? 'success' : 'error', ok ? `Devis envoyé à ${client.email}.` : "Ce client n'a pas d'adresse e-mail.");
  res.redirect(`/pro/devis/${q.id}`);
});
router.post('/pro/devis/:id/facturer', (req, res) => {
  const q = own('pro_quotes', req.params.id, req.user.id);
  if (!q || q.status !== 'signe') { flash(req, 'error', 'Seul un devis signé peut être facturé.'); return res.redirect('/pro/devis'); }
  const kind = req.body.kind === 'acompte' ? 'acompte' : 'facture';
  if (kind === 'acompte' && db.prepare("SELECT 1 FROM pro_invoices WHERE quote_id = ? AND kind = 'acompte'").get(q.id)) { flash(req, 'error', "La facture d'acompte existe déjà."); return res.redirect(`/pro/devis/${q.id}`); }
  const id = pro.invoiceFromQuote(q, kind);
  track(req, 'pro_facture', { id, kind });
  res.redirect(`/pro/factures/${id}`);
});

// Lien public de consultation et de signature (sans compte)
function publicQuote(tokenValue) {
  const q = db.prepare('SELECT * FROM pro_quotes WHERE token = ?').get(String(tokenValue || ''));
  if (!q) return null;
  return { q: { ...q, lines: JSON.parse(q.lines) }, client: db.prepare('SELECT * FROM pro_clients WHERE id = ?').get(q.client_id), artisan: db.prepare('SELECT * FROM users WHERE id = ?').get(q.artisan_id) };
}
router.get('/d/:token', (req, res) => {
  const d = publicQuote(req.params.token);
  if (!d) return res.status(404).render('error', { title: 'Devis introuvable', message: 'Ce lien de devis est invalide.' });
  if (!d.q.viewed_at && !(req.user && req.user.id === d.q.artisan_id)) {
    db.prepare("UPDATE pro_quotes SET viewed_at = datetime('now') WHERE id = ?").run(d.q.id);
    notify(d.q.artisan_id, { text: `👀 ${d.client.name} a ouvert le devis ${d.q.number}.`, link: `/pro/devis/${d.q.id}` });
  }
  const expired = d.q.status === 'envoye' && db.prepare(`SELECT datetime(?, '+' || ? || ' days') < datetime('now') e`).get(d.q.created_at, d.q.validity_days).e;
  res.set('X-Robots-Tag', 'noindex').render('pro/quote_view', { title: `Devis ${d.q.number}`, ...d, invoices: [], publicView: true, expired });
});
router.post('/d/:token/signer', (req, res) => {
  const d = publicQuote(req.params.token);
  if (!d || !['envoye', 'brouillon'].includes(d.q.status)) return res.redirect(`/d/${req.params.token}`);
  const name = (req.body.signed_name || '').trim(), sig = req.body.signature || '';
  if (!req.body.agree || name.length < 3 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig) || sig.length > 500000) {
    flash(req, 'error', 'Pour signer : tracez votre signature, saisissez votre nom et cochez « Bon pour accord ».');
    return res.redirect(`/d/${req.params.token}#signer`);
  }
  const hash = crypto.createHash('sha256').update(JSON.stringify({ n: d.q.number, l: d.q.lines, ttc: d.q.total_ttc, name, at: Date.now() })).digest('hex');
  db.prepare("UPDATE pro_quotes SET status = 'signe', signed_name = ?, signature = ?, signed_at = datetime('now'), signed_ip = ?, sign_hash = ? WHERE id = ?").run(name, sig, req.ip, hash, d.q.id);
  notify(d.q.artisan_id, { text: `🎉 Devis ${d.q.number} signé par ${name} !`, link: `/pro/devis/${d.q.id}`, email: { subject: `Devis ${d.q.number} signé`, body: `${name} a signé votre devis « ${d.q.title} » (${d.q.total_ttc} € TTC). Vous pouvez émettre la facture d'acompte depuis l'Atelier pro.` } });
  if (d.client.email) sendEmail(d.client.email, `Confirmation de signature – devis ${d.q.number}`, `Bonjour ${d.client.name},\n\nVotre signature du devis « ${d.q.title} » est enregistrée (empreinte ${hash.slice(0, 16)}…).\nVous pouvez le consulter à tout moment : ${res.locals.BASE_URL}/d/${d.q.token}\n\n${d.artisan.company}`);
  flash(req, 'success', 'Devis signé. Merci ! Une confirmation vous a été envoyée.');
  res.redirect(`/d/${req.params.token}`);
});

// ---------- Factures ----------
router.get('/pro/factures', (req, res) => {
  const invoices = db.prepare('SELECT i.*, c.name FROM pro_invoices i JOIN pro_clients c ON c.id = i.client_id WHERE i.artisan_id = ? ORDER BY i.id DESC').all(req.user.id);
  res.render('pro/invoices', { title: 'Mes factures', invoices });
});
function invoiceData(id, artisan) {
  const inv = own('pro_invoices', id, artisan.id);
  if (!inv) return null;
  inv.lines = JSON.parse(inv.lines);
  const buyer = db.prepare('SELECT * FROM pro_clients WHERE id = ?').get(inv.client_id);
  const quote = inv.quote_id ? db.prepare('SELECT number FROM pro_quotes WHERE id = ?').get(inv.quote_id) : null;
  return { inv, buyer, quote, missing: missingMentions(inv, artisan, buyer) };
}
router.get('/pro/factures/:id', (req, res) => {
  const d = invoiceData(req.params.id, req.user);
  if (!d) return res.redirect('/pro/factures');
  res.render('pro/invoice_view', { title: `Facture ${d.inv.number}`, ...d, seller: req.user });
});
router.get('/pro/factures/:id/factur-x.xml', (req, res) => {
  const d = invoiceData(req.params.id, req.user);
  if (!d) return res.redirect('/pro/factures');
  res.type('application/xml').set('Content-Disposition', `attachment; filename="${d.inv.number}.xml"`).send(ciiXml(d.inv, req.user, d.buyer));
});
router.post('/pro/factures/:id', (req, res) => {
  const d = invoiceData(req.params.id, req.user);
  if (!d) return res.redirect('/pro/factures');
  if (req.body.action === 'payee') db.prepare("UPDATE pro_invoices SET status = 'payee', paid_at = datetime('now') WHERE id = ?").run(d.inv.id);
  if (req.body.action === 'transmettre') {
    // Démo : la transmission réelle passe par la plateforme agréée de l'artisan (connecteur à brancher).
    db.prepare("UPDATE pro_invoices SET transmission = ? WHERE id = ?").run('a_transmettre', d.inv.id); // connecteur de plateforme agréée à brancher
    flash(req, 'info', "Démo : la facture est marquée « à transmettre ». Une fois votre plateforme agréée branchée, elle partira automatiquement.");
  }
  if (req.body.action === 'envoyer' && d.buyer.email) {
    sendEmail(d.buyer.email, `Facture ${d.inv.number} – ${req.user.company}`, `Bonjour ${d.buyer.name},\n\nVeuillez trouver votre facture ${d.inv.number} d'un montant de ${d.inv.total_ttc.toLocaleString('fr-FR')} € TTC, payable avant le ${d.inv.due_on}.\n${req.user.iban ? `IBAN : ${req.user.iban}\n` : ''}\nCordialement,\n${req.user.company}`);
    flash(req, 'success', `Facture envoyée à ${d.buyer.email}.`);
  }
  res.redirect(`/pro/factures/${d.inv.id}`);
});

// ---------- Courriels, modèles et réponses automatiques ----------
router.get('/pro/courriels', (req, res) => {
  pro.ensureTemplates(req.user.id);
  const mails = db.prepare('SELECT * FROM inbox WHERE artisan_id = ? ORDER BY id DESC LIMIT 100').all(req.user.id);
  const templates = db.prepare('SELECT * FROM reply_templates WHERE artisan_id = ? ORDER BY id').all(req.user.id);
  if (!req.user.inbox_alias) db.prepare('UPDATE users SET inbox_alias = ? WHERE id = ?').run(`${(req.user.company || 'pro').normalize('NFD').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 16)}-${req.user.id}`, req.user.id);
  const alias = db.prepare('SELECT inbox_alias FROM users WHERE id = ?').get(req.user.id).inbox_alias;
  res.render('pro/inbox', { title: 'Courriels', mails, templates, alias });
});
router.get('/pro/courriels/:id', async (req, res) => {
  const m = own('inbox', req.params.id, req.user.id);
  if (!m) return res.redirect('/pro/courriels');
  db.prepare('UPDATE inbox SET read = 1 WHERE id = ?').run(m.id);
  const templates = db.prepare('SELECT * FROM reply_templates WHERE artisan_id = ? ORDER BY id').all(req.user.id);
  const history = m.from_addr ? db.prepare('SELECT * FROM inbox WHERE artisan_id = ? AND (from_addr = ? OR to_addr = ?) AND id != ? ORDER BY id DESC LIMIT 6').all(req.user.id, m.from_addr, m.from_addr, m.id) : [];
  res.render('pro/mail', { title: m.subject || 'Courriel', m, templates, history });
});
router.post('/pro/courriels/:id/suggestion', async (req, res) => {
  const m = own('inbox', req.params.id, req.user.id);
  if (!m) return res.status(404).json({ error: 'introuvable' });
  const history = db.prepare('SELECT direction, body FROM inbox WHERE artisan_id = ? AND (from_addr = ? OR to_addr = ?) AND id != ? ORDER BY id DESC LIMIT 6').all(req.user.id, m.from_addr, m.from_addr, m.id).reverse();
  res.json(await ai.suggestReply({ text: `${m.subject || ''}\n${m.body}`, history: history.map(h => `${h.direction === 'recu' ? 'Client' : 'Artisan'} : ${h.body.slice(0, 500)}`), artisan: req.user }, req.user.id));
});
router.post('/pro/courriels/:id/repondre', (req, res) => {
  const m = own('inbox', req.params.id, req.user.id);
  if (!m || !m.from_addr || !(req.body.body || '').trim()) { flash(req, 'error', 'Réponse vide.'); return res.redirect(`/pro/courriels/${req.params.id}`); }
  const subject = `Re: ${m.subject || ''}`.slice(0, 200);
  sendEmail(m.from_addr, subject, req.body.body.trim().slice(0, 10000));
  db.prepare("INSERT INTO inbox (artisan_id, direction, to_addr, subject, body, category, read, pro_client_id) VALUES (?, 'envoye', ?, ?, ?, ?, 1, ?)").run(req.user.id, m.from_addr, subject, req.body.body.trim(), m.category, m.pro_client_id);
  flash(req, 'success', 'Réponse envoyée.');
  res.redirect('/pro/courriels');
});
router.post('/pro/courriels/reglages', (req, res) => {
  db.prepare('UPDATE users SET autoreply_on = ?, autoreply_text = ? WHERE id = ?').run(req.body.autoreply_on ? 1 : 0, (req.body.autoreply_text || '').trim().slice(0, 2000) || null, req.user.id);
  flash(req, 'success', 'Réponse automatique enregistrée.');
  res.redirect('/pro/courriels');
});
router.post('/pro/courriels/modeles', (req, res) => {
  if (req.body.delete) db.prepare('DELETE FROM reply_templates WHERE id = ? AND artisan_id = ?').run(req.body.delete, req.user.id);
  else if ((req.body.name || '').trim() && (req.body.body || '').trim()) db.prepare('INSERT INTO reply_templates (artisan_id, name, body) VALUES (?,?,?)').run(req.user.id, req.body.name.trim().slice(0, 80), req.body.body.trim().slice(0, 3000));
  res.redirect('/pro/courriels#modeles');
});
// Démo : simuler la réception d'un courriel (en production : webhook du fournisseur de messagerie, ci-dessous)
router.post('/pro/courriels/simuler', async (req, res) => {
  const r = await pro.receiveEmail(req.user, { from: (req.body.from || '').trim().slice(0, 120), subject: req.body.subject, body: req.body.body || '' });
  flash(req, 'success', `Courriel reçu, classé « ${r.category} »${r.auto ? ', réponse automatique envoyée' : ''}.`);
  res.redirect('/pro/courriels');
});

// Réception des courriels transférés par le fournisseur (ex. Brevo Inbound Parsing, Mailgun Routes) :
// POST /api/inbound/<alias> avec l'en-tête x-inbound-secret = INBOUND_SECRET et un JSON { from, subject, text }.
router.post('/api/inbound/:alias', async (req, res) => {
  if (!process.env.INBOUND_SECRET || req.get('x-inbound-secret') !== process.env.INBOUND_SECRET) return res.status(401).json({ error: 'non autorisé' });
  const artisan = db.prepare("SELECT * FROM users WHERE role='artisan' AND inbox_alias = ?").get(req.params.alias);
  if (!artisan) return res.status(404).json({ error: 'alias inconnu' });
  const b = req.body || {};
  res.json(await pro.receiveEmail(artisan, { from: String(b.from || '').slice(0, 120), subject: String(b.subject || ''), body: String(b.text || b.body || '') }));
});

// Suggestion de réponse dans la messagerie de la plateforme
router.post('/messages/:id/suggestion', requireRole('artisan'), async (req, res) => {
  const t = db.prepare(`SELECT u.*, p.title, p.city FROM unlocks u JOIN projects p ON p.id = u.project_id WHERE u.id = ? AND u.artisan_id = ?`).get(req.params.id, req.user.id);
  if (!t) return res.status(404).json({ error: 'introuvable' });
  const msgs = db.prepare('SELECT sender_id, body FROM messages WHERE unlock_id = ? ORDER BY id DESC LIMIT 8').all(t.id).reverse();
  const last = [...msgs].reverse().find(m => m.sender_id !== req.user.id);
  res.json(await ai.suggestReply({ text: last ? last.body : 'Premier contact après déblocage des coordonnées : présente-toi et propose une visite.', history: msgs.map(m => `${m.sender_id === req.user.id ? 'Artisan' : 'Client'} : ${m.body.slice(0, 400)}`), artisan: req.user, project: t }, req.user.id));
});
module.exports = router;
