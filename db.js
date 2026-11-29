// Base de données SQLite intégrée à Node (node:sqlite) : aucun service externe requis.
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');

const CATEGORIES = [
  { slug: 'plomberie', label: 'Plomberie', icon: '🚿' },
  { slug: 'electricite', label: 'Électricité', icon: '💡' },
  { slug: 'peinture', label: 'Peinture', icon: '🎨' },
  { slug: 'maconnerie', label: 'Maçonnerie', icon: '🧱' },
  { slug: 'menuiserie', label: 'Menuiserie', icon: '🚪' },
  { slug: 'toiture', label: 'Toiture', icon: '🏠' },
  { slug: 'carrelage', label: 'Carrelage & sols', icon: '🔲' },
  { slug: 'chauffage', label: 'Chauffage & clim', icon: '🔥' },
  { slug: 'isolation', label: 'Isolation', icon: '🧶' },
  { slug: 'renovation', label: 'Rénovation complète', icon: '🛠️' },
  { slug: 'jardin', label: 'Jardin & extérieur', icon: '🌳' },
  { slug: 'serrurerie', label: 'Serrurerie', icon: '🔑' },
];

const BUDGETS = [
  { slug: 'lt1000', label: 'Moins de 1 000 €' },
  { slug: '1000-5000', label: '1 000 à 5 000 €' },
  { slug: '5000-15000', label: '5 000 à 15 000 €' },
  { slug: 'gt15000', label: 'Plus de 15 000 €' },
  { slug: 'nsp', label: 'Je ne sais pas encore' },
];

const DELAIS = [
  { slug: 'urgent', label: 'Urgent (sous 48 h)' },
  { slug: '1mois', label: 'Dans le mois' },
  { slug: '3mois', label: 'Dans les 3 mois' },
  { slug: 'flexible', label: 'Pas pressé' },
];

// Packs de crédits (paiement simulé en mode test)
const PACKS = [
  { slug: 'decouverte', label: 'Découverte', credits: 10, price: 29 },
  { slug: 'pro', label: 'Pro', credits: 30, price: 79, popular: true },
  { slug: 'expert', label: 'Expert', credits: 80, price: 189 },
];

const MAX_UNLOCKS = 4; // nombre maximum d'artisans par projet
const WELCOME_CREDITS = 5;

