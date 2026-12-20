// Données de démonstration v0.4 (dossiers de confiance, réalisations, outils pros). Idempotent : ne s'exécute
// qu'une fois, sur une base qui contient les comptes de démonstration et aucun justificatif.
const crypto = require('crypto');
const { db } = require('../db');
const ref = require('./referentiel');

function seedV4() {
  if (db.prepare('SELECT COUNT(*) n FROM documents').get().n > 0) return;
  db.exec('BEGIN');
  try { run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
}
function run() {
  const by = email => db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const a1 = by('artisan@batimatch.test'), a2 = by('lea@batimatch.test'), a3 = by('yanis@batimatch.test');
  if (!a1 || !a2 || !a3) return;
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const doc = db.prepare(`INSERT INTO documents (artisan_id, kind, file, status, issuer, number, issued_on, expires_on, meta, check_method, checked_at, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?, CASE WHEN ? = 'validee' THEN datetime('now', '-3 days') END, datetime('now', ?))`);
  const D = (a, kind, status, o = {}) => doc.run(a.id, kind, null, status, o.issuer ?? null, o.number ?? null, o.issued ?? null, o.expires ?? null, JSON.stringify(o.meta || {}), o.method ?? null, status, o.ago || '-5 days');

  // Marc Dubois : dossier complet
  db.prepare("UPDATE users SET legal_form = '5499', naf = '43.22A', company_created = '2011-03-14', company_address = '18 rue Oberkampf, 75011 Paris', directors = ?, years_experience = 15, employees = '3 à 9 salariés', iban = 'FR76 3000 6000 0112 3456 7890 189', vat_number = 'FR32999001000' WHERE id = ?")
    .run(JSON.stringify(['Marc Dubois']), a1.id);
  D(a1, 'kbis', 'validee', { issued: d(-40), method: 'infogreffe' });
  D(a1, 'decennale', 'validee', { issuer: 'SMABTP', number: 'DEC-2026-48211', expires: '2027-06-30', method: 'appel_assureur', meta: { activities: ['plomberie', 'chauffage', 'renovation', 'carrelage'], insured_name: 'DUBOIS RENOVATION' } });
  D(a1, 'urssaf', 'validee', { issued: d(-35), number: 'A1B2C3D4E5F6G7H', method: 'service_urssaf' });
  D(a1, 'rcpro', 'validee', { issuer: 'SMABTP', expires: '2027-06-30', method: 'controle_visuel' });
  D(a1, 'certification', 'validee', { issuer: "Qualit'EnR (QualiPAC, QualiSol, QualiBois)", number: 'QPAC/52011', expires: d(400), method: 'annuaire_rge', meta: { name: 'QualiPAC – pompes à chaleur (RGE)', rge_api: { found: 'QualiPAC module CET' } } });
  // Léa Garnier : en cours de vérification
  D(a2, 'decennale', 'en_attente', { issuer: 'MAAF Pro', number: 'MP-778120', expires: d(200), meta: { activities: ['electricite'], insured_name: 'GARNIER ELEC' }, ago: '-1 days' });
  D(a2, 'urssaf', 'en_attente', { issued: d(-10), number: 'Z9Y8X7W6V5U4T3S', ago: '-1 days' });
  // Yanis Morel : décennale validée, Kbis trop ancien refusé, URSSAF qui expire bientôt
  D(a3, 'decennale', 'validee', { issuer: 'AXA', number: 'AX-5521-09', expires: '2027-01-31', method: 'controle_visuel', meta: { activities: ['peinture', 'carrelage', 'renovation'], insured_name: 'MOREL PEINTURE' } });
  D(a3, 'kbis', 'refusee', { issued: d(-160), method: 'controle_visuel' });
  db.prepare("UPDATE documents SET check_note = 'Extrait daté de plus de 3 mois : merci d’en télécharger un récent.' WHERE artisan_id = ? AND kind = 'kbis'").run(a3.id);
  D(a3, 'urssaf', 'validee', { issued: d(-170), number: 'M0R3LP31NTUR3AB', method: 'service_urssaf' });

  // Réalisations (photos d'exemple)
  const W = db.prepare('INSERT INTO portfolio (artisan_id, title, category, city, year, budget, description, photos, before_photo) VALUES (?,?,?,?,?,?,?,?,?)');
  W.run(a1.id, "Salle de bains avec douche à l'italienne", 'renovation', 'Paris 11e', 2026, '5 000 à 15 000 €', 'Dépose de la baignoire, receveur extra-plat, faïence grand format, meuble suspendu. 9 jours de chantier.', JSON.stringify(['demo:sdb', 'demo:sdb2']), 'demo:carreleur');
  W.run(a1.id, 'Salle de bains double vasque', 'plomberie', 'Montreuil', 2025, '5 000 à 15 000 €', 'Création des arrivées et évacuations, double vasque, robinetterie thermostatique.', JSON.stringify(['demo:sdb2']), null);
  W.run(a1.id, 'Cuisine ouverte avec îlot', 'renovation', 'Vincennes', 2025, 'Plus de 15 000 €', "Déplacement de l'évier dans l'îlot, reprise complète de la plomberie et du carrelage.", JSON.stringify(['demo:cuisine']), null);
  W.run(a1.id, "Extension et raccordements", 'chauffage', 'Saint-Maur', 2024, 'Plus de 15 000 €', 'Chauffage et plomberie d’une extension de 30 m², plancher chauffant.', JSON.stringify(['demo:extension', 'demo:maison']), null);
  W.run(a3.id, 'Rénovation peinture d’un T3', 'peinture', 'Paris 20e', 2026, '1 000 à 5 000 €', 'Rebouchage, deux couches mates, plafonds compris.', JSON.stringify(['demo:rouleau']), 'demo:enduit');
  W.run(a3.id, 'Pose de carrelage grand format', 'carrelage', 'Bagnolet', 2025, '1 000 à 5 000 €', null, JSON.stringify(['demo:carreleur']), null);

  // Atelier pro de Marc : bibliothèque, client, devis signé, facture d'acompte, courriels
  ['plomberie', 'chauffage'].forEach(t => ref.R[t].items.forEach(i => db.prepare('INSERT INTO catalog_items (artisan_id, label, unit, price, vat, category) VALUES (?,?,?,?,?,?)')
    .run(a1.id, i.label, i.unit, Math.round((i.low + i.high) / 2 / 1.1), 10, t)));
  const c1 = db.prepare('INSERT INTO pro_clients (artisan_id, name, email, phone, address) VALUES (?,?,?,?,?)').run(a1.id, 'Claire Fontaine', 'claire.fontaine@exemple.fr', '06 45 67 89 01', '12 avenue Parmentier, 75011 Paris').lastInsertRowid;
  const c2 = db.prepare('INSERT INTO pro_clients (artisan_id, name, email, phone, address, siren, is_company) VALUES (?,?,?,?,?,?,1)').run(a1.id, 'SCI Les Tilleuls', 'gestion@sci-tilleuls.fr', '01 43 00 00 00', '4 rue des Tilleuls, 94300 Vincennes', '812345678').lastInsertRowid;
  const L1 = [{ label: 'Chauffe-eau thermodynamique 200 L posé', qty: 1, unit: 'forfait', price: 2950, vat: 5.5 }, { label: 'Dépose et évacuation de l’ancien ballon', qty: 1, unit: 'forfait', price: 120, vat: 10 }];
  const L2 = [{ label: 'Recherche et réparation de fuite (parties communes)', qty: 1, unit: 'forfait', price: 380, vat: 10 }, { label: 'Remplacement de canalisations', qty: 6, unit: 'ml', price: 95, vat: 10 }];
  const tot = L => { const ht = L.reduce((s, l) => s + l.qty * l.price, 0), vat = L.reduce((s, l) => s + l.qty * l.price * l.vat / 100, 0); return [ht, Math.round(vat * 100) / 100, Math.round((ht + vat) * 100) / 100]; };
  const y = new Date().getFullYear();
  const [h1, v1, t1] = tot(L1), [h2, v2, t2] = tot(L2);
  const sig = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const q1 = db.prepare(`INSERT INTO pro_quotes (artisan_id, client_id, number, title, site_address, lines, total_ht, total_vat, total_ttc, deposit_pct, token, status, sent_at, viewed_at, signed_name, signature, signed_at, signed_ip, sign_hash, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,30,?, 'signe', datetime('now','-9 days'), datetime('now','-8 days'), 'Claire Fontaine', ?, datetime('now','-6 days'), '203.0.113.7', ?, datetime('now','-9 days'))`)
    .run(a1.id, c1, `D${a1.id}-${y}-0001`, 'Remplacement du chauffe-eau par un thermodynamique', '12 avenue Parmentier, 75011 Paris', JSON.stringify(L1), h1, v1, t1, crypto.randomBytes(18).toString('base64url'), sig, crypto.randomBytes(32).toString('hex')).lastInsertRowid;
  db.prepare(`INSERT INTO pro_quotes (artisan_id, client_id, number, title, lines, total_ht, total_vat, total_ttc, token, status, sent_at, created_at)
    VALUES (?,?,?,?,?,?,?,?,?, 'envoye', datetime('now','-2 days'), datetime('now','-2 days'))`).run(a1.id, c2, `D${a1.id}-${y}-0002`, 'Fuite sur colonne d’eau froide', JSON.stringify(L2), h2, v2, t2, crypto.randomBytes(18).toString('base64url'));
  const dep = [{ label: `Acompte de 30 % sur devis D${a1.id}-${y}-0001`, qty: 1, unit: 'forfait', price: Math.round(2950 * 0.3 * 100) / 100, vat: 5.5 }, { label: `Acompte de 30 % sur devis D${a1.id}-${y}-0001`, qty: 1, unit: 'forfait', price: 36, vat: 10 }];
  const [hd, vd, td] = tot(dep);
  db.prepare(`INSERT INTO pro_invoices (artisan_id, client_id, quote_id, number, kind, lines, total_ht, total_vat, total_ttc, issued_on, due_on, status, paid_at)
    VALUES (?,?,?,?, 'acompte', ?,?,?,?, date('now','-6 days'), date('now','+24 days'), 'payee', datetime('now','-4 days'))`).run(a1.id, c1, q1, `F${a1.id}-${y}-0001`, JSON.stringify(dep), hd, vd, td);
  db.prepare("INSERT INTO inbox (artisan_id, direction, from_addr, subject, body, category, created_at) VALUES (?, 'recu', ?, ?, ?, ?, datetime('now', ?))")
    .run(a1.id, 'p.moreau@exemple.fr', 'Plus d’eau chaude !', "Bonjour, depuis ce matin nous n'avons plus d'eau chaude et le ballon fait un bruit bizarre. Pouvez-vous passer aujourd'hui ? Pierre Moreau, 06 22 11 00 99", 'urgence', '-2 hours');
  db.prepare("INSERT INTO inbox (artisan_id, direction, from_addr, subject, body, category, read, pro_client_id, created_at) VALUES (?, 'recu', ?, ?, ?, ?, 1, ?, datetime('now', ?))")
    .run(a1.id, 'gestion@sci-tilleuls.fr', 'Devis colonne d’eau froide', 'Bonjour, nous avons bien reçu votre devis. Pouvez-vous intervenir la semaine du 11 janvier ? Cordialement, la gérance.', 'rendez_vous', c2, '-1 days');

  // Projets de démonstration : détails guidés et ordres de grandeur
  const upd = db.prepare('UPDATE projects SET details = ?, estimate_low = ?, estimate_high = ?, ai_estimate = ? WHERE title = ?');
  [["Remplacer un chauffe-eau de 200 L", 'plomberie', 'thermo', null, { acces: 'Oui', age: '10 à 30 ans' }, '75'],
    ["Rénovation complète d'une salle de bain", 'renovation', 'sdb', null, { niveau: 'Rénovation lourde', occupe: 'Oui' }, '92'],
    ["Isolation des combles perdus", 'isolation', 'combles', 80, { annee: '1975 à 2000', aides: 'Oui' }, '38'],
    ["Peinture d'un T3 (murs et plafonds)", 'peinture', 'murs-plafonds', 65, { etat: 'Quelques trous et fissures', hauteur: 'Standard (2,50 m)' }, '93'],
    ["Remplacement de 5 fenêtres en PVC", 'menuiserie', 'fenetre', 5, { materiau: 'PVC', pose: 'Rénovation (sur dormant existant)' }, '69'],
  ].forEach(([title, category, item, qty, answers, department]) => {
    const e = ref.estimateByRules({ category, item, qty, answers, department });
    if (e) upd.run(JSON.stringify({ item, qty, answers }), e.low, e.high, JSON.stringify({ source: 'regles', low: e.low, high: e.high }), title);
  });
  // Un plan 2D joint à la salle de bains
  db.prepare("UPDATE projects SET layout = ? WHERE title = ?").run(JSON.stringify({ room: 'Salle de bains', width: 300, length: 200, elements: [
    { type: 'douche', x: 0, y: 0, w: 120, h: 90 }, { type: 'double_vasque', x: 130, y: 0, w: 140, h: 50 }, { type: 'wc', x: 260, y: 120, w: 40, h: 65 },
    { type: 'seche_serviettes', x: 0, y: 150, w: 50, h: 10 }, { type: 'porte', x: 120, y: 190, w: 80, h: 10 }, { type: 'fenetre', x: 280, y: 40, w: 10, h: 60 }] }), "Rénovation complète d'une salle de bain");

  // Quelques arrivées pour le tableau d'acquisition
  const ev = db.prepare("INSERT INTO events (name, sid, props, created_at) VALUES ('arrivee', ?, ?, datetime('now', ?))");
  [['facebook', 'groupe-travaux-paris', 34], ['instagram', 'reel-sdb-avant-apres', 21], ['tiktok', 'astuce-devis', 17], ['google', null, 12], ['parrainage', null, 6], ['direct', null, 40]]
    .forEach(([source, campaign, n]) => { for (let i = 0; i < n; i++) ev.run(`demo-${source}-${i}`, JSON.stringify({ source, campaign }), `-${(i % 25) + 1} days`); });
  db.prepare("UPDATE projects SET acq_source = 'facebook' WHERE title IN ('Remplacer un chauffe-eau de 200 L', 'Pose de carrelage dans la cuisine')").run();
  db.prepare("UPDATE projects SET acq_source = 'instagram' WHERE title = ?").run("Rénovation complète d'une salle de bain");
  db.prepare("UPDATE projects SET acq_source = 'tiktok' WHERE title = 'Réparation de tuiles après tempête'").run();
  require('./trust').syncUser(a1.id); require('./trust').syncUser(a2.id); require('./trust').syncUser(a3.id);
}
module.exports = { seedV4 };
