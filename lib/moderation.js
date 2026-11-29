// Contrôles automatiques à la publication d'un projet. Renvoie la liste des motifs de mise en attente.
const { db } = require('../db');
const BANNED = ['arnaque', 'casino', 'crypto', 'bitcoin', 'viagra', 'escort', 'black', 'au noir', 'sans facture'];
function checkProject(p, clientId) {
  const reasons = [];
  const text = `${p.title} ${p.description}`.toLowerCase();
  if (/(\+33|0)[1-9]([\s.-]?\d{2}){4}/.test(text) || /\S+@\S+\.\S+/.test(text)) reasons.push('Coordonnées dans la description');
  const bad = BANNED.filter(w => new RegExp(`\\b${w}\\b`).test(text));
  if (bad.length) reasons.push(`Mots interdits : ${bad.join(', ')}`);
  const dup = db.prepare("SELECT id FROM projects WHERE client_id = ? AND category = ? AND created_at > datetime('now','-7 days')").get(clientId, p.category);
  if (dup) reasons.push(`Doublon probable du projet n°${dup.id}`);
  if (/(.)\1{6,}/.test(text)) reasons.push('Texte suspect (caractères répétés)');
  return reasons;
}
// Plusieurs comptes avec le même téléphone : signal de fraude
function phoneShared(phone, userId) {
  return db.prepare('SELECT COUNT(*) n FROM users WHERE phone = ? AND id != ?').get(phone, userId).n > 0;
}
module.exports = { checkProject, phoneShared };
