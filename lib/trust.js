// Dossier de confiance des artisans : justificatifs, contrôles automatiques et relances d'expiration.
//
// Ce qui peut être vérifié automatiquement (sources publiques) :
//  - existence et activité de l'entreprise, forme juridique, code NAF, date de création, dirigeants :
//    API Recherche d'entreprises (sans clé) ;
//  - qualifications RGE : API ADEME « Liste des entreprises RGE » (sans clé, 10 appels/s) ;
//  - attestation de vigilance URSSAF : API URSSAF de vérification des codes de sécurité (identifiants
//    OAuth à demander sur le portail API de l'URSSAF) ; sans identifiants, l'équipe vérifie le code
//    sur le service en ligne public.
// Ce qui ne peut pas l'être : il n'existe pas de registre public des assurances décennales.
// On contrôle donc la cohérence de l'attestation (raison sociale, SIRET, activités couvertes, dates),
// éventuellement lue par l'IA, puis l'équipe confirme auprès de l'assureur si un doute subsiste.
const { db } = require('../db');
const { notify } = require('./notify');

const KINDS = {
  kbis: { label: 'Extrait Kbis (ou extrait du RNE / avis de situation INSEE)', short: 'Kbis', required: true, maxAgeDays: 90, needs: ['issued_on'],
    hint: 'Daté de moins de 3 mois. Gratuit sur infogreffe.fr ou monidenum.fr pour les entreprises, ou extrait du Registre national des entreprises.' },
  decennale: { label: "Attestation d'assurance décennale", short: 'Décennale', required: true, needs: ['issuer', 'number', 'expires_on'],
    hint: "Obligatoire pour les travaux de construction. Vérifiez que les activités listées couvrent bien vos métiers." },
  rcpro: { label: 'Assurance responsabilité civile professionnelle', short: 'RC Pro', required: false, needs: ['issuer', 'expires_on'],
    hint: 'Recommandée : couvre les dommages causés pendant le chantier.' },
  urssaf: { label: 'Attestation de vigilance URSSAF', short: 'URSSAF', required: true, maxAgeDays: 183, needs: ['issued_on', 'number'],
    hint: "À télécharger sur urssaf.fr (rubrique attestations). Elle est valable 6 mois. Le code de sécurité figure sur l'attestation." },
  certification: { label: 'Certification ou qualification', short: 'Certification', required: false, multiple: true, needs: ['issuer'],
    hint: 'RGE (Qualibat, Qualit’EnR, Qualifelec, Eco Artisan…), Qualibat, Handibat, label… Joignez le certificat.' },
};
const CERT_ISSUERS = ['Qualibat (RGE)', 'Qualibat', "Qualit'EnR (QualiPAC, QualiSol, QualiBois)", 'Qualifelec', 'Eco Artisan (CAPEB)', 'Pros de la performance énergétique (FFB)', 'Handibat', 'Certibat', 'Autre'];
const URSSAF_CHECK_URL = 'https://entreprendre.service-public.gouv.fr/vosdroits/R62158';
const BUILDING_NAF = /^(41|42|43)\./; // Construction de bâtiments, génie civil, travaux de construction spécialisés

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

// Date limite de validité d'un document (date de fin pour les assurances, date + durée pour Kbis / URSSAF)
function validUntil(doc) {
  const k = KINDS[doc.kind];
  if (doc.expires_on) return doc.expires_on;
  if (k?.maxAgeDays && doc.issued_on) return addDays(doc.issued_on, k.maxAgeDays);
  return null;
}
function parse(doc) { return doc && { ...doc, meta: JSON.parse(doc.meta || '{}'), valid_until: validUntil(doc) }; }

function docsFor(artisanId) {
  const rows = db.prepare('SELECT * FROM documents WHERE artisan_id = ? ORDER BY id DESC').all(artisanId).map(parse);
  const latest = {};
  rows.forEach(d => { if (d.kind !== 'certification' && !latest[d.kind]) latest[d.kind] = d; });
  latest.certifications = rows.filter(d => d.kind === 'certification' && d.status !== 'remplacee');
  return latest;
}

