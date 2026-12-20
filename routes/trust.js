// Parcours d'inscription « dossier de confiance » des artisans, réalisations, et file de vérification de l'équipe.
const router = require('express').Router();
const path = require('path');
const fs = require('fs');
const { db, CATEGORIES } = require('../db');
const { flash, requireRole, track } = require('../lib/auth');
const { notify } = require('../lib/notify');
const { privateDoc, portfolio, root } = require('../lib/upload');
const trust = require('../lib/trust');
const ai = require('../lib/ai');

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const adminsNotify = text => db.prepare("SELECT id FROM users WHERE role='admin'").all().forEach(a => notify(a.id, { text, link: '/admin/verifications' }));
const STEPS = [
  { n: 1, key: 'entreprise', label: 'Entreprise' },
  { n: 2, key: 'justificatifs', label: 'Kbis, assurances, URSSAF' },
  { n: 3, key: 'certifications', label: 'Certifications' },
  { n: 4, key: 'realisations', label: 'Réalisations' },
];

// ---------- Artisan : dossier ----------
router.get('/artisan/dossier', requireRole('artisan'), (req, res) => {
  const step = Math.min(4, Math.max(1, parseInt(req.query.etape, 10) || 1));
  const p = trust.progress(req.user);
  const checks = {};
  ['kbis', 'decennale', 'rcpro', 'urssaf'].forEach(k => { if (p.docs[k]) checks[k] = trust.autoChecks(req.user, p.docs[k]); });
  p.docs.certifications.forEach(c => { checks['c' + c.id] = trust.autoChecks(req.user, c); });
  const works = db.prepare('SELECT * FROM portfolio WHERE artisan_id = ? ORDER BY position, id DESC').all(req.user.id).map(w => ({ ...w, photos: JSON.parse(w.photos) }));
  res.render('artisan_dossier', { title: 'Mon dossier de confiance', step, STEPS, p, checks, works, KINDS: trust.KINDS, CERT_ISSUERS: trust.CERT_ISSUERS,
    welcome: req.query.bienvenue === '1', rge: req.session.rgeResult || null, URSSAF_CHECK_URL: trust.URSSAF_CHECK_URL });
});

// Actualisation des informations légales (INSEE) et des qualifications RGE (ADEME)
router.post('/artisan/dossier/entreprise', requireRole('artisan'), async (req, res) => {
  const v = req.body;
  const years = parseInt(v.years_experience, 10);
  db.prepare('UPDATE users SET years_experience = ?, employees = COALESCE(?, employees), website = ?, vat_number = ?, iban = ?, company_address = COALESCE(?, company_address) WHERE id = ?')
    .run(isFinite(years) ? Math.min(60, Math.max(0, years)) : null, (v.employees || '').slice(0, 40) || null, (v.website || '').slice(0, 200) || null,
      (v.vat_number || '').replace(/\s/g, '').slice(0, 20) || null, (v.iban || '').replace(/\s/g, '').slice(0, 34) || null, (v.company_address || '').trim().slice(0, 200) || null, req.user.id);
  if (v.refresh) {
    const info = await trust.companyInfo(req.user.siret);
    if (info) {
      db.prepare(`UPDATE users SET siret_status = ?, siret_name = ?, legal_form = ?, naf = ?, company_created = ?, company_address = COALESCE(?, company_address), directors = ?, employees = COALESCE(?, employees) WHERE id = ?`)
        .run(info.active ? 'verifie' : 'echec', info.name, info.legal_form, info.naf, info.created, info.address, JSON.stringify(info.directors), info.employees, req.user.id);
      flash(req, info.active ? 'success' : 'error', info.active ? `Informations INSEE mises à jour : ${info.name}${info.building ? '' : " (attention : le code NAF n'est pas un code du bâtiment)"}.` : "L'INSEE indique que l'établissement est fermé.");
    } else flash(req, 'info', 'Le service INSEE ne répond pas pour le moment : notre équipe vérifiera votre SIRET.');
    const rge = await trust.rgeLookup(req.user.siret);
    req.session.rgeResult = rge === null ? { error: true } : { list: rge };
  } else flash(req, 'success', 'Informations enregistrées.');
  res.redirect('/artisan/dossier?etape=1');
});

