// Distance à vol d'oiseau (formule de haversine), en km.
function distanceKm(a, b) {
  if ([a?.lat, a?.lng, b?.lat, b?.lng].some(v => v == null)) return null;
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const list = s => (s || '').split(',').filter(Boolean);
// Un projet est dans la zone d'un artisan s'il est dans son rayon (si les deux ont des coordonnées),
// sinon s'il est dans l'un de ses départements.
function inZone(artisan, project) {
  const d = distanceKm(artisan, project);
  if (d != null) return d <= (artisan.radius_km || 30) || list(artisan.departments).includes(project.department);
  return list(artisan.departments).includes(project.department);
}
function matches(artisan, project) { return list(artisan.trades).includes(project.category) && inZone(artisan, project); }
module.exports = { distanceKm, inZone, matches, list };