// Contrôles de cohérence automatiques (avant l'examen par l'équipe)
function autoChecks(artisan, doc) {
  const out = [];
  const until = validUntil(doc);
  if (until) out.push(until >= today() ? { ok: true, text: `Valide jusqu'au ${until}` } : { ok: false, text: `Expiré depuis le ${until}` });
  if (doc.kind === 'kbis' && doc.issued_on) {
    const days = (Date.now() - new Date(doc.issued_on)) / 864e5;
    out.push(days <= 90 ? { ok: true, text: 'Daté de moins de 3 mois' } : { ok: false, text: 'Daté de plus de 3 mois : demandez un extrait récent' });
  }
  if (doc.kind === 'decennale') {
    const covered = (doc.meta.activities || []);
    const trades = (artisan.trades || '').split(',').filter(Boolean);
    const missing = trades.filter(t => !covered.includes(t));
    if (covered.length) out.push(missing.length ? { ok: false, text: `Métiers déclarés non couverts : ${missing.join(', ')}` } : { ok: true, text: 'Toutes les activités déclarées sont couvertes' });
    else out.push({ ok: false, text: 'Activités couvertes non renseignées' });
    if (doc.meta.insured_name && artisan.siret_name) {
      const norm = s => s.normalize('NFD').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      out.push(norm(doc.meta.insured_name).includes(norm(artisan.siret_name)) || norm(artisan.siret_name).includes(norm(doc.meta.insured_name))
        ? { ok: true, text: 'Assuré = raison sociale INSEE' } : { ok: false, text: `Nom de l'assuré (${doc.meta.insured_name}) différent de la raison sociale (${artisan.siret_name})` });
    }
    if (doc.meta.ai) out.push({ ok: true, text: `Champs pré-remplis par l'IA à partir du document (${doc.meta.ai})` });
  }
  if (doc.kind === 'urssaf') {
    if (doc.check_method === 'api_urssaf') out.push({ ok: doc.status === 'validee', text: `Code de sécurité ${doc.status === 'validee' ? 'confirmé' : 'non reconnu'} par l'API URSSAF` });
    else if (doc.number) out.push({ ok: null, text: 'Code de sécurité à contrôler sur le service URSSAF', link: URSSAF_CHECK_URL });
  }
  if (doc.kind === 'certification' && doc.meta.rge_api) out.push({ ok: !!doc.meta.rge_api.found, text: doc.meta.rge_api.found ? `Trouvé dans l'annuaire RGE de l'ADEME : ${doc.meta.rge_api.found}` : "Absent de l'annuaire RGE de l'ADEME" });
  return out;
}

