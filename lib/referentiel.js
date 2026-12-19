// Référentiel de prestations par métier : il sert à la fois
//  - au formulaire guidé (le particulier choisit un métier, puis une prestation, puis répond à quelques questions),
//  - à l'estimation « sans IA » (prix unitaires bas / haut × quantité × coefficient régional),
//  - à l'analyse des devis (comparaison ligne à ligne) et à la bibliothèque de prix des artisans.
// Prix INDICATIFS TTC (fourniture + pose), à recaler avec des devis réels de la plateforme.
// unit : 'forfait' (quantité 1), 'm²', 'ml' (mètre linéaire) ou 'u' (unité).
const R = {
  plomberie: {
    questions: [
      { name: 'acces', label: 'Le logement est-il accessible facilement ?', options: ['Oui', 'Étage sans ascenseur', 'Accès difficile'] },
      { name: 'age', label: "Âge de l'installation", options: ['Moins de 10 ans', '10 à 30 ans', 'Plus de 30 ans', 'Je ne sais pas'] },
    ],
    items: [
      { slug: 'fuite', label: 'Recherche et réparation de fuite', unit: 'forfait', low: 150, high: 500 },
      { slug: 'chauffe-eau', label: 'Remplacement de chauffe-eau électrique (200 L)', unit: 'forfait', low: 900, high: 1800 },
      { slug: 'thermo', label: 'Chauffe-eau thermodynamique posé', unit: 'forfait', low: 2500, high: 4500 },
      { slug: 'wc', label: 'Remplacement de WC (ou WC suspendu)', unit: 'u', low: 300, high: 1200, qty: 'Nombre de WC' },
      { slug: 'robinet', label: 'Changement de robinet ou mitigeur', unit: 'u', low: 120, high: 350, qty: 'Nombre de robinets' },
      { slug: 'douche', label: "Création d'une douche à l'italienne", unit: 'forfait', low: 2500, high: 6000 },
      { slug: 'canalisations', label: 'Remplacement de canalisations', unit: 'ml', low: 60, high: 150, qty: 'Longueur approximative (m)' },
      { slug: 'debouchage', label: 'Débouchage de canalisation', unit: 'forfait', low: 100, high: 400 },
    ],
  },
  electricite: {
    questions: [
      { name: 'logement', label: 'Type de logement', options: ['Studio / T1', 'T2-T3', 'T4 et plus', 'Maison'] },
      { name: 'diagnostic', label: 'Avez-vous un diagnostic électrique ?', options: ['Oui', 'Non'] },
    ],
    items: [
      { slug: 'tableau', label: 'Mise aux normes du tableau électrique', unit: 'forfait', low: 800, high: 2000 },
      { slug: 'renovation', label: 'Rénovation électrique complète', unit: 'm²', low: 90, high: 160, qty: 'Surface du logement (m²)' },
      { slug: 'prise', label: "Ajout de prises ou d'interrupteurs", unit: 'u', low: 80, high: 200, qty: 'Nombre de points' },
      { slug: 'luminaires', label: 'Pose de luminaires / spots', unit: 'u', low: 60, high: 180, qty: 'Nombre de points lumineux' },
      { slug: 'borne', label: 'Borne de recharge pour véhicule électrique', unit: 'forfait', low: 1200, high: 2500 },
      { slug: 'diagnostic', label: 'Recherche de panne', unit: 'forfait', low: 100, high: 350 },
    ],
  },
  peinture: {
    questions: [
      { name: 'etat', label: 'État des murs', options: ['Bon état', 'Quelques trous et fissures', 'Très abîmés (papier peint à retirer…)'] },
      { name: 'hauteur', label: 'Hauteur sous plafond', options: ['Standard (2,50 m)', 'Plus de 3 m'] },
    ],
    items: [
      { slug: 'murs-plafonds', label: 'Peinture murs et plafonds', unit: 'm²', low: 25, high: 45, qty: 'Surface au sol des pièces (m²)' },
      { slug: 'piece', label: "Peinture d'une pièce (environ 12 m²)", unit: 'u', low: 600, high: 1200, qty: 'Nombre de pièces' },
      { slug: 'facade', label: 'Ravalement / peinture de façade', unit: 'm²', low: 40, high: 100, qty: 'Surface de façade (m²)' },
      { slug: 'boiseries', label: 'Peinture de boiseries, portes, volets', unit: 'u', low: 80, high: 250, qty: "Nombre d'éléments" },
      { slug: 'papier', label: 'Dépose de papier peint et enduit', unit: 'm²', low: 15, high: 30, qty: 'Surface de murs (m²)' },
    ],
  },
  maconnerie: {
    questions: [
      { name: 'etude', label: 'Avez-vous une étude de structure (si mur porteur) ?', options: ['Oui', 'Non', 'Pas concerné'] },
    ],
    items: [
      { slug: 'mur-porteur', label: "Ouverture d'un mur porteur", unit: 'forfait', low: 2500, high: 6000 },
      { slug: 'cloison', label: 'Démolition ou création de cloison', unit: 'm²', low: 40, high: 90, qty: 'Surface de cloison (m²)' },
      { slug: 'dalle', label: 'Dalle béton', unit: 'm²', low: 60, high: 120, qty: 'Surface (m²)' },
      { slug: 'muret', label: 'Muret de clôture', unit: 'ml', low: 100, high: 250, qty: 'Longueur (m)' },
      { slug: 'extension', label: 'Extension de maison (gros œuvre)', unit: 'm²', low: 1200, high: 2200, qty: 'Surface (m²)' },
    ],
  },
  menuiserie: {
    questions: [
      { name: 'materiau', label: 'Matériau souhaité', options: ['PVC', 'Aluminium', 'Bois', 'Je ne sais pas'] },
      { name: 'pose', label: 'Type de pose', options: ['Rénovation (sur dormant existant)', 'Dépose totale', 'Je ne sais pas'] },
    ],
    items: [
      { slug: 'fenetre', label: 'Fenêtre double vitrage posée', unit: 'u', low: 400, high: 1000, qty: 'Nombre de fenêtres' },
      { slug: 'porte-entree', label: "Porte d'entrée", unit: 'u', low: 1200, high: 3500, qty: 'Nombre de portes' },
      { slug: 'porte-int', label: 'Porte intérieure', unit: 'u', low: 250, high: 700, qty: 'Nombre de portes' },
      { slug: 'placard', label: 'Placard ou dressing sur mesure', unit: 'ml', low: 600, high: 1500, qty: 'Longueur (m)' },
      { slug: 'volet', label: 'Volet roulant', unit: 'u', low: 350, high: 900, qty: 'Nombre de volets' },
    ],
  },
  toiture: {
    questions: [
      { name: 'couverture', label: 'Type de couverture', options: ['Tuiles', 'Ardoises', 'Bac acier / zinc', 'Je ne sais pas'] },
      { name: 'hauteur', label: 'Hauteur du bâtiment', options: ['Plain-pied', '1 étage', '2 étages et plus'] },
    ],
    items: [
      { slug: 'reparation', label: 'Réparation ponctuelle (tuiles, faîtage)', unit: 'forfait', low: 200, high: 800 },
      { slug: 'refection', label: 'Réfection complète de toiture', unit: 'm²', low: 120, high: 250, qty: 'Surface de toiture (m²)' },
      { slug: 'demoussage', label: 'Nettoyage et démoussage', unit: 'm²', low: 15, high: 35, qty: 'Surface de toiture (m²)' },
      { slug: 'gouttiere', label: 'Remplacement de gouttières', unit: 'ml', low: 40, high: 90, qty: 'Longueur (m)' },
      { slug: 'velux', label: 'Pose de fenêtre de toit', unit: 'u', low: 900, high: 2000, qty: 'Nombre de fenêtres' },
    ],
  },
  carrelage: {
    questions: [
      { name: 'support', label: 'Support actuel', options: ['Ancien carrelage', 'Chape / béton', 'Parquet', 'Je ne sais pas'] },
      { name: 'fourniture', label: 'Les matériaux sont-ils déjà achetés ?', options: ['Oui', 'Non, à fournir par l’artisan'] },
    ],
    items: [
      { slug: 'sol', label: 'Pose de carrelage au sol (hors fourniture)', unit: 'm²', low: 35, high: 70, qty: 'Surface (m²)' },
      { slug: 'faience', label: 'Faïence murale', unit: 'm²', low: 40, high: 80, qty: 'Surface (m²)' },
      { slug: 'parquet', label: 'Parquet flottant posé', unit: 'm²', low: 30, high: 60, qty: 'Surface (m²)' },
      { slug: 'ragreage', label: 'Ragréage du sol', unit: 'm²', low: 15, high: 30, qty: 'Surface (m²)' },
    ],
  },
  chauffage: {
    questions: [
      { name: 'surface', label: 'Surface chauffée', options: ['Moins de 70 m²', '70 à 120 m²', 'Plus de 120 m²'] },
      { name: 'actuel', label: 'Chauffage actuel', options: ['Fioul', 'Gaz', 'Électrique', 'Bois', 'Aucun'] },
    ],
    items: [
      { slug: 'pac-air-eau', label: 'Pompe à chaleur air/eau', unit: 'forfait', low: 10000, high: 18000 },
      { slug: 'chaudiere', label: 'Chaudière gaz à condensation', unit: 'forfait', low: 3500, high: 7000 },
      { slug: 'clim', label: 'Climatisation réversible (par split)', unit: 'u', low: 1500, high: 3000, qty: 'Nombre de pièces' },
      { slug: 'entretien', label: 'Entretien annuel de chaudière', unit: 'forfait', low: 90, high: 200 },
      { slug: 'radiateur', label: 'Pose de radiateur', unit: 'u', low: 300, high: 900, qty: 'Nombre de radiateurs' },
      { slug: 'poele', label: 'Poêle à bois ou à granulés posé', unit: 'forfait', low: 3000, high: 7000 },
    ],
  },
  isolation: {
    questions: [
      { name: 'annee', label: 'Année de construction', options: ['Avant 1975', '1975 à 2000', 'Après 2000'] },
      { name: 'aides', label: 'Souhaitez-vous bénéficier des aides (MaPrimeRénov’, CEE) ?', options: ['Oui', 'Non', 'Je ne sais pas'] },
    ],
    items: [
      { slug: 'combles', label: 'Isolation des combles perdus (soufflage)', unit: 'm²', low: 25, high: 50, qty: 'Surface des combles (m²)' },
      { slug: 'iti', label: "Isolation des murs par l'intérieur", unit: 'm²', low: 50, high: 100, qty: 'Surface de murs (m²)' },
      { slug: 'ite', label: "Isolation des murs par l'extérieur", unit: 'm²', low: 120, high: 200, qty: 'Surface de façade (m²)' },
      { slug: 'rampants', label: 'Isolation des rampants (combles aménagés)', unit: 'm²', low: 50, high: 110, qty: 'Surface (m²)' },
      { slug: 'plancher', label: 'Isolation du plancher bas', unit: 'm²', low: 30, high: 70, qty: 'Surface (m²)' },
    ],
  },
  renovation: {
    questions: [
      { name: 'niveau', label: 'Niveau de rénovation', options: ['Rafraîchissement', 'Rénovation partielle', 'Rénovation lourde'] },
      { name: 'occupe', label: 'Le logement sera-t-il habité pendant les travaux ?', options: ['Oui', 'Non'] },
    ],
    items: [
      { slug: 'sdb', label: 'Salle de bains complète', unit: 'forfait', low: 6000, high: 15000 },
      { slug: 'cuisine', label: 'Cuisine (hors équipement)', unit: 'forfait', low: 5000, high: 15000 },
      { slug: 'complete', label: "Rénovation complète d'un logement", unit: 'm²', low: 800, high: 1500, qty: 'Surface (m²)' },
      { slug: 'legere', label: 'Rénovation légère (sols, murs)', unit: 'm²', low: 250, high: 500, qty: 'Surface (m²)' },
    ],
  },
  jardin: {
    questions: [
      { name: 'terrain', label: 'Terrain', options: ['Plat', 'En pente', 'Difficile d’accès'] },
    ],
    items: [
      { slug: 'terrasse', label: 'Terrasse bois ou composite', unit: 'm²', low: 100, high: 250, qty: 'Surface (m²)' },
      { slug: 'cloture', label: 'Clôture', unit: 'ml', low: 50, high: 150, qty: 'Longueur (m)' },
      { slug: 'elagage', label: "Élagage d'arbre", unit: 'u', low: 300, high: 1200, qty: "Nombre d'arbres" },
      { slug: 'pavage', label: 'Allée ou cour pavée', unit: 'm²', low: 60, high: 150, qty: 'Surface (m²)' },
    ],
  },
  serrurerie: {
    questions: [
      { name: 'porte', label: 'Type de porte', options: ["Porte d'appartement", "Porte de maison", 'Porte de garage', 'Autre'] },
    ],
    items: [
      { slug: 'serrure', label: 'Serrure 3 points A2P', unit: 'u', low: 400, high: 1200, qty: 'Nombre de serrures' },
      { slug: 'ouverture', label: 'Ouverture de porte claquée', unit: 'forfait', low: 90, high: 200 },
      { slug: 'blindee', label: 'Porte blindée', unit: 'u', low: 1500, high: 4000, qty: 'Nombre de portes' },
      { slug: 'cylindre', label: 'Changement de cylindre', unit: 'u', low: 80, high: 250, qty: 'Nombre de cylindres' },
    ],
  },
};

