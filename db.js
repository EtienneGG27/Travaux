// Base de données SQLite intégrée à Node (node:sqlite) : aucun service externe requis.
// Le schéma est créé puis complété par des migrations idempotentes (ajout de colonnes).
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');

const C = require('./lib/constants');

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
  type TEXT NOT NULL,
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
CREATE TABLE IF NOT EXISTS sms_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
  code_hash TEXT NOT NULL, expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, to_addr TEXT NOT NULL,
  subject TEXT, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'simule',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL, link TEXT, read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, unlock_id INTEGER NOT NULL REFERENCES unlocks(id),
  sender_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE,
  unlock_id INTEGER NOT NULL REFERENCES unlocks(id), project_id INTEGER NOT NULL REFERENCES projects(id),
  artisan_id INTEGER NOT NULL REFERENCES users(id), client_id INTEGER NOT NULL REFERENCES users(id),
  lines TEXT NOT NULL, total_ht REAL NOT NULL, vat_rate REAL NOT NULL, total_ttc REAL NOT NULL,
  duration TEXT, start_date TEXT, validity_days INTEGER NOT NULL DEFAULT 30, deposit_pct INTEGER NOT NULL DEFAULT 30, notes TEXT,
  status TEXT NOT NULL DEFAULT 'envoye' CHECK(status IN ('envoye','accepte','refuse','non_retenu')),
  signed_name TEXT, signature TEXT, signed_at TEXT, signed_ip TEXT, sign_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS worksites (
  id INTEGER PRIMARY KEY AUTOINCREMENT, quote_id INTEGER NOT NULL UNIQUE REFERENCES quotes(id),
  status TEXT NOT NULL DEFAULT 'planifie' CHECK(status IN ('planifie','en_cours','termine','receptionne')),
  start_date TEXT, reserves TEXT, received_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT, worksite_id INTEGER NOT NULL REFERENCES worksites(id),
  position INTEGER NOT NULL, label TEXT NOT NULL, amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'a_payer' CHECK(status IN ('a_payer','declare_paye','confirme'))
);
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE, artisan_id INTEGER NOT NULL REFERENCES users(id),
  label TEXT NOT NULL, amount_ht REAL NOT NULL, vat REAL NOT NULL, amount_ttc REAL NOT NULL, payment_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sid TEXT, user_id INTEGER, props TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_name ON events(name);
CREATE INDEX IF NOT EXISTS idx_projects_dep ON projects(department, category, status);
CREATE INDEX IF NOT EXISTS idx_unlocks_artisan ON unlocks(artisan_id);
`);

// --- Migrations : ajout des colonnes des améliorations ---
function addColumn(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
[
  ['users', 'phone_verified', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'siret_status', "TEXT NOT NULL DEFAULT 'non_verifie'"],
  ['users', 'siret_name', 'TEXT'],
  ['users', 'insurance_file', 'TEXT'],
  ['users', 'insurance_status', "TEXT NOT NULL DEFAULT 'absente'"],
  ['users', 'insurance_expires', 'TEXT'],
  ['users', 'rge', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'rge_status', "TEXT NOT NULL DEFAULT 'non'"],
  ['users', 'base_postal_code', 'TEXT'],
  ['users', 'base_city', 'TEXT'],
  ['users', 'lat', 'REAL'], ['users', 'lng', 'REAL'],
  ['users', 'radius_km', 'INTEGER NOT NULL DEFAULT 30'],
  ['users', 'notify_email', 'INTEGER NOT NULL DEFAULT 1'],
  ['users', 'notify_sms', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'referral_code', 'TEXT'],
  ['users', 'referred_by', 'INTEGER'],
  ['users', 'referral_rewarded', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'plan', "TEXT NOT NULL DEFAULT 'aucun'"],
  ['users', 'plan_renews_at', 'TEXT'],
  ['users', 'loyalty_spent', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'failed_logins', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'locked_until', 'TEXT'],
  ['users', 'reset_token_hash', 'TEXT'],
  ['users', 'reset_expires', 'TEXT'],
  ['users', 'suspended', 'INTEGER NOT NULL DEFAULT 0'],
  ['projects', 'lat', 'REAL'], ['projects', 'lng', 'REAL'],
  ['projects', 'photos', "TEXT NOT NULL DEFAULT '[]'"],
  ['projects', 'exclusive', 'INTEGER NOT NULL DEFAULT 0'],
  ['projects', 'moderation', "TEXT NOT NULL DEFAULT 'ok'"],
  ['projects', 'moderation_reason', 'TEXT'],
  ['projects', 'published', 'INTEGER NOT NULL DEFAULT 1'],
  ['projects', 'views', 'INTEGER NOT NULL DEFAULT 0'],
  ['unlocks', 'exclusive', 'INTEGER NOT NULL DEFAULT 0'],
  ['unlocks', 'report_reason', 'TEXT'],
  ['unlocks', 'report_status', "TEXT NOT NULL DEFAULT 'aucun'"],
  ['unlocks', 'reported_at', 'TEXT'],
  ['reviews', 'hidden', 'INTEGER NOT NULL DEFAULT 0'],
  ['reviews', 'reported', 'INTEGER NOT NULL DEFAULT 0'],
  ['reviews', 'reply', 'TEXT'],
  ['transactions', 'invoice_id', 'INTEGER'],
].forEach(([t, c, d]) => addColumn(t, c, d));

// --- v0.4 : dossier de confiance, réalisations, IA, outils pros ---
db.exec(`
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT, artisan_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL, file TEXT, status TEXT NOT NULL DEFAULT 'en_attente',
  issuer TEXT, number TEXT, issued_on TEXT, expires_on TEXT, meta TEXT NOT NULL DEFAULT '{}',
  check_method TEXT, check_note TEXT, checked_at TEXT, reminded TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documents_artisan ON documents(artisan_id, kind);