// Reporte l'état des documents sur les colonnes utilisées par les badges publics
function syncUser(artisanId) {
  const d = docsFor(artisanId);
  const dec = d.decennale;
  const insurance = !dec ? 'absente' : dec.status === 'validee' ? (dec.valid_until && dec.valid_until < today() ? 'refusee' : 'validee') : dec.status === 'refusee' || dec.status === 'expiree' ? 'refusee' : 'en_attente';
  db.prepare('UPDATE users SET insurance_status = ?, insurance_expires = ?, insurance_file = COALESCE(?, insurance_file) WHERE id = ?')
    .run(insurance, dec?.expires_on || null, dec?.file || null, artisanId);
  const rge = d.certifications.filter(c => /RGE|Qualit'EnR|Qualifelec|Eco Artisan|performance/i.test(c.issuer || ''));
  if (rge.length) {
    const st = rge.some(c => c.status === 'validee' && (!c.valid_until || c.valid_until >= today())) ? 'validee' : rge.some(c => c.status === 'en_attente') ? 'en_attente' : 'refusee';
    db.prepare('UPDATE users SET rge = 1, rge_status = ? WHERE id = ?').run(st, artisanId);
  }
}

// Score et étapes du parcours d'inscription
function progress(artisan) {
  const d = docsFor(artisan.id);
  const pf = db.prepare('SELECT COUNT(*) n FROM portfolio WHERE artisan_id = ?').get(artisan.id).n;
  const ok = doc => doc && ['validee', 'en_attente'].includes(doc.status) && (!doc.valid_until || doc.valid_until >= today());
  const steps = [
    { key: 'entreprise', label: 'Entreprise vérifiée (SIRET, INSEE)', done: artisan.siret_status === 'verifie', weight: 20, link: '/artisan/dossier#entreprise' },
    { key: 'kbis', label: 'Extrait Kbis de moins de 3 mois', done: ok(d.kbis), weight: 15, link: '/artisan/dossier#kbis' },
    { key: 'decennale', label: 'Assurance décennale', done: ok(d.decennale), weight: 25, link: '/artisan/dossier#decennale' },
    { key: 'urssaf', label: 'Attestation de vigilance URSSAF', done: ok(d.urssaf), weight: 15, link: '/artisan/dossier#urssaf' },
    { key: 'certifications', label: 'Certifications (RGE, Qualibat…)', done: d.certifications.length > 0, weight: 5, link: '/artisan/dossier#certifications', optional: true },
    { key: 'realisations', label: 'Au moins 3 photos de réalisations', done: pf >= 3, weight: 15, link: '/artisan/realisations' },
    { key: 'telephone', label: 'Téléphone vérifié', done: !!artisan.phone_verified, weight: 5, link: '/verification-telephone' },
  ];
  const score = steps.reduce((s, x) => s + (x.done ? x.weight : 0), 0);
  const validated = ['kbis', 'decennale', 'urssaf'].filter(k => d[k]?.status === 'validee' && (!d[k].valid_until || d[k].valid_until >= today())).length;
  return { steps, score, docs: d, portfolio: pf, complete: validated === 3 && artisan.siret_status === 'verifie' };
}

// Badge « Dossier vérifié » : entreprise + Kbis + décennale + URSSAF validés et à jour
function verifiedBadge(artisanId) {
  const a = db.prepare('SELECT * FROM users WHERE id = ?').get(artisanId);
  return a ? progress(a).complete : false;
}

// Passe quotidienne : expiration des documents et relances à J-30 et J-7
function sweepExpiries() {
  const rows = db.prepare("SELECT d.*, u.company FROM documents d JOIN users u ON u.id = d.artisan_id WHERE d.status IN ('validee','en_attente')").all();
  let expired = 0, reminded = 0;
  rows.forEach(r => {
    const until = validUntil(r);
    if (!until) return;
    const days = Math.round((new Date(until) - new Date(today())) / 864e5);
    const label = KINDS[r.kind]?.short || r.kind;
    if (days < 0) {
      db.prepare("UPDATE documents SET status = 'expiree' WHERE id = ?").run(r.id);
      notify(r.artisan_id, { text: `⚠️ Votre document « ${label} » a expiré : le badge correspondant est retiré. Envoyez-en un nouveau.`, link: '/artisan/dossier',
        email: { subject: `${label} expiré`, body: `Bonjour,\n\nVotre document « ${label} » a expiré le ${until}. Les particuliers ne voient plus le badge correspondant sur votre profil.\nEnvoyez la nouvelle version depuis votre dossier.` } });
      syncUser(r.artisan_id); expired++;
    } else for (const step of [30, 7]) {
      const tag = `J-${step}`;
      if (days <= step && !(r.reminded || '').includes(tag)) {
        db.prepare("UPDATE documents SET reminded = COALESCE(reminded,'') || ? WHERE id = ?").run(tag + ' ', r.id);
        notify(r.artisan_id, { text: `Votre document « ${label} » expire dans ${days} jour(s). Pensez à envoyer la nouvelle version.`, link: '/artisan/dossier',
          email: { subject: `${label} : expiration le ${until}`, body: `Bonjour,\n\nVotre document « ${label} » expire le ${until}. Pour garder votre badge, envoyez la nouvelle version depuis votre dossier.` } });
        reminded++; break;
      }
    }
  });
  return { expired, reminded };
}

// ---------- Sources externes ----------
async function getJson(url, opts = {}) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), opts.timeout || 5000);
  try { const r = await fetch(url, { ...opts, signal: ctrl.signal }); return r.ok ? await r.json() : null; }
  catch { return null; } finally { clearTimeout(t); }
}