// Coefficient régional (main-d'œuvre plus chère en Île-de-France et dans quelques grandes métropoles)
const REGION = { '75': 1.18, '92': 1.15, '93': 1.1, '94': 1.12, '78': 1.1, '91': 1.08, '95': 1.08, '77': 1.05, '06': 1.1, '69': 1.06, '13': 1.04, '74': 1.08, '2A': 1.06, '2B': 1.06 };
const regionFactor = dep => REGION[String(dep || '').toUpperCase()] || 1;

// Majorations selon les réponses aux questions (accès, état, hauteur…)
const MODIFIERS = [
  { name: 'acces', value: 'Étage sans ascenseur', f: 1.05, why: 'Étage sans ascenseur' },
  { name: 'acces', value: 'Accès difficile', f: 1.12, why: 'Accès difficile' },
  { name: 'age', value: 'Plus de 30 ans', f: 1.1, why: 'Installation ancienne' },
  { name: 'etat', value: 'Quelques trous et fissures', f: 1.1, why: 'Préparation des supports' },
  { name: 'etat', value: 'Très abîmés (papier peint à retirer…)', f: 1.3, why: 'Supports très abîmés' },
  { name: 'hauteur', value: 'Plus de 3 m', f: 1.15, why: 'Grande hauteur' },
  { name: 'hauteur', value: '2 étages et plus', f: 1.15, why: 'Échafaudage nécessaire' },
  { name: 'pose', value: 'Dépose totale', f: 1.2, why: 'Dépose totale des menuiseries' },
  { name: 'niveau', value: 'Rénovation lourde', f: 1.25, why: 'Rénovation lourde' },
  { name: 'niveau', value: 'Rafraîchissement', f: 0.75, why: 'Simple rafraîchissement' },
  { name: 'terrain', value: 'En pente', f: 1.15, why: 'Terrain en pente' },
  { name: 'fourniture', value: 'Oui', f: 0.7, why: 'Matériaux déjà achetés' },
];