CREATE TABLE IF NOT EXISTS portfolio (
  id INTEGER PRIMARY KEY AUTOINCREMENT, artisan_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL, category TEXT, city TEXT, year INTEGER, budget TEXT, description TEXT,
  photos TEXT NOT NULL DEFAULT '[]', before_photo TEXT, position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, feature TEXT NOT NULL, user_id INTEGER, source TEXT NOT NULL,
  ms INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS catalog_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, artisan_id INTEGER NOT NULL REFERENCES users(id),
  label TEXT NOT NULL, unit TEXT NOT NULL DEFAULT 'u', price REAL NOT NULL, vat REAL NOT NULL DEFAULT 10, category TEXT
);
CREATE TABLE IF NOT EXISTS pro_clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT, artisan_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, email TEXT, phone TEXT, address TEXT, siren TEXT, is_company INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pro_quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, artisan_id INTEGER NOT NULL REFERENCES users(id), client_id INTEGER NOT NULL REFERENCES pro_clients(id),
  number TEXT NOT NULL UNIQUE, title TEXT NOT NULL, site_address TEXT, lines TEXT NOT NULL,
  total_ht REAL NOT NULL, total_vat REAL NOT NULL, total_ttc REAL NOT NULL, deposit_pct INTEGER NOT NULL DEFAULT 30,
  validity_days INTEGER NOT NULL DEFAULT 30, notes TEXT, token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'brouillon', sent_at TEXT, viewed_at TEXT, reminded_at TEXT,
  signed_name TEXT, signature TEXT, signed_at TEXT, signed_ip TEXT, sign_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pro_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, artisan_id INTEGER NOT NULL REFERENCES users(id), client_id INTEGER NOT NULL REFERENCES pro_clients(id),
  quote_id INTEGER REFERENCES pro_quotes(id), number TEXT NOT NULL UNIQUE, kind TEXT NOT NULL DEFAULT 'facture',
  lines TEXT NOT NULL, total_ht REAL NOT NULL, total_vat REAL NOT NULL, total_ttc REAL NOT NULL,
  issued_on TEXT NOT NULL, due_on TEXT NOT NULL, operation TEXT NOT NULL DEFAULT 'services', vat_on_debits INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'emise', paid_at TEXT, transmission TEXT NOT NULL DEFAULT 'non_transmise',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reply_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, artisan_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, artisan_id INTEGER NOT NULL REFERENCES users(id),
  direction TEXT NOT NULL DEFAULT 'recu', from_addr TEXT, to_addr TEXT, subject TEXT, body TEXT NOT NULL,
  category TEXT, auto_replied INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0, pro_client_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
[
  ['users', 'legal_form', 'TEXT'], ['users', 'naf', 'TEXT'], ['users', 'naf_label', 'TEXT'], ['users', 'company_created', 'TEXT'],
  ['users', 'company_address', 'TEXT'], ['users', 'directors', 'TEXT'], ['users', 'years_experience', 'INTEGER'], ['users', 'employees', 'TEXT'],
  ['users', 'website', 'TEXT'], ['users', 'onboarding_done', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'autoreply_on', 'INTEGER NOT NULL DEFAULT 0'], ['users', 'autoreply_text', 'TEXT'], ['users', 'inbox_alias', 'TEXT'],
  ['users', 'iban', 'TEXT'], ['users', 'vat_number', 'TEXT'], ['users', 'acq_source', 'TEXT'],
  ['projects', 'details', "TEXT NOT NULL DEFAULT '{}'"], ['projects', 'ai_estimate', 'TEXT'],
  ['projects', 'estimate_low', 'REAL'], ['projects', 'estimate_high', 'REAL'], ['projects', 'layout', 'TEXT'], ['projects', 'acq_source', 'TEXT'],
  ['unlocks', 'pricing_model', 'TEXT'],
].forEach(([t, c, d]) => addColumn(t, c, d));

