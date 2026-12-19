// Outils des professionnels : devis hors plateforme, factures, courriels et réponses automatiques.
const crypto = require('crypto');
const { db } = require('../db');
const { notify, sendEmail } = require('./notify');
const ai = require('./ai');

const VATS = [0, 5.5, 10, 20];
const r2 = n => Math.round(n * 100) / 100;

// Lignes saisies dans un formulaire (tableaux label[], qty[], unit[], price[], vat[])
function parseLines(b) {
  const L = k => [].concat(b[k] ?? []);
  const labels = L('label'), qtys = L('qty'), units = L('unit'), prices = L('price'), vats = L('vat');
  return labels.map((l, i) => ({ label: String(l).trim().slice(0, 200), qty: +String(qtys[i] ?? '').replace(',', '.'), unit: String(units[i] || 'u').slice(0, 12),
    price: +String(prices[i] ?? '').replace(',', '.'), vat: VATS.includes(+vats[i]) ? +vats[i] : 10 }))
    .filter(l => l.label && l.qty > 0 && l.price >= 0);
}
function totals(lines) {
  const ht = r2(lines.reduce((s, l) => s + l.qty * l.price, 0));
  const vat = r2(lines.reduce((s, l) => s + l.qty * l.price * l.vat / 100, 0));
  return { ht, vat, ttc: r2(ht + vat) };
}
function nextNumber(table, prefix, artisanId) {
  const year = new Date().getFullYear();
  const n = db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE artisan_id = ? AND number LIKE ?`).get(artisanId, `${prefix}${artisanId}-${year}-%`).n + 1;
  return `${prefix}${artisanId}-${year}-${String(n).padStart(4, '0')}`;
}
const token = () => crypto.randomBytes(18).toString('base64url');

function sendQuote(q, artisan, client, base) {
  if (!client.email) return false;
  const link = `${base}/d/${q.token}`;
  sendEmail(client.email, `Devis ${q.number} – ${artisan.company}`,
    `Bonjour ${client.name},\n\nVeuillez trouver votre devis « ${q.title} » d'un montant de ${q.total_ttc.toLocaleString('fr-FR')} € TTC.\nVous pouvez le consulter et le signer en ligne :\n${link}\n\nIl est valable ${q.validity_days} jours.\n\nCordialement,\n${artisan.first_name} ${artisan.last_name}\n${artisan.company}`);
  db.prepare("UPDATE pro_quotes SET status = CASE WHEN status = 'brouillon' THEN 'envoye' ELSE status END, sent_at = datetime('now') WHERE id = ?").run(q.id);
  return true;
}

// Relance automatique des devis envoyés, non signés après 7 jours (une seule relance)
function remindQuotes() {
  const base = process.env.BASE_URL || 'http://localhost:3000';
  const rows = db.prepare(`SELECT q.*, c.name, c.email, a.company, a.first_name a_first, a.last_name a_last FROM pro_quotes q JOIN pro_clients c ON c.id = q.client_id JOIN users a ON a.id = q.artisan_id
    WHERE q.status = 'envoye' AND q.reminded_at IS NULL AND q.sent_at < datetime('now', '-7 days') AND datetime(q.created_at, '+' || q.validity_days || ' days') > datetime('now')`).all();
  rows.forEach(q => {
    if (q.email) sendEmail(q.email, `Rappel : devis ${q.number} – ${q.company}`, `Bonjour ${q.name},\n\nAvez-vous pu consulter le devis « ${q.title} » ? Je reste disponible pour en parler ou l'ajuster.\nLe devis en ligne : ${base}/d/${q.token}\n\nCordialement,\n${q.a_first} ${q.a_last}\n${q.company}`);
    db.prepare("UPDATE pro_quotes SET reminded_at = datetime('now') WHERE id = ?").run(q.id);
    notify(q.artisan_id, { text: `Relance automatique envoyée pour le devis ${q.number} (${q.name}).`, link: `/pro/devis/${q.id}` });
  });
  return rows.length;
}

