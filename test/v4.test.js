// Tests des fonctions v0.4 : dossier de confiance, IA (moteur de règles), tarification à l'ampleur, Atelier pro.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { start, stop, Client, db } = require('./helpers');
const trust = require('../lib/trust');
const pricing = require('../lib/pricing');
const settings = require('../lib/settings');
const { estimateByRules } = require('../lib/referentiel');
const { ciiXml } = require('../lib/facturx');
const pro = require('../lib/pro');

before(start);
after(stop);

const user = email => db.prepare('SELECT * FROM users WHERE email = ?').get(email);
const PDF = () => new Blob(['%PDF-1.4\n%test\n'], { type: 'application/pdf' });

test('nouvelles pages : estimateur public, plan 2D, Atelier pro réservé aux artisans', async () => {
  const c = new Client();
  for (const u of ['/estimer', '/outils/plan', '/estimer?categorie=plomberie']) assert.strictEqual((await c.get(u)).status, 200, u);
  assert.strictEqual((await c.get('/pro')).location, '/connexion');
  const a = new Client(); await a.login('artisan@batimatch.test');
  for (const u of ['/pro', '/pro/devis', '/pro/factures', '/pro/courriels', '/pro/catalogue', '/pro/clients', '/artisan/dossier', '/artisan/dossier?etape=2', '/artisan/dossier?etape=4']) {
    assert.strictEqual((await a.get(u)).status, 200, u);
  }
  const ad = new Client(); await ad.login('admin@batimatch.test');
  for (const u of ['/admin/verifications', '/admin/tarification', '/admin/acquisition']) assert.strictEqual((await ad.get(u)).status, 200, u);
});

test('estimation par règles : fourchette cohérente et ajustée à la région', () => {
  const lyon = estimateByRules({ category: 'plomberie', item: 'chauffe-eau', qty: 1, answers: {}, department: '69' });
  const paris = estimateByRules({ category: 'plomberie', item: 'chauffe-eau', qty: 1, answers: {}, department: '75' });
  assert.ok(lyon.low > 0 && lyon.high > lyon.low);
  assert.ok(paris.high > lyon.high, 'Paris plus cher que Lyon');
});

test('API estimation : JSON avec jeton CSRF, refus sans jeton', async () => {
  const c = new Client(); await c.get('/estimer');
  const body = JSON.stringify({ category: 'peinture', item: 'murs-plafonds', qty: 30, postal_code: '33000' });
  const bad = await c.req('POST', '/api/ia/estimation', null, { headers: { 'content-type': 'application/json' } });
  assert.strictEqual(bad.status, 403);
  const r = await c.req('POST', '/api/ia/estimation', null, { headers: { 'content-type': 'application/json', 'x-csrf-token': c.csrf }, body });
  assert.strictEqual(r.status, 200);
  const j = JSON.parse(r.text);
  assert.strictEqual(j.source, 'regles', 'sans clé API, le moteur de règles répond');
  assert.ok(j.low > 0 && j.high > j.low);
});

test('dossier artisan : un justificatif incomplet est refusé, un complet part en vérification puis est validé', async () => {
  const lea = user('lea@batimatch.test');
  const a = new Client(); await a.login('lea@batimatch.test');
  await a.get('/artisan/dossier?etape=2');
  const incomplete = new FormData(); incomplete.append('file', PDF(), 'decennale.pdf'); incomplete.append('issuer', 'SMABTP Test');
  await a.req('POST', `/artisan/dossier/document/decennale?_csrf=${a.csrf}`, incomplete);
  const before = db.prepare("SELECT COUNT(*) n FROM documents WHERE artisan_id = ? AND kind='decennale' AND issuer='SMABTP Test'").get(lea.id).n;
  assert.strictEqual(before, 0, 'pas de numéro ni de date : refusé');

  const fd = new FormData();
  Object.entries({ issuer: 'SMABTP Test', number: 'DEC-2026-42', expires_on: '2027-12-31', activities: 'electricite' }).forEach(([k, v]) => fd.append(k, v));
  fd.append('file', PDF(), 'decennale.pdf');
  await a.req('POST', `/artisan/dossier/document/decennale?_csrf=${a.csrf}`, fd);
  const doc = db.prepare("SELECT * FROM documents WHERE artisan_id = ? AND kind='decennale' AND status != 'remplacee' ORDER BY id DESC").get(lea.id);
  assert.strictEqual(doc.issuer, 'SMABTP Test');
  assert.strictEqual(doc.status, 'en_attente');

  const ad = new Client(); await ad.login('admin@batimatch.test');
  await ad.get('/admin/verifications');
  await ad.post(`/admin/document/${doc.id}`, { decision: 'refus', method: 'appel_assureur' });
  assert.notStrictEqual(db.prepare('SELECT status FROM documents WHERE id = ?').get(doc.id).status, 'refusee', 'un refus exige un motif');
  await ad.post(`/admin/document/${doc.id}`, { decision: 'ok', method: 'appel_assureur', note: 'Confirmé par téléphone' });
  assert.strictEqual(db.prepare('SELECT status FROM documents WHERE id = ?').get(doc.id).status, 'validee');
  assert.strictEqual(user('lea@batimatch.test').insurance_status, 'validee');
});

test('badge « Dossier vérifié » : Marc oui, Yanis non (Kbis refusé)', () => {
  assert.strictEqual(trust.verifiedBadge(user('artisan@batimatch.test').id), true);
  assert.strictEqual(trust.verifiedBadge(user('yanis@batimatch.test').id), false);
});

