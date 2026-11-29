const { db } = require('../db');
const C = require('./constants');
const { matches } = require('./geo');

const BASE = { lt1000: 3, '1000-5000': 5, '5000-15000': 7, gt15000: 9, nsp: 4 };
function basePrice(p) { return (BASE[p.budget] || 4) + (p.delai === 'urgent' ? 1 : 0); }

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
  if (d.label) notes.push(d.label);
  if (artisan && artisan.plan === C.PLAN.slug) { price *= 1 - C.PLAN.discount; notes.push(`Abonné Pro : -${C.PLAN.discount * 100} %`); }
  price = Math.max(2, Math.round(price));
  const exclusivePrice = price * C.EXCLUSIVE_FACTOR;
  return { base, price: exclusive ? exclusivePrice : price, normal: price, exclusivePrice, notes };
}
module.exports = { leadPrice, basePrice, demandFactor };