// Facture (acompte, solde ou totale) à partir d'un devis signé
function invoiceFromQuote(q, kind) {
  const lines = JSON.parse(q.lines);
  let invLines;
  const already = db.prepare("SELECT COALESCE(SUM(total_ht),0) ht FROM pro_invoices WHERE quote_id = ? AND kind = 'acompte'").get(q.id).ht;
  if (kind === 'acompte') {
    const pct = q.deposit_pct / 100;
    const byVat = {}; lines.forEach(l => { byVat[l.vat] = (byVat[l.vat] || 0) + l.qty * l.price; });
    invLines = Object.entries(byVat).map(([vat, ht]) => ({ label: `Acompte de ${q.deposit_pct} % sur devis ${q.number}`, qty: 1, unit: 'forfait', price: r2(ht * pct), vat: +vat }));
  } else {
    invLines = lines.slice();
    if (already > 0) {
      const ratio = already / q.total_ht;
      const byVat = {}; lines.forEach(l => { byVat[l.vat] = (byVat[l.vat] || 0) + l.qty * l.price; });
      Object.entries(byVat).forEach(([vat, ht]) => invLines.push({ label: `Déduction de l'acompte facturé`, qty: 1, unit: 'forfait', price: -r2(ht * ratio), vat: +vat }));
    }
  }
  const t = totals(invLines);
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  return db.prepare(`INSERT INTO pro_invoices (artisan_id, client_id, quote_id, number, kind, lines, total_ht, total_vat, total_ttc, issued_on, due_on)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(q.artisan_id, q.client_id, q.id, nextNumber('pro_invoices', 'F', q.artisan_id), kind === 'acompte' ? 'acompte' : 'facture',
      JSON.stringify(invLines), t.ht, t.vat, t.ttc, today, due).lastInsertRowid;
}

// Courriel entrant : classement, rattachement au client, réponse automatique éventuelle
async function receiveEmail(artisan, { from, subject, body }) {
  const client = from ? db.prepare('SELECT * FROM pro_clients WHERE artisan_id = ? AND lower(email) = lower(?)').get(artisan.id, from) : null;
  const category = ai.classifyRules(`${subject || ''} ${body}`);
  const id = db.prepare('INSERT INTO inbox (artisan_id, direction, from_addr, subject, body, category, pro_client_id) VALUES (?,?,?,?,?,?,?)')
    .run(artisan.id, 'recu', from || null, (subject || '').slice(0, 200), String(body).slice(0, 10000), category, client?.id || null).lastInsertRowid;
  let auto = false;
  if (artisan.autoreply_on && artisan.autoreply_text && from) {
    const recent = db.prepare("SELECT 1 FROM inbox WHERE artisan_id = ? AND direction = 'envoye' AND to_addr = ? AND category = 'auto' AND created_at > datetime('now','-12 hours')").get(artisan.id, from);
    if (!recent) {
      const text = artisan.autoreply_text.replace(/\{prenom\}/g, client?.name?.split(' ')[0] || '').replace(/\{entreprise\}/g, artisan.company);
      sendEmail(from, `Re: ${subject || 'Votre message'}`, text);
      db.prepare("INSERT INTO inbox (artisan_id, direction, to_addr, subject, body, category, read) VALUES (?, 'envoye', ?, ?, ?, 'auto', 1)").run(artisan.id, from, `Re: ${subject || ''}`, text);
      db.prepare('UPDATE inbox SET auto_replied = 1 WHERE id = ?').run(id);
      auto = true;
    }
  }
  notify(artisan.id, { text: `${category === 'urgence' ? '⚡ ' : ''}Nouveau courriel${from ? ` de ${from}` : ''} : ${subject || '(sans objet)'}`, link: `/pro/courriels/${id}` });
  return { id, category, auto };
}

const DEFAULT_TEMPLATES = [
  ['Accusé de réception', "Bonjour,\n\nMerci pour votre demande. Je l'étudie et je reviens vers vous sous 48 h avec une proposition de visite.\n\nCordialement,"],
  ['Proposition de visite', "Bonjour,\n\nJe vous propose de passer voir le chantier le [jour] à [heure]. La visite et le devis sont gratuits.\n\nCordialement,"],
  ['Envoi du devis', "Bonjour,\n\nComme convenu, vous trouverez mon devis en lien. Je reste disponible pour toute question ou ajustement.\n\nCordialement,"],
  ['Relance devis', "Bonjour,\n\nAvez-vous pu consulter mon devis ? Je peux l'ajuster si besoin. Mon planning se remplit pour [mois], n'hésitez pas à me dire rapidement.\n\nCordialement,"],
  ['Fin de chantier et avis', "Bonjour,\n\nMerci pour votre confiance. Si vous êtes satisfait, un avis sur ma page Batimatch m'aiderait beaucoup.\n\nCordialement,"],
];
function ensureTemplates(artisanId) {
  if (db.prepare('SELECT COUNT(*) n FROM reply_templates WHERE artisan_id = ?').get(artisanId).n) return;
  DEFAULT_TEMPLATES.forEach(([name, body]) => db.prepare('INSERT INTO reply_templates (artisan_id, name, body) VALUES (?,?,?)').run(artisanId, name, body));
}

module.exports = { VATS, parseLines, totals, nextNumber, token, sendQuote, remindQuotes, invoiceFromQuote, receiveEmail, ensureTemplates, r2 };