// Prix d'un contact en crédits selon le budget et l'urgence
function leadPrice(p) {
  const base = { lt1000: 3, '1000-5000': 5, '5000-15000': 7, gt15000: 9, nsp: 4 }[p.budget] || 4;
  return base + (p.delai === 'urgent' ? 1 : 0);
}

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK(role IN ('client','artisan','admin')),
  first_name TEXT NOT NULL, last_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE, phone TEXT, password_hash TEXT NOT NULL,
  company TEXT, siret TEXT, trades TEXT, departments TEXT, bio TEXT,
  credits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
  budget TEXT NOT NULL, delai TEXT NOT NULL, property TEXT,
  postal_code TEXT NOT NULL, city TEXT NOT NULL, department TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS unlocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  artisan_id INTEGER NOT NULL REFERENCES users(id),
  credits_spent INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'a_contacter',
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(project_id, artisan_id)
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artisan_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK(type IN ('achat','depense','bonus','remboursement')),
  credits INTEGER NOT NULL, amount_eur REAL NOT NULL DEFAULT 0,
  label TEXT NOT NULL, payment_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  artisan_id INTEGER NOT NULL REFERENCES users(id),
  client_id INTEGER NOT NULL REFERENCES users(id),
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), comment TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(project_id, artisan_id)
);
`);

function seed() {
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) return;
  const hash = bcrypt.hashSync('demo1234', 10);
  const insUser = db.prepare(`INSERT INTO users (role, first_name, last_name, email, phone, password_hash, company, siret, trades, departments, bio, credits)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  insUser.run('admin', 'Admin', 'Plateforme', 'admin@batimatch.test', null, hash, null, null, null, null, null, 0);
  const c1 = insUser.run('client', 'Julie', 'Martin', 'client@batimatch.test', '06 12 34 56 78', hash, null, null, null, null, null, 0).lastInsertRowid;
  const c2 = insUser.run('client', 'Karim', 'Benali', 'karim@batimatch.test', '07 98 76 54 32', hash, null, null, null, null, null, 0).lastInsertRowid;
  const c3 = insUser.run('client', 'Sophie', 'Lefèvre', 'sophie@batimatch.test', '06 55 44 33 22', hash, null, null, null, null, null, 0).lastInsertRowid;
  const a1 = insUser.run('artisan', 'Marc', 'Dubois', 'artisan@batimatch.test', '06 11 22 33 44', hash, 'Dubois Rénovation', '812 345 678 00019',
    'plomberie,chauffage,renovation,carrelage', '75,92,93,94', 'Artisan plombier-chauffagiste depuis 15 ans. Devis gratuit sous 48 h, garantie décennale.', 34).lastInsertRowid;
  const a2 = insUser.run('artisan', 'Léa', 'Garnier', 'lea@batimatch.test', '06 77 88 99 00', hash, 'Garnier Élec', '901 234 567 00012',
    'electricite,isolation', '69,01,38', 'Électricienne certifiée Qualifelec, spécialisée rénovation et domotique.', 20).lastInsertRowid;

  const insP = db.prepare(`INSERT INTO projects (client_id, category, title, description, budget, delai, property, postal_code, city, department, status, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?, datetime('now', ?))`);
  const P = [
    [c1, 'plomberie', 'Remplacer un chauffe-eau de 200 L', "Notre chauffe-eau électrique de 200 L fuit par le bas. Il est installé dans un placard de la cuisine. Nous souhaitons le remplacer rapidement, idéalement par un modèle thermodynamique si c'est possible.", '1000-5000', 'urgent', 'Appartement', '75011', 'Paris', '75', 'open', '-2 hours'],
    [c2, 'renovation', 'Rénovation complète d\'une salle de bain', "Salle de bain de 6 m² à rénover entièrement : dépose de la baignoire, création d'une douche à l'italienne, nouveau carrelage mural et sol, meuble double vasque.", '5000-15000', '3mois', 'Appartement', '92100', 'Boulogne-Billancourt', '92', 'open', '-1 day'],
    [c3, 'electricite', 'Mise aux normes du tableau électrique', "Maison des années 70, tableau électrique d'origine. Besoin d'une mise aux normes NF C 15-100 avant la vente du bien.", '1000-5000', '1mois', 'Maison', '69003', 'Lyon', '69', 'open', '-5 hours'],
    [c1, 'peinture', 'Peinture d\'un T3 (murs et plafonds)', "Appartement de 65 m², 3 pièces. Murs en bon état, quelques trous à reboucher. Peinture blanche mate partout, une pièce en couleur.", '1000-5000', '1mois', 'Appartement', '93100', 'Montreuil', '93', 'open', '-3 days'],
    [c2, 'chauffage', 'Installation d\'une pompe à chaleur air/eau', "Remplacement d'une chaudière fioul par une pompe à chaleur air/eau pour une maison de 120 m². Radiateurs existants à conserver.", 'gt15000', '3mois', 'Maison', '94300', 'Vincennes', '94', 'open', '-6 hours'],
    [c3, 'isolation', 'Isolation des combles perdus', "Combles perdus d'environ 80 m², accès par trappe. Isolation actuelle très faible (5 cm de laine de verre tassée).", '1000-5000', 'flexible', 'Maison', '38000', 'Grenoble', '38', 'open', '-2 days'],
    [c1, 'carrelage', 'Pose de carrelage dans la cuisine', "Cuisine de 12 m², pose de carrelage grand format 60x60 sur ancien carrelage. Le carrelage est déjà acheté.", 'lt1000', '1mois', 'Appartement', '75015', 'Paris', '75', 'open', '-30 minutes'],
    [c2, 'toiture', 'Réparation de tuiles après tempête', "Une dizaine de tuiles déplacées ou cassées après la tempête, petite infiltration au grenier. Toit à deux pans, plain-pied.", 'lt1000', 'urgent', 'Maison', '01000', 'Bourg-en-Bresse', '01', 'open', '-1 hours'],
    [c3, 'menuiserie', 'Remplacement de 5 fenêtres en PVC', "Remplacement de 5 fenêtres simple vitrage bois par du double vitrage PVC blanc. Dimensions standard, pose en rénovation.", '5000-15000', '3mois', 'Maison', '69100', 'Villeurbanne', '69', 'open', '-4 days'],
    [c1, 'jardin', 'Création d\'une terrasse en bois', "Terrasse en bois composite d'environ 25 m² sur terrain plat, avec une petite marche d'accès.", '5000-15000', 'flexible', 'Maison', '92500', 'Rueil-Malmaison', '92', 'open', '-8 days'],
    [c2, 'serrurerie', 'Changement de serrure 3 points', "Porte d'entrée d'appartement, je souhaite remplacer la serrure par une serrure 3 points certifiée A2P.", 'lt1000', 'urgent', 'Appartement', '75018', 'Paris', '75', 'closed', '-12 days'],
  ];
  const ids = P.map(p => insP.run(...p).lastInsertRowid);

  const insU = db.prepare('INSERT INTO unlocks (project_id, artisan_id, credits_spent, status, created_at) VALUES (?,?,?,?, datetime(\'now\', ?))');
  const insT = db.prepare("INSERT INTO transactions (artisan_id, type, credits, amount_eur, label, payment_ref, created_at) VALUES (?,?,?,?,?,?, datetime('now', ?))");
  insT.run(a1, 'bonus', WELCOME_CREDITS, 0, 'Crédits de bienvenue', null, '-30 days');
  insT.run(a1, 'achat', 10, 29, 'Pack Découverte (mode test)', 'TEST-0001', '-20 days');
  insU.run(ids[1], a1, 7, 'devis_envoye', '-20 hours'); insT.run(a1, 'depense', -7, 0, 'Contact : Rénovation complète d\'une salle de bain', null, '-20 hours');
  insU.run(ids[10], a1, 4, 'gagne', '-11 days'); insT.run(a1, 'depense', -4, 0, 'Contact : Changement de serrure 3 points', null, '-11 days');
  insT.run(a1, 'achat', 30, 79, 'Pack Pro (mode test)', 'TEST-0003', '-2 days');
  insT.run(a2, 'bonus', WELCOME_CREDITS, 0, 'Crédits de bienvenue', null, '-25 days');
  insT.run(a2, 'achat', 30, 79, 'Pack Pro (mode test)', 'TEST-0002', '-10 days');
  db.prepare('INSERT INTO reviews (project_id, artisan_id, client_id, rating, comment) VALUES (?,?,?,?,?)')
    .run(ids[10], a1, c2, 5, 'Intervention rapide, travail propre et prix respecté. Je recommande !');
}
seed();

module.exports = { db, CATEGORIES, BUDGETS, DELAIS, PACKS, MAX_UNLOCKS, WELCOME_CREDITS, leadPrice };
