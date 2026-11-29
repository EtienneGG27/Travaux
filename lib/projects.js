const { db } = require('../db');
const { matches } = require('./geo');
const { notify } = require('./notify');
const C = require('./constants');

function matchingArtisans(p) {
  return db.prepare("SELECT * FROM users WHERE role='artisan' AND suspended=0").all().filter(a => matches(a, p));
}
// Alerte les artisans concernés (rayon en km ou départements)
function alertArtisans(p) {
  const cat = C.CATEGORIES.find(c => c.slug === p.category);
  const list = matchingArtisans(p);
  list.forEach(a => notify(a.id, {
    text: `${p.delai === 'urgent' ? '⚡ ' : ''}Nouveau projet ${cat.label.toLowerCase()} à ${p.city} : ${p.title}`,
    link: `/artisan/projet/${p.id}`,
    email: { subject: `Nouveau chantier près de chez vous : ${p.title}`, body: `Bonjour ${a.first_name},\n\nUn particulier de ${p.city} (${p.postal_code}) cherche un artisan :\n« ${p.title} »\n\nSoyez parmi les ${C.MAX_UNLOCKS} premiers à le contacter.` },
    sms: `Batimatch : nouveau chantier ${cat.label} à ${p.city}. Voir : /artisan/projet/${p.id}`,
  }));
  return list.length;
}
function publish(id) {
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  if (!p || p.published) return;
  db.prepare('UPDATE projects SET published = 1 WHERE id = ?').run(id);
  db.prepare("INSERT INTO events (name, user_id, props) VALUES ('projet_publie', ?, ?)").run(p.client_id, JSON.stringify({ id }));
  if (p.moderation === 'ok') alertArtisans(p);
  else db.prepare("SELECT id FROM users WHERE role='admin'").all().forEach(a => notify(a.id, { text: `Projet n°${id} à modérer : ${p.moderation_reason}`, link: '/admin/moderation' }));
}
function unlockCount(projectId) { return db.prepare("SELECT COUNT(*) n FROM unlocks WHERE project_id = ? AND report_status != 'rembourse'").get(projectId).n; }
function maxFor(p) { return p.exclusive ? 1 : C.MAX_UNLOCKS; }
module.exports = { publish, alertArtisans, matchingArtisans, unlockCount, maxFor };
