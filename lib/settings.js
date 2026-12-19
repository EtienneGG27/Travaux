// Réglages modifiables depuis l'administration (clé / valeur), avec valeurs par défaut.
const { db } = require('../db');
const DEFAULTS = {
  // Tarification des contacts : 'budget' (grille actuelle selon le budget déclaré) ou 'ampleur'
  // (pourcentage du montant estimé des travaux, converti en jetons).
  pricing_model: 'budget',
  pricing_pct: '0.8',          // % du milieu de la fourchette estimée
  credit_value_eur: '2.6',     // valeur d'un jeton (≈ prix moyen d'un crédit dans les packs, HT)
  pricing_min: '2',            // plancher en jetons
  pricing_max: '40',           // plafond en jetons
  ai_enabled: '1',
};
function get(key) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? r.value : DEFAULTS[key];
}
const num = key => Number(get(key));
function set(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}
function all() { return Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, get(k)])); }
module.exports = { get, num, set, all, DEFAULTS };