// Dépôt d'un justificatif (Kbis, décennale, RC Pro, URSSAF, certification)
router.post('/artisan/dossier/document/:kind', requireRole('artisan'), privateDoc.single('file'), async (req, res) => {
  const kind = req.params.kind;
  const K = trust.KINDS[kind];
  const back = kind === 'certification' ? '/artisan/dossier?etape=3' : `/artisan/dossier?etape=2#${kind}`;
  if (!K) return res.redirect('/artisan/dossier');
  if (!req.file) { flash(req, 'error', 'Ajoutez le document (PDF, JPG ou PNG, 5 Mo maximum).'); return res.redirect(back); }
  const v = req.body;
  const meta = {};
  if (kind === 'decennale') meta.activities = [].concat(v.activities || []).filter(a => CATEGORIES.some(c => c.slug === a));
  if (v.insured_name) meta.insured_name = v.insured_name.trim().slice(0, 120);
  if (kind === 'certification') meta.name = (v.cert_name || '').trim().slice(0, 120);
  const doc = { issuer: (v.issuer || '').trim().slice(0, 120) || null, number: (v.number || '').trim().slice(0, 60) || null,
    issued_on: isDate(v.issued_on) ? v.issued_on : null, expires_on: isDate(v.expires_on) ? v.expires_on : null };

  // Lecture du document par l'IA pour compléter les champs vides
  const read = await ai.readDocument(path.join(root, 'private', req.file.filename), K.label, req.user.id);
  if (read) {
    if (read.is_expected_document === false) meta.ai_warning = "L'IA ne reconnaît pas ce type de document";
    for (const f of ['issuer', 'number', 'issued_on', 'expires_on']) if (!doc[f] && read[f]) doc[f] = f.endsWith('_on') ? (isDate(read[f]) ? read[f] : null) : read[f];
    if (!meta.insured_name && read.insured_name) meta.insured_name = read.insured_name;
    if (kind === 'decennale' && !meta.activities.length && read.activities?.length) meta.activities = read.activities;
    meta.ai = 'lecture automatique';
  }
  const missing = K.needs.filter(f => !doc[f]);
  if (missing.length) {
    fs.unlink(path.join(root, 'private', req.file.filename), () => {});
    const names = { issuer: kind === 'certification' ? 'organisme' : 'assureur', number: kind === 'urssaf' ? 'code de sécurité' : 'numéro', issued_on: "date d'émission", expires_on: 'date de fin de validité' };
    flash(req, 'error', `Complétez : ${missing.map(f => names[f]).join(', ')}.`);
    return res.redirect(back);
  }
  let status = 'en_attente', method = null, note = null;
  if (kind === 'urssaf') {
    const r = await trust.urssafVerify(doc.number);
    if (r.status === 'invalide') { fs.unlink(path.join(root, 'private', req.file.filename), () => {}); flash(req, 'error', r.message); return res.redirect(back); }
    if (r.status === 'validee' || r.status === 'refusee') { status = r.status; method = 'api_urssaf'; note = r.status === 'refusee' ? "Code de sécurité non reconnu par l'URSSAF" : null; }
  }
  if (kind === 'certification' && /RGE|Qualit'EnR|Qualifelec|Eco Artisan|performance/i.test(doc.issuer || '')) {
    const list = await trust.rgeLookup(req.user.siret);
    if (list) meta.rge_api = { found: list.map(x => x.qualification).slice(0, 3).join(', ') || null };
  }
  if (kind !== 'certification') db.prepare("UPDATE documents SET status = 'remplacee' WHERE artisan_id = ? AND kind = ? AND status != 'remplacee'").run(req.user.id, kind);
  db.prepare(`INSERT INTO documents (artisan_id, kind, file, status, issuer, number, issued_on, expires_on, meta, check_method, check_note, checked_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?, CASE WHEN ? IS NULL THEN NULL ELSE datetime('now') END)`)
    .run(req.user.id, kind, req.file.filename, status, doc.issuer, doc.number, doc.issued_on, doc.expires_on, JSON.stringify(meta), method, note, method);
  trust.syncUser(req.user.id);
  if (status === 'en_attente') adminsNotify(`${K.short} à vérifier : ${req.user.company}`);
  track(req, 'document_envoye', { kind });
  flash(req, status === 'refusee' ? 'error' : 'success', status === 'validee' ? `${K.short} vérifié automatiquement ✓` : status === 'refusee' ? `${K.short} refusé : ${note}.` : `${K.short} envoyé : vérification par notre équipe sous 48 h ouvrées.${read ? ' Champs complétés automatiquement : relisez-les.' : ''}`);
  res.redirect(back);
});

router.post('/artisan/dossier/document/:id/supprimer', requireRole('artisan'), (req, res) => {
  db.prepare("UPDATE documents SET status = 'remplacee' WHERE id = ? AND artisan_id = ? AND kind = 'certification'").run(req.params.id, req.user.id);
  trust.syncUser(req.user.id);
  res.redirect('/artisan/dossier?etape=3');
});

// Fichier privé : visible par l'artisan propriétaire et par l'équipe
router.get('/dossier/fichier/:id', requireRole('artisan', 'admin'), (req, res) => {
  const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!d || !d.file || (req.user.role !== 'admin' && d.artisan_id !== req.user.id)) return res.status(404).render('error', { title: 'Introuvable', message: 'Document introuvable.' });
  res.set('Cache-Control', 'private, no-store').sendFile(path.join(root, 'private', path.basename(d.file)));
});

