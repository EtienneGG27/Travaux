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
// Prix HT ; la TVA (20 %) est ajoutée au paiement et sur la facture.
const PACKS = [
  { slug: 'decouverte', label: 'Découverte', credits: 10, price: 29 },
  { slug: 'pro', label: 'Pro', credits: 30, price: 79, popular: true },
  { slug: 'expert', label: 'Expert', credits: 80, price: 189 },
];
const PLAN = { slug: 'pro_mensuel', label: 'Abonnement Pro', price: 49, credits: 20, discount: 0.15 };
const VAT = 0.20;
const MAX_UNLOCKS = 4;
const WELCOME_CREDITS = 5;
const REFERRAL = { referee: 5, referrer: 10 };
const LOYALTY = { every: 50, bonus: 3 }; // 3 crédits offerts tous les 50 crédits dépensés
const REFUND_WINDOW_H = 72;
const EXCLUSIVE_FACTOR = 3;
const LEAD_STATUSES = [
  { slug: 'a_contacter', label: 'À contacter' },
  { slug: 'contacte', label: 'Contacté' },
  { slug: 'devis_envoye', label: 'Devis envoyé' },
  { slug: 'gagne', label: 'Chantier gagné' },
  { slug: 'perdu', label: 'Perdu' },
];
const REPORT_REASONS = [
  { slug: 'faux_numero', label: 'Numéro ou e-mail faux' },
  { slug: 'injoignable', label: 'Client injoignable après 3 essais' },
  { slug: 'deja_trouve', label: 'Le client avait déjà trouvé' },
  { slug: 'hors_zone', label: 'Chantier hors de ma zone / mal décrit' },
];
const WORKSITE_STEPS = [
  { slug: 'planifie', label: 'Planifié' },
  { slug: 'en_cours', label: 'En cours' },
  { slug: 'termine', label: 'Travaux terminés' },
  { slug: 'receptionne', label: 'Réceptionné' },
];
module.exports = { CATEGORIES, BUDGETS, DELAIS, PACKS, PLAN, VAT, MAX_UNLOCKS, WELCOME_CREDITS, REFERRAL, LOYALTY,
  REFUND_WINDOW_H, EXCLUSIVE_FACTOR, LEAD_STATUSES, REPORT_REASONS, WORKSITE_STEPS };