test('tarification à l\'ampleur : % du montant estimé converti en jetons, borné', () => {
  const cfg = { ...settings.all(), pricing_pct: '1', credit_value_eur: '2.5', pricing_min: '2', pricing_max: '40' };
  assert.strictEqual(pricing.scalePrice({ estimate_low: 8000, estimate_high: 12000 }, cfg).credits, 40);
  assert.strictEqual(pricing.scalePrice({ estimate_low: 100, estimate_high: 200 }, cfg).credits, 2, 'plancher');
  assert.strictEqual(pricing.scalePrice({ estimate_low: 2000, estimate_high: 3000 }, cfg).credits, 10);
  settings.set('pricing_model', 'ampleur');
  try {
    const p = { estimate_low: 4000, estimate_high: 6000, category: 'plomberie', department: '75', lat: 48.85, lng: 2.35 };
    assert.match(pricing.leadPrice(p, null).notes.join(' '), /ampleur/);
  } finally { settings.set('pricing_model', 'budget'); }
});

test('Atelier pro : devis créé, signé par le client sans compte, facture d\'acompte et XML Factur-X', async () => {
  const marc = user('artisan@batimatch.test');
  const client = db.prepare('SELECT * FROM pro_clients WHERE artisan_id = ? ORDER BY id').get(marc.id);
  const a = new Client(); await a.login('artisan@batimatch.test');
  await a.get('/pro/devis/nouveau');
  const r = await a.post('/pro/devis/nouveau', { client_id: client.id, title: 'Pose lavabo', label: 'Pose lavabo', qty: '1', unit: 'u', price: '250', vat: '10', send: '1' });
  assert.match(r.location || '', /\/pro\/devis\/\d+/, 'devis créé');
  const q = db.prepare('SELECT * FROM pro_quotes WHERE id = ?').get(r.location.split('/').pop());
  assert.strictEqual(q.status, 'envoye');
  assert.strictEqual(q.total_ttc, 275);

  const visitor = new Client();
  assert.strictEqual((await visitor.get(`/d/${q.token}`)).status, 200);
  await visitor.post(`/d/${q.token}/signer`, { signed_name: 'Claire Fontaine', agree: '1', signature: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.strictEqual(db.prepare('SELECT status FROM pro_quotes WHERE id = ?').get(q.id).status, 'signe');

  const inv = await a.post(`/pro/devis/${q.id}/facturer`, { kind: 'acompte' });
  assert.match(inv.location || '', /\/pro\/factures\/\d+/);
  const xml = await a.get(`${inv.location}/factur-x.xml`);
  assert.strictEqual(xml.status, 200);
  assert.match(xml.text, /CrossIndustryInvoice/);
  assert.match(xml.text, /<ram:TypeCode>386<\/ram:TypeCode>/, 'code UNTDID 386 pour un acompte');
});

test('numérotation des devis et factures continue par artisan', () => {
  const marc = user('artisan@batimatch.test');
  const n = pro.nextNumber('pro_invoices', 'F', marc.id);
  assert.match(n, new RegExp(`^F${marc.id}-\\d{4}-\\d{4}$`));
  assert.strictEqual(typeof ciiXml, 'function');
});

test('courriels : un e-mail reçu est classé et reçoit une réponse automatique', async () => {
  const marc = user('artisan@batimatch.test');
  db.prepare("UPDATE users SET autoreply_on = 1, autoreply_text = 'Merci, je vous réponds sous 48 h.' WHERE id = ?").run(marc.id);
  const r = await pro.receiveEmail(user('artisan@batimatch.test'), { from: 'nouveau.prospect@example.fr', subject: 'Demande de devis salle de bain', body: 'Bonjour, pouvez-vous me faire un devis pour refaire ma salle de bain ?' });
  assert.ok(r);
  const sent = db.prepare("SELECT * FROM inbox WHERE artisan_id = ? AND direction = 'envoye' AND to_addr = 'nouveau.prospect@example.fr'").get(marc.id);
  assert.ok(sent, 'réponse automatique enregistrée');
  const got = db.prepare("SELECT * FROM inbox WHERE artisan_id = ? AND direction = 'recu' AND from_addr = 'nouveau.prospect@example.fr'").get(marc.id);
  assert.strictEqual(got.category, 'demande_devis');
});

test('suivi des sources : un lien ?utm_source=tiktok est enregistré sur le nouveau projet', async () => {
  const c = new Client(); await c.get('/?utm_source=tiktok&utm_campaign=lancement');
  await c.get('/projet/nouveau');
  const fd = new FormData();
  Object.entries({ category: 'peinture', description: 'Peinture du salon et du couloir, environ 40 m2', budget: '1000-5000', delai: '3mois',
    postal_code: '69003', city: 'Lyon', lat: '45.76', lng: '4.85', first_name: 'Tik', last_name: 'Tok', phone: '0613131313',
    email: 'tiktok@test.fr', password: 'motdepasse', consent: '1' }).forEach(([k, v]) => fd.append(k, v));
  await c.req('POST', `/projet/nouveau?_csrf=${c.csrf}`, fd);
  const p = db.prepare("SELECT * FROM projects WHERE description LIKE 'Peinture du salon%'").get();
  assert.match(p.acq_source || '', /tiktok/);
});
