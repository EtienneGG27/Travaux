const { db } = require('../db');
const C = require('./constants');
const { matches } = require('./geo');

const settings = require('./settings');
const { BUDGET_MID } = require('./referentiel');

// Modèle « budget » (grille fixe selon le budget déclaré par le particulier)
const BASE = { lt1000: 3, '1000-5000': 5, '5000-15000': 7, gt15000: 9, nsp: 4 };
function budgetPrice(p) { return (BASE[p.budget] || 4) + (p.delai === 'urgent' ? 1 : 0); }

// Montant de référence des travaux : estimation (IA ou règles) si disponible, sinon milieu du budget déclaré
function projectAmount(p) {
  if (p.estimate_low && p.estimate_high) return { amount: (p.estimate_low + p.estimate_high) / 2, from: 'estimation' };
  const b = BUDGET_MID[p.budget];
  return b ? { amount: (b[0] + b[1]) / 2, from: 'budget' } : { amount: 3000, from: 'defaut' };
}
// Modèle « ampleur » : X % du montant estimé, converti en jetons (plancher et plafond)
function scalePrice(p, cfg = settings.all()) {
  const { amount, from } = projectAmount(p);
  const eur = amount * Number(cfg.pricing_pct) / 100;
  const credits = Math.round(eur / Number(cfg.credit_value_eur)) + (p.delai === 'urgent' ? 1 : 0);
  return { credits: Math.min(Number(cfg.pricing_max), Math.max(Number(cfg.pricing_min), credits)), amount, from, eur };
}
function basePrice(p) { return settings.get('pricing_model') === 'ampleur' ? scalePrice(p).credits : budgetPrice(p); }

// Prix dynamique : selon le nombre d'artisans du métier présents sur la zone (concurrence).
function demandFactor(p) {
  const artisans = db.prepare("SELECT trades, departments, lat, lng, radius_km FROM users WHERE role='artisan' AND suspended=0").all();
  const n = artisans.filter(a => matches(a, p)).length;
  if (n <= 1) return { factor: 0.8, label: 'Peu de concurrence sur cette zone : -20 %', n };
  if (n >= 5) return { factor: 1.2, label: 'Forte demande sur cette zone : +20 %', n };
  return { factor: 1, label: null, n };
}

// Renvoie le détail du prix d'un contact pour un artisan donné.
function leadPrice(p, artisan, { exclusive = false } = {}) {
  const base = basePrice(p);
  const d = demandFactor(p);
  let price = base * d.factor;
  const notes = [];
  if (settings.get('pricing_model') === 'ampleur') {
    const sp = scalePrice(p);
    notes.push(`Prix selon l'ampleur : ${settings.get('pricing_pct').replace('.', ',')} % de ${Math.round(sp.amount).toLocaleString('fr-FR')} € (${sp.from === 'estimation' ? 'estimation des travaux' : 'budget indiqué'})`);
  }
  if (d.label) notes.push(d.label);
  if (artisan && artisan.plan === C.PLAN.slug) { price *= 1 - C.PLAN.discount; notes.push(`Abonné Pro : -${C.PLAN.discount * 100} %`); }
  price = Math.max(2, Math.round(price));
  const exclusivePrice = price * C.EXCLUSIVE_FACTOR;
  return { base, price: exclusive ? exclusivePrice : price, normal: price, exclusivePrice, notes };
}
// Comparaison des deux modèles sur les projets ouverts (pour le simulateur de l'administration)
function simulate(overrides = {}) {
  const cfg = { ...settings.all(), ...overrides };
  const rows = db.prepare("SELECT * FROM projects WHERE published=1 ORDER BY created_at DESC LIMIT 40").all();
  return rows.map(p => ({ id: p.id, title: p.title, category: p.category, budget: p.budget, estimate: p.estimate_low ? [p.estimate_low, p.estimate_high] : null,
    budgetModel: budgetPrice(p), scale: scalePrice(p, cfg) }));
}
module.exports = { leadPrice, basePrice, demandFactor, budgetPrice, scalePrice, projectAmount, simulate };
