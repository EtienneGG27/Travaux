// Photos libres de droits (licence Unsplash : usage gratuit, commercial compris, sans obligation de crédit).
// On les crédite quand même, sur la page /credits-photos. Elles sont servies par le CDN d'Unsplash
// (lien direct, pratique recommandée par Unsplash). À remplacer par vos propres photos de chantiers.
const BASE = 'https://images.unsplash.com/';
const PHOTOS = {
  ciseau:     { src: 'photo-1497219055242-93359eeed651', id: '3cIvvzjE6Lk', by: 'Dominik Scythe', user: 'drscythe', alt: "Mains d'un artisan travaillant le bois au ciseau" },
  lamelleuse: { src: 'photo-1544164560-adac3045edb2', id: 'oQQEXoG8Oqc', by: 'Janosch Lino', user: 'janoschlino', alt: 'Menuisier rainurant une planche à la lamelleuse' },
  chaise:     { src: 'photo-1631396326646-c06a935ff3a6', id: 'DAd_Wn6Mj78', by: 'Bailey Alexander', user: 'baileyal3xander', alt: 'Artisan restaurant une chaise dans son atelier' },
  atelier:    { src: 'photo-1620388639854-6e23776162f0', id: 'iEW3iKU9geI', by: 'Pickawood', user: 'pickawood', alt: 'Menuisier dans un atelier de fabrication' },
  machine:    { src: 'photo-1787422429898-709636d27d1a', id: 'ugrtIG4VNAg', by: 'PJ Wallace', user: 'pjdoesvideo', alt: 'Ouvrier sur une machine à bois' },
  enduit:     { src: 'photo-1768839725085-829e6ac7ac26', id: 'Re1O5byZ8bY', by: 'Sasun Bughdaryan', user: 'sasun1990', alt: "Mains appliquant un enduit au mur avec des truelles" },
  carreleur:  { src: 'photo-1731168273756-e02cae42265b', id: '6dnuVViEiR8', by: 'Renovations Certified', user: 'renovationscertified', alt: 'Carreleur découpant un carreau à la meuleuse' },
  rouleau:    { src: 'photo-1599619585752-c3edb42a414c', id: 'eQ-8iUrb07g', by: 'Karl Solano', user: 'karlsolano', alt: 'Rouleau de peinture dans un bac de peinture blanche' },
  toit:       { src: 'photo-1745478433539-90d9a2e8579e', id: 'h8IxOnG6Sm4', by: 'Clément Proust', user: 'clementproust', alt: 'Toiture en cours de pose de tuiles' },
  couvreur:   { src: 'photo-1726589004565-bedfba94d3a2', id: 'G2J41LRaKkE', by: 'Christer Lässman', user: 'lassman', alt: 'Couvreur au travail sur un toit avec échafaudage' },
  extension:  { src: 'photo-1739479114117-9aee41a95bf9', id: 'H6eYPl9JcrU', by: 'Brett Jordan', user: 'brett_jordan', alt: "Chantier d'extension d'une maison" },
  outils:     { src: 'photo-1671040690726-b78261eff126', id: '2Qlj2Gaft7w', by: 'Anton Savinov', user: 'tonchik', alt: "Outils suspendus au mur d'un atelier" },
  sdb:        { src: 'photo-1584622650111-993a426fbf0a', id: 'g51F6-WYzyU', by: 'Lotus Design N Print', user: 'lotusdnp', alt: 'Salle de bains rénovée avec douche et meuble vasque' },
  sdb2:       { src: 'photo-1763485955497-f5ef5d178698', id: '6YEMkA-2ji8', by: 'Peter Muniz', user: 'petepxl', alt: "Salle de bains moderne avec double vasque et douche à l'italienne" },
  cuisine:    { src: 'photo-1682888813789-c39fe30921e2', id: '2M3QePaxX6E', by: 'Zac Gudakov', user: 'zacgudakov', alt: 'Grande cuisine rénovée avec îlot central' },
  maison:     { src: 'photo-1696846911635-83b97e53fb65', id: 'ujfcn8vQpUY', by: 'Tile Merchant Ireland', user: 'tilemerchant', alt: 'Maison avec jardin et terrasse couverte' },
};
// Photo d'illustration par métier (au plus proche ; certaines sont des réalisations plutôt que le geste)
const CAT_PHOTO = {
  plomberie: 'sdb', electricite: 'outils', peinture: 'rouleau', maconnerie: 'enduit', menuiserie: 'lamelleuse', toiture: 'toit',
  carrelage: 'carreleur', chauffage: 'sdb2', isolation: 'couvreur', renovation: 'extension', jardin: 'maison', serrurerie: 'atelier',
};
const url = (key, w = 1200, h) => {
  const p = PHOTOS[key] || PHOTOS[CAT_PHOTO[key]] || PHOTOS.ciseau;
  return `${BASE}${p.src}?auto=format&fit=crop&w=${w}${h ? `&h=${h}` : ''}&q=70`;
};
const photo = (key) => PHOTOS[key] || PHOTOS[CAT_PHOTO[key]] || PHOTOS.ciseau;
// Balise <img> responsive, chargée paresseusement sauf demande contraire
function img(key, { w = 1200, ratio, cls = '', eager = false, sizes = '100vw' } = {}) {
  const p = photo(key);
  const h = ratio ? Math.round(w / ratio) : undefined;
  const set = [480, 800, 1200, 1600].filter(x => x <= w * 1.4).map(x => `${url(key, x, ratio ? Math.round(x / ratio) : undefined)} ${x}w`).join(', ');
  return `<img class="${cls}" src="${url(key, w, h)}" srcset="${set}" sizes="${sizes}" alt="${p.alt.replace(/"/g, '&quot;')}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" referrerpolicy="no-referrer" onerror="this.classList.add('img-ko')">`;
}
module.exports = { PHOTOS, CAT_PHOTO, photoUrl: url, photo, img };