const newReferralCode = () => 'BM' + crypto.randomBytes(3).toString('hex').toUpperCase();

function seed() {
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) return;
  const hash = bcrypt.hashSync('demo1234', 10);
  const insUser = db.prepare(`INSERT INTO users (role, first_name, last_name, email, phone, password_hash, company, siret, trades, departments, bio, credits,
      phone_verified, siret_status, siret_name, insurance_status, insurance_expires, rge, rge_status, base_postal_code, base_city, lat, lng, radius_km, referral_code, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, datetime('now', ?))`);
  const U = (o) => insUser.run(o.role, o.fn, o.ln, o.email, o.phone ?? null, hash, o.company ?? null, o.siret ?? null, o.trades ?? null, o.deps ?? null, o.bio ?? null,
    o.credits ?? 0, o.pv ?? 1, o.ss ?? 'non_verifie', o.sname ?? null, o.ins ?? 'absente', o.insExp ?? null, o.rge ?? 0, o.rgeS ?? 'non',
    o.cp ?? null, o.city ?? null, o.lat ?? null, o.lng ?? null, o.radius ?? 30, o.role === 'artisan' ? newReferralCode() : null, o.ago ?? '-60 days').lastInsertRowid;
  U({ role: 'admin', fn: 'Admin', ln: 'Plateforme', email: 'admin@batimatch.test' });
  const c1 = U({ role: 'client', fn: 'Julie', ln: 'Martin', email: 'client@batimatch.test', phone: '06 12 34 56 78' });
  const c2 = U({ role: 'client', fn: 'Karim', ln: 'Benali', email: 'karim@batimatch.test', phone: '07 98 76 54 32' });
  const c3 = U({ role: 'client', fn: 'Sophie', ln: 'Lefèvre', email: 'sophie@batimatch.test', phone: '06 55 44 33 22' });
  const a1 = U({ role: 'artisan', fn: 'Marc', ln: 'Dubois', email: 'artisan@batimatch.test', phone: '06 11 22 33 44', company: 'Dubois Rénovation', siret: '999 001 000 00002',
    trades: 'plomberie,chauffage,renovation,carrelage', deps: '75,92,93,94', bio: 'Artisan plombier-chauffagiste depuis 15 ans. Devis gratuit sous 48 h, garantie décennale.',
    credits: 34, ss: 'verifie', sname: 'DUBOIS RENOVATION', ins: 'validee', insExp: '2027-06-30', rge: 1, rgeS: 'validee', cp: '75011', city: 'Paris', lat: 48.8592, lng: 2.3797, radius: 25 });
  const a2 = U({ role: 'artisan', fn: 'Léa', ln: 'Garnier', email: 'lea@batimatch.test', phone: '06 77 88 99 00', company: 'Garnier Élec', siret: '999 002 000 00001',
    trades: 'electricite,isolation', deps: '69,01,38', bio: 'Électricienne certifiée, spécialisée rénovation et domotique.', credits: 20,
    ss: 'verifie', sname: 'GARNIER ELEC', ins: 'en_attente', cp: '69003', city: 'Lyon', lat: 45.7597, lng: 4.8422, radius: 60 });
  const a3 = U({ role: 'artisan', fn: 'Yanis', ln: 'Morel', email: 'yanis@batimatch.test', phone: '06 22 33 44 55', company: 'Morel Peinture', siret: '999 003 000 00000',
    trades: 'peinture,carrelage,renovation', deps: '75,93', bio: 'Peinture intérieure et extérieure, ravalement.', credits: 15,
    ss: 'verifie', sname: 'MOREL PEINTURE', ins: 'validee', insExp: '2027-01-31', cp: '93100', city: 'Montreuil', lat: 48.8638, lng: 2.4485, radius: 20 });

  const insP = db.prepare(`INSERT INTO projects (client_id, category, title, description, budget, delai, property, postal_code, city, department, status, lat, lng, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, datetime('now', ?))`);
  const P = [
    [c1, 'plomberie', 'Remplacer un chauffe-eau de 200 L', "Notre chauffe-eau électrique de 200 L fuit par le bas. Il est installé dans un placard de la cuisine. Nous souhaitons le remplacer rapidement, idéalement par un modèle thermodynamique si c'est possible.", '1000-5000', 'urgent', 'Appartement', '75011', 'Paris', '75', 'open', 48.8592, 2.3797, '-2 hours'],
    [c2, 'renovation', "Rénovation complète d'une salle de bain", "Salle de bain de 6 m² à rénover entièrement : dépose de la baignoire, création d'une douche à l'italienne, nouveau carrelage mural et sol, meuble double vasque.", '5000-15000', '3mois', 'Appartement', '92100', 'Boulogne-Billancourt', '92', 'open', 48.8397, 2.2399, '-1 day'],
    [c3, 'electricite', 'Mise aux normes du tableau électrique', "Maison des années 70, tableau électrique d'origine. Besoin d'une mise aux normes NF C 15-100 avant la vente du bien.", '1000-5000', '1mois', 'Maison', '69003', 'Lyon', '69', 'open', 45.7597, 4.8422, '-5 hours'],
    [c1, 'peinture', "Peinture d'un T3 (murs et plafonds)", 'Appartement de 65 m², 3 pièces. Murs en bon état, quelques trous à reboucher. Peinture blanche mate partout, une pièce en couleur.', '1000-5000', '1mois', 'Appartement', '93100', 'Montreuil', '93', 'open', 48.8638, 2.4485, '-3 days'],
    [c2, 'chauffage', "Installation d'une pompe à chaleur air/eau", "Remplacement d'une chaudière fioul par une pompe à chaleur air/eau pour une maison de 120 m². Radiateurs existants à conserver.", 'gt15000', '3mois', 'Maison', '94300', 'Vincennes', '94', 'open', 48.8474, 2.4392, '-6 hours'],
    [c3, 'isolation', 'Isolation des combles perdus', "Combles perdus d'environ 80 m², accès par trappe. Isolation actuelle très faible (5 cm de laine de verre tassée).", '1000-5000', 'flexible', 'Maison', '38000', 'Grenoble', '38', 'open', 45.1885, 5.7245, '-2 days'],
    [c1, 'carrelage', 'Pose de carrelage dans la cuisine', 'Cuisine de 12 m², pose de carrelage grand format 60x60 sur ancien carrelage. Le carrelage est déjà acheté.', 'lt1000', '1mois', 'Appartement', '75015', 'Paris', '75', 'open', 48.8412, 2.3003, '-30 minutes'],
    [c2, 'toiture', 'Réparation de tuiles après tempête', 'Une dizaine de tuiles déplacées ou cassées après la tempête, petite infiltration au grenier. Toit à deux pans, plain-pied.', 'lt1000', 'urgent', 'Maison', '01000', 'Bourg-en-Bresse', '01', 'open', 46.2052, 5.2255, '-1 hours'],
    [c3, 'menuiserie', 'Remplacement de 5 fenêtres en PVC', 'Remplacement de 5 fenêtres simple vitrage bois par du double vitrage PVC blanc. Dimensions standard, pose en rénovation.', '5000-15000', '3mois', 'Maison', '69100', 'Villeurbanne', '69', 'open', 45.7719, 4.8902, '-4 days'],
    [c1, 'jardin', "Création d'une terrasse en bois", "Terrasse en bois composite d'environ 25 m² sur terrain plat, avec une petite marche d'accès.", '5000-15000', 'flexible', 'Maison', '92500', 'Rueil-Malmaison', '92', 'open', 48.8778, 2.1803, '-8 days'],
    [c2, 'serrurerie', 'Changement de serrure 3 points', "Porte d'entrée d'appartement, je souhaite remplacer la serrure par une serrure 3 points certifiée A2P.", 'lt1000', 'urgent', 'Appartement', '75018', 'Paris', '75', 'closed', 48.8925, 2.3444, '-12 days'],
  ];
  const ids = P.map(p => insP.run(...p).lastInsertRowid);

  const insU = db.prepare("INSERT INTO unlocks (project_id, artisan_id, credits_spent, status, created_at) VALUES (?,?,?,?, datetime('now', ?))");
  const insT = db.prepare("INSERT INTO transactions (artisan_id, type, credits, amount_eur, label, payment_ref, created_at) VALUES (?,?,?,?,?,?, datetime('now', ?))");
  insT.run(a1, 'bonus', C.WELCOME_CREDITS, 0, 'Crédits de bienvenue', null, '-30 days');
  insT.run(a1, 'achat', 10, 29, 'Pack Découverte (mode test)', 'TEST-0001', '-20 days');
  const u1 = insU.run(ids[1], a1, 7, 'devis_envoye', '-20 hours').lastInsertRowid; insT.run(a1, 'depense', -7, 0, "Contact : Rénovation complète d'une salle de bain", null, '-20 hours');
  const u2 = insU.run(ids[10], a1, 4, 'gagne', '-11 days').lastInsertRowid; insT.run(a1, 'depense', -4, 0, 'Contact : Changement de serrure 3 points', null, '-11 days');
  insT.run(a1, 'achat', 30, 79, 'Pack Pro (mode test)', 'TEST-0003', '-2 days');
  const u3 = insU.run(ids[1], a3, 7, 'contacte', '-10 hours').lastInsertRowid; insT.run(a3, 'depense', -7, 0, "Contact : Rénovation complète d'une salle de bain", null, '-10 hours');
  insT.run(a2, 'bonus', C.WELCOME_CREDITS, 0, 'Crédits de bienvenue', null, '-25 days');
  insT.run(a2, 'achat', 30, 79, 'Pack Pro (mode test)', 'TEST-0002', '-10 days');
  insT.run(a3, 'bonus', C.WELCOME_CREDITS, 0, 'Crédits de bienvenue', null, '-15 days');
  insT.run(a3, 'achat', 10, 29, 'Pack Découverte (mode test)', 'TEST-0004', '-15 days');
  db.prepare('UPDATE users SET loyalty_spent = 11 WHERE id = ?').run(a1);
  db.prepare('INSERT INTO reviews (project_id, artisan_id, client_id, rating, comment) VALUES (?,?,?,?,?)')
    .run(ids[10], a1, c2, 5, 'Intervention rapide, travail propre et prix respecté. Je recommande !');
  const insR = db.prepare("INSERT INTO reviews (project_id, artisan_id, client_id, rating, comment, created_at) VALUES (?,?,?,?,?, datetime('now', ?))");
  insR.run(ids[2], a3, c1, 5, "Deux couches partout, les plinthes protégées, le chantier rendu propre chaque soir. Délai tenu à la journée près.", '-40 days');
  insR.run(ids[0], a2, c3, 4, "Tableau électrique remis aux normes en une journée. Explications claires, juste un petit retard le matin.", '-60 days');

  // Deux devis concurrents sur la salle de bain, pour montrer le comparateur
  const insQ = db.prepare(`INSERT INTO quotes (number, unlock_id, project_id, artisan_id, client_id, lines, total_ht, vat_rate, total_ttc, duration, start_date, deposit_pct, notes, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, datetime('now', ?))`);
  const L1 = [{ label: 'Dépose baignoire et évacuation des gravats', qty: 1, unit: 'forfait', price: 650 }, { label: "Douche à l'italienne (receveur extra-plat, paroi)", qty: 1, unit: 'forfait', price: 2400 },
    { label: 'Carrelage mural et sol (fourniture et pose)', qty: 22, unit: 'm²', price: 95 }, { label: 'Meuble double vasque et robinetterie', qty: 1, unit: 'forfait', price: 1350 }];
  const L2 = [{ label: 'Démolition et évacuation', qty: 1, unit: 'forfait', price: 800 }, { label: "Création douche à l'italienne", qty: 1, unit: 'forfait', price: 2900 },
    { label: 'Carrelage (fourniture et pose)', qty: 22, unit: 'm²', price: 85 }, { label: 'Meuble vasque double', qty: 1, unit: 'forfait', price: 1100 }];
  const tot = L => L.reduce((s, l) => s + l.qty * l.price, 0);
  insQ.run('DEV-2026-0001', u1, ids[1], a1, c2, JSON.stringify(L1), tot(L1), 10, +(tot(L1) * 1.1).toFixed(2), '2 semaines', '2027-01-11', 30, 'Garantie décennale incluse. Évacuation des déchets comprise.', '-18 hours');
  insQ.run('DEV-2026-0002', u3, ids[1], a3, c2, JSON.stringify(L2), tot(L2), 10, +(tot(L2) * 1.1).toFixed(2), '3 semaines', '2027-01-18', 40, null, '-6 hours');
  db.prepare("INSERT INTO messages (unlock_id, sender_id, body, created_at) VALUES (?,?,?, datetime('now','-19 hours')), (?,?,?, datetime('now','-17 hours'))")
    .run(u1, a1, "Bonjour, je viens de vous envoyer mon devis. Je peux passer mardi pour une visite si besoin.", u1, c2, 'Merci, mardi 18 h me convient.');
  void u2;
}
seed();

module.exports = { db, newReferralCode, ...C };
