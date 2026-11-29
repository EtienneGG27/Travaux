// Vérification d'un SIRET : clé de Luhn (hors ligne) puis API publique « Recherche d'entreprises » (sans clé).
function luhn(num) {
  let sum = 0;
  for (let i = 0; i < num.length; i++) {
    let d = +num[num.length - 1 - i];
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}
function isValidSiret(s) {
  const n = String(s || '').replace(/\s/g, '');
  if (!/^\d{14}$/.test(n)) return false;
  if (n.startsWith('356000000')) return true; // La Poste : règle particulière
  return luhn(n);
}
function format(s) { const n = s.replace(/\s/g, ''); return `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 9)} ${n.slice(9)}`; }

// Renvoie { status: 'verifie' | 'echec' | 'non_verifie', name }
async function lookup(siret) {
  const n = String(siret).replace(/\s/g, '');
  if (process.env.SIRENE_OFFLINE === '1') return { status: 'non_verifie' };
  try {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 4000);
    const r = await fetch(`https://recherche-entreprises.api.gouv.fr/search?q=${n}&per_page=1`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!r.ok) return { status: 'non_verifie' };
    const j = await r.json();
    const hit = (j.results || []).find(e => e.siege?.siret === n || (e.matching_etablissements || []).some(m => m.siret === n));
    if (!hit) return { status: 'echec' };
    if (hit.etat_administratif && hit.etat_administratif !== 'A') return { status: 'echec', name: hit.nom_complet };
    return { status: 'verifie', name: hit.nom_complet };
  } catch (e) { return { status: 'non_verifie' }; } // API injoignable : vérification à refaire par l'admin
}
module.exports = { isValidSiret, format, lookup, luhn };