// ---------- Artisan : réalisations (photos de chantiers) ----------
router.get('/artisan/realisations', requireRole('artisan'), (req, res) => res.redirect('/artisan/dossier?etape=4'));
router.post('/artisan/realisations', requireRole('artisan'), portfolio.fields([{ name: 'photos', maxCount: 8 }, { name: 'before', maxCount: 1 }]), (req, res) => {
  const files = (req.files?.photos || []).map(f => f.filename);
  const before = req.files?.before?.[0]?.filename || null;
  const v = req.body;
  if (!files.length || !(v.title || '').trim()) {
    [...files, before].filter(Boolean).forEach(f => fs.unlink(path.join(root, 'photos', f), () => {}));
    flash(req, 'error', 'Ajoutez un titre et au moins une photo du chantier terminé.');
    return res.redirect('/artisan/dossier?etape=4');
  }
  const year = parseInt(v.year, 10);
  db.prepare('INSERT INTO portfolio (artisan_id, title, category, city, year, budget, description, photos, before_photo) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(req.user.id, v.title.trim().slice(0, 120), CATEGORIES.some(c => c.slug === v.category) ? v.category : null, (v.city || '').trim().slice(0, 80) || null,
      year >= 1980 && year <= 2100 ? year : null, (v.budget || '').slice(0, 40) || null, (v.description || '').trim().slice(0, 800) || null, JSON.stringify(files), before);
  track(req, 'realisation_ajoutee', { photos: files.length });
  flash(req, 'success', 'Réalisation ajoutée à votre page publique.');
  res.redirect('/artisan/dossier?etape=4');
});
router.post('/artisan/realisations/:id/supprimer', requireRole('artisan'), (req, res) => {
  const w = db.prepare('SELECT * FROM portfolio WHERE id = ? AND artisan_id = ?').get(req.params.id, req.user.id);
  if (w) {
    db.prepare('DELETE FROM portfolio WHERE id = ?').run(w.id);
    [...JSON.parse(w.photos), w.before_photo].filter(f => f && !/^demo:/.test(f)).forEach(f => fs.unlink(path.join(root, 'photos', path.basename(f)), () => {}));
  }
  res.redirect('/artisan/dossier?etape=4');
});

// ---------- Équipe : file de vérification ----------
router.get('/admin/verifications', requireRole('admin'), (req, res) => {
  const pending = db.prepare(`SELECT d.*, u.company, u.siret, u.siret_name, u.siret_status, u.trades, u.first_name, u.last_name FROM documents d JOIN users u ON u.id = d.artisan_id
    WHERE d.status = 'en_attente' ORDER BY d.created_at`).all().map(trust.parse);
  pending.forEach(d => { d.checks = trust.autoChecks(d, d); });
  const expiring = db.prepare(`SELECT d.*, u.company FROM documents d JOIN users u ON u.id = d.artisan_id WHERE d.status = 'validee' ORDER BY d.artisan_id`).all().map(trust.parse)
    .filter(d => d.valid_until && d.valid_until <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10));
  const artisans = db.prepare("SELECT * FROM users WHERE role='artisan' ORDER BY created_at DESC").all().map(a => ({ ...a, prog: trust.progress(a) }));
  res.render('admin/verifications', { title: 'Vérification des justificatifs', pending, expiring, artisans, KINDS: trust.KINDS, URSSAF_CHECK_URL: trust.URSSAF_CHECK_URL });
});
router.post('/admin/document/:id', requireRole('admin'), (req, res) => {
  const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!d) return res.redirect('/admin/verifications');
  const ok = req.body.decision === 'ok';
  const methods = ['controle_visuel', 'appel_assureur', 'service_urssaf', 'annuaire_rge', 'infogreffe'];
  const method = methods.includes(req.body.method) ? req.body.method : 'controle_visuel';
  const note = (req.body.note || '').trim().slice(0, 300) || null;
  if (!ok && !note) { flash(req, 'error', 'Indiquez le motif du refus : il est envoyé à l’artisan.'); return res.redirect('/admin/verifications'); }
  db.prepare("UPDATE documents SET status = ?, check_method = ?, check_note = ?, checked_at = datetime('now') WHERE id = ?").run(ok ? 'validee' : 'refusee', method, note, d.id);
  trust.syncUser(d.artisan_id);
  const K = trust.KINDS[d.kind];
  notify(d.artisan_id, { text: ok ? `✓ ${K.short} validé.` : `${K.short} refusé : ${note}`, link: '/artisan/dossier',
    email: { subject: ok ? `${K.short} validé` : `${K.short} à renvoyer`, body: ok ? `Votre document « ${K.label} » a été vérifié. Le badge correspondant est affiché sur votre profil.` : `Votre document « ${K.label} » n'a pas pu être validé : ${note}\nMerci d'envoyer un nouveau document depuis votre dossier.` } });
  if (ok && trust.verifiedBadge(d.artisan_id)) notify(d.artisan_id, { text: '🏅 Dossier complet : le badge « Dossier vérifié » est affiché sur votre profil.', link: `/artisans/${d.artisan_id}` });
  flash(req, 'success', ok ? 'Document validé.' : 'Document refusé, l’artisan est prévenu.');
  res.redirect('/admin/verifications');
});
router.post('/admin/verifications/relances', requireRole('admin'), (req, res) => {
  const r = trust.sweepExpiries();
  flash(req, 'success', `${r.expired} document(s) expiré(s), ${r.reminded} relance(s) envoyée(s).`);
  res.redirect('/admin/verifications');
});
module.exports = router;