// Informations légales de l'entreprise (API Recherche d'entreprises, sans clé)
async function companyInfo(siret) {
  const n = String(siret || '').replace(/\s/g, '');
  if (process.env.SIRENE_OFFLINE === '1') return null;
  const j = await getJson(`https://recherche-entreprises.api.gouv.fr/search?q=${n}&per_page=1`);
  const e = (j?.results || [])[0];
  if (!e) return null;
  const etab = e.siege?.siret === n ? e.siege : (e.matching_etablissements || []).find(m => m.siret === n) || e.siege || {};
  return {
    name: e.nom_complet, active: e.etat_administratif === 'A', legal_form: e.nature_juridique || null,
    naf: e.activite_principale || etab.activite_principale || null, created: e.date_creation || null,
    address: etab.adresse || null, employees: e.tranche_effectif_salarie || null,
    directors: (e.dirigeants || []).slice(0, 4).map(d => [d.prenoms, d.nom].filter(Boolean).join(' ') || d.denomination).filter(Boolean),
    building: BUILDING_NAF.test(e.activite_principale || ''),
  };
}

// Qualifications RGE (API ADEME, sans clé)
async function rgeLookup(siret) {
  const n = String(siret || '').replace(/\s/g, '');
  if (process.env.SIRENE_OFFLINE === '1') return null;
  const j = await getJson(`https://data.ademe.fr/data-fair/api/v1/datasets/liste-des-entreprises-rge-2/lines?size=50&qs=siret:%22${n}%22`);
  if (!j) return null;
  return (j.results || []).map(r => ({
    qualification: r.nom_qualification || r.nom_certificat || r.code_qualification || 'Qualification RGE',
    domaine: r.domaine || r.meta_domaine || null, organisme: r.organisme || null, fin: r.date_fin || null,
  }));
}

// Vérification d'une attestation URSSAF par son code de sécurité (API URSSAF, OAuth2 client credentials).
// Variables : URSSAF_CLIENT_ID, URSSAF_CLIENT_SECRET, et si besoin URSSAF_API_BASE / URSSAF_TOKEN_URL
// (à confirmer sur le portail API de l'URSSAF au moment de l'abonnement).
async function urssafVerify(code) {
  const c = String(code || '').replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z0-9]{10,20}$/.test(c)) return { status: 'invalide', message: 'Le code de sécurité comporte 15 caractères (lettres et chiffres).' };
  if (!process.env.URSSAF_CLIENT_ID || !process.env.URSSAF_CLIENT_SECRET) return { status: 'manuel', url: URSSAF_CHECK_URL };
  const tokenUrl = process.env.URSSAF_TOKEN_URL || 'https://api.urssaf.fr/api/oauth/v1/token';
  const tok = await getJson(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: process.env.URSSAF_CLIENT_ID, client_secret: process.env.URSSAF_CLIENT_SECRET, scope: 'attn.codes_securite' }) });
  if (!tok?.access_token) return { status: 'manuel', url: URSSAF_CHECK_URL, message: "Connexion à l'API URSSAF impossible" };
  const base = process.env.URSSAF_API_BASE || 'https://api.urssaf.fr/attn/verification/v1';
  const r = await getJson(`${base}/codes_securite/verifier?codeSecurite=${c}`, { headers: { authorization: `Bearer ${tok.access_token}` } });
  if (!r) return { status: 'manuel', url: URSSAF_CHECK_URL, message: "Réponse de l'API URSSAF illisible" };
  const valid = r.valide ?? r.estValide ?? r.valid ?? (r.statut ? /valide/i.test(r.statut) : false);
  return { status: valid ? 'validee' : 'refusee', raw: r };
}

module.exports = { KINDS, CERT_ISSUERS, URSSAF_CHECK_URL, docsFor, autoChecks, syncUser, progress, verifiedBadge, sweepExpiries, validUntil, parse,
  companyInfo, rgeLookup, urssafVerify, today };
