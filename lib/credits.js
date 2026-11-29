// Toutes les opérations sur les crédits passent par ici (transactions SQL atomiques).
const { db } = require('../db');
const C = require('./constants');
const { notify } = require('./notify');

function tx(fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
function addTransaction(artisanId, type, credits, label, { amount = 0, ref = null, invoiceId = null } = {}) {
  db.prepare('UPDATE users SET credits = MAX(0, credits + ?) WHERE id = ?').run(credits, artisanId);
  db.prepare('INSERT INTO transactions (artisan_id, type, credits, amount_eur, label, payment_ref, invoice_id) VALUES (?,?,?,?,?,?,?)')
    .run(artisanId, type, credits, amount, label, ref, invoiceId);
}
function createInvoice(artisanId, label, amountHt, ref) {
  const year = new Date().getFullYear();
  const n = db.prepare("SELECT COUNT(*) n FROM invoices WHERE number LIKE ?").get(`FAC-${year}-%`).n + 1;
  const vat = +(amountHt * C.VAT).toFixed(2);
  const number = `FAC-${year}-${String(n).padStart(5, '0')}`;
  const id = db.prepare('INSERT INTO invoices (number, artisan_id, label, amount_ht, vat, amount_ttc, payment_ref) VALUES (?,?,?,?,?,?,?)')
    .run(number, artisanId, label, amountHt, vat, +(amountHt + vat).toFixed(2), ref).lastInsertRowid;
  return id;
}
// Paiement confirmé (simulé ou Stripe) : crédits + facture + parrainage. Idempotent sur la référence.
function fulfillPurchase(artisanId, { kind, slug, ref }) {
  return tx(() => {
    if (db.prepare('SELECT 1 FROM transactions WHERE payment_ref = ?').get(ref)) return { already: true };
    let credits, priceHt, label;
    if (kind === 'pack') {
      const pack = C.PACKS.find(p => p.slug === slug); if (!pack) throw new Error('pack inconnu');
      credits = pack.credits; priceHt = pack.price; label = `Pack ${pack.label} – ${pack.credits} crédits`;
    } else {
      credits = C.PLAN.credits; priceHt = C.PLAN.price; label = `${C.PLAN.label} – 1 mois (${C.PLAN.credits} crédits inclus)`;
      db.prepare("UPDATE users SET plan = ?, plan_renews_at = datetime('now', '+30 days') WHERE id = ?").run(C.PLAN.slug, artisanId);
    }
    const invoiceId = createInvoice(artisanId, label, priceHt, ref);
    addTransaction(artisanId, 'achat', credits, label, { amount: priceHt, ref, invoiceId });
    // Parrainage : le parrain est récompensé au premier achat du filleul
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(artisanId);
    if (u.referred_by && !u.referral_rewarded) {
      db.prepare('UPDATE users SET referral_rewarded = 1 WHERE id = ?').run(artisanId);
      addTransaction(u.referred_by, 'bonus', C.REFERRAL.referrer, `Parrainage : ${u.company}`);
      notify(u.referred_by, { text: `🎁 ${u.company} a fait son premier achat : +${C.REFERRAL.referrer} crédits de parrainage.`, link: '/artisan/credits' });
    }
    return { credits, invoiceId };
  });
}
// Dépense de crédits avec bonus de fidélité
function spend(artisanId, credits, label) {
  addTransaction(artisanId, 'depense', -credits, label);
  const u = db.prepare('SELECT loyalty_spent FROM users WHERE id = ?').get(artisanId);
  const before = Math.floor(u.loyalty_spent / C.LOYALTY.every);
  const after = Math.floor((u.loyalty_spent + credits) / C.LOYALTY.every);
  db.prepare('UPDATE users SET loyalty_spent = loyalty_spent + ? WHERE id = ?').run(credits, artisanId);
  if (after > before) {
    addTransaction(artisanId, 'bonus', C.LOYALTY.bonus * (after - before), 'Bonus fidélité');
    notify(artisanId, { text: `⭐ Bonus fidélité : +${C.LOYALTY.bonus} crédits offerts.`, link: '/artisan/credits' });
  }
}
// Renouvellement de l'abonnement (appelé à chaque visite ; en production, géré par Stripe Billing)
function renewPlanIfDue(user) {
  if (user.role !== 'artisan' || user.plan !== C.PLAN.slug || !user.plan_renews_at) return;
  const due = db.prepare("SELECT ? <= datetime('now') d").get(user.plan_renews_at).d;
  if (!due) return;
  const ref = `ABO-${user.id}-${user.plan_renews_at}`;
  fulfillPurchase(user.id, { kind: 'plan', slug: C.PLAN.slug, ref });
  notify(user.id, { text: `Abonnement renouvelé : +${C.PLAN.credits} crédits.`, link: '/artisan/credits' });
}
module.exports = { tx, addTransaction, fulfillPurchase, spend, renewPlanIfDue, createInvoice };