function item(category, slug) { return (R[category]?.items || []).find(i => i.slug === slug); }

// Estimation « par règles » : renvoie { low, high, lines, factors } en euros TTC.
function estimateByRules({ category, item: slug, qty, answers = {}, department }) {
  const it = item(category, slug);
  if (!it) return null;
  const q = it.unit === 'forfait' ? 1 : Math.max(1, Math.min(10000, Number(qty) || (it.unit === 'u' ? 1 : 10)));
  const factors = [];
  let f = regionFactor(department);
  if (f !== 1) factors.push(`Coefficient régional (${department}) : ×${f.toFixed(2).replace('.', ',')}`);
  MODIFIERS.filter(m => answers[m.name] === m.value).forEach(m => { f *= m.f; factors.push(`${m.why} : ×${String(m.f).replace('.', ',')}`); });
  const round = n => n >= 1000 ? Math.round(n / 50) * 50 : Math.round(n / 10) * 10;
  const low = round(it.low * q * f), high = round(it.high * q * f);
  return { low, high, qty: q, unit: it.unit, label: it.label, factors,
    lines: [{ label: it.label, qty: q, unit: it.unit, low: round(it.low * f), high: round(it.high * f) }] };
}

// Ordre de grandeur à partir du budget déclaré, quand aucune prestation n'est choisie
const BUDGET_MID = { lt1000: [300, 1000], '1000-5000': [1000, 5000], '5000-15000': [5000, 15000], gt15000: [15000, 30000], nsp: null };

module.exports = { R, item, estimateByRules, regionFactor, BUDGET_MID };
