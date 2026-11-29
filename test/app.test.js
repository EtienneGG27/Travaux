const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { start, stop, Client, db } = require('./helpers');
const { isValidSiret } = require('../lib/siret');
const { distanceKm } = require('../lib/geo');

before(start);
after(stop);

const lastSmsCode = phone => db.prepare("SELECT body FROM outbox WHERE channel='sms' AND to_addr = ? ORDER BY id DESC").get(phone).body.match(/\d{6}/)[0];
const credits = email => db.prepare('SELECT credits FROM users WHERE email = ?').get(email).credits;

test('pages publiques accessibles', async () => {
  const c = new Client();
  for (const u of ['/', '/tarifs', '/projet/nouveau', '/aides-renovation', '/prix-travaux', '/annuaire', '/legal/cgu', '/sitemap.xml']) {
    assert.strictEqual((await c.get(u)).status, 200, u);
  }
  assert.strictEqual((await c.get('/inexistant')).status, 404);
});

test('les formulaires refusent un jeton CSRF invalide', async () => {
  const c = new Client(); await c.get('/connexion');
  const r = await c.req('POST', '/connexion', { _csrf: 'faux', email: 'client@batimatch.test', password: 'demo1234' });
  assert.strictEqual(r.status, 403);
});

test('verrouillage après 5 mauvais mots de passe', async () => {
  const c = new Client();
  for (let i = 0; i < 5; i++) await c.login('karim@batimatch.test', 'mauvais');
  const r = await c.login('karim@batimatch.test');
  assert.strictEqual(r.status, 429);
  db.prepare("UPDATE users SET locked_until = NULL, failed_logins = 0 WHERE email = 'karim@batimatch.test'").run();
});

test('dépôt de projet : compte créé, vérification SMS, publication et alerte des artisans', async () => {
  const c = new Client(); await c.get('/projet/nouveau');
  const fd = new FormData();
  Object.entries({ category: 'plomberie', description: 'Fuite sous évier, robinet à changer rapidement', budget: 'lt1000', delai: 'urgent',
    postal_code: '75012', city: 'Paris', lat: '48.84', lng: '2.39', first_name: 'Test', last_name: 'Client', phone: '0612121212',
    email: 'nouveau@test.fr', password: 'motdepasse', consent: '1' }).forEach(([k, v]) => fd.append(k, v));
  const r = await c.req('POST', `/projet/nouveau?_csrf=${c.csrf}`, fd);
  assert.strictEqual(r.location, '/verification-telephone');
  const p = db.prepare("SELECT * FROM projects WHERE title = 'Plomberie à Paris'").get();
  assert.strictEqual(p.published, 0, 'pas publié avant la vérification');
  await c.get('/verification-telephone');
  const bad = await c.post('/verification-telephone', { code: '000000' });
  assert.strictEqual(bad.status, 400);
  const ok = await c.post('/verification-telephone', { code: lastSmsCode('06 12 12 12 12') });
  assert.match(ok.location, /\/projet\/merci\/\d+/);
  assert.strictEqual(db.prepare('SELECT published FROM projects WHERE id = ?').get(p.id).published, 1);
  const alerts = db.prepare("SELECT COUNT(*) n FROM notifications WHERE link = ?").get(`/artisan/projet/${p.id}`).n;
  assert.ok(alerts >= 1, 'au moins un artisan alerté');
});

test('modération : coordonnées dans la description = mise en attente', async () => {
  const c = new Client(); await c.login('client@batimatch.test');
  await c.get('/projet/nouveau');
  const fd = new FormData();
  Object.entries({ category: 'toiture', description: 'Appelez-moi au 06 11 22 33 44 pour la toiture', budget: 'lt1000', delai: '1mois', postal_code: '75011', city: 'Paris' }).forEach(([k, v]) => fd.append(k, v));
  await c.req('POST', `/projet/nouveau?_csrf=${c.csrf}`, fd);
  const p = db.prepare("SELECT * FROM projects WHERE description LIKE 'Appelez-moi%'").get();
  assert.strictEqual(p.moderation, 'en_attente');
  const a = new Client(); await a.login('artisan@batimatch.test');
  assert.doesNotMatch((await a.get('/artisan?zone=toutes')).text, /Appelez-moi/);
});

test('artisan : déblocage, débit des crédits, coordonnées visibles et quota', async () => {
  const a = new Client(); await a.login('artisan@batimatch.test');
  const before = credits('artisan@batimatch.test');
  const page = await a.get('/artisan/projet/1');
  assert.match(page.text, /blur/);
  assert.doesNotMatch(page.text, /06 12 34 56 78/);
  await a.post('/artisan/projet/1/debloquer');
  assert.ok(credits('artisan@batimatch.test') < before);
  assert.match((await a.get('/artisan/projet/1')).text, /06 12 34 56 78/);
  // deuxième clic : aucun double débit
  const mid = credits('artisan@batimatch.test');
  await a.post('/artisan/projet/1/debloquer');
  assert.strictEqual(credits('artisan@batimatch.test'), mid);
});

test('crédits insuffisants : redirection vers la recharge', async () => {
  db.prepare("UPDATE users SET credits = 0 WHERE email = 'yanis@batimatch.test'").run();
  const a = new Client(); await a.login('yanis@batimatch.test');
  const r = await a.post('/artisan/projet/4/debloquer');
  assert.strictEqual(r.location, '/artisan/credits');
});

test('paiement simulé : carte refusée puis acceptée, facture créée', async () => {
  const a = new Client(); await a.login('yanis@batimatch.test');
  await a.get('/artisan/paiement/pro');
  assert.strictEqual((await a.post('/artisan/paiement/pro', { card: '4000 0000 0000 0002' })).status, 402);
  await a.post('/artisan/paiement/pro', { card: '4242 4242 4242 4242' });
  assert.strictEqual(credits('yanis@batimatch.test'), 30);
  const inv = db.prepare("SELECT i.* FROM invoices i JOIN users u ON u.id=i.artisan_id WHERE u.email='yanis@batimatch.test'").get();
  assert.strictEqual(inv.amount_ttc, 94.8);
  assert.strictEqual((await a.get(`/artisan/factures/${inv.id}`)).status, 200);
});

test('exclusivité : un seul artisan', async () => {
  const a = new Client(); await a.login('artisan@batimatch.test');
  await a.post('/artisan/projet/5/debloquer', { exclusive: '1' });
  assert.strictEqual(db.prepare('SELECT exclusive FROM projects WHERE id = 5').get().exclusive, 1);
  const b = new Client(); await b.login('yanis@batimatch.test');
  db.prepare("UPDATE users SET trades = trades || ',chauffage' WHERE email='yanis@batimatch.test'").run();
  const r = await b.post('/artisan/projet/5/debloquer');
  assert.strictEqual(r.location, '/artisan/projet/5');
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM unlocks WHERE project_id = 5').get().n, 1);
});

test('remboursement automatique si le numéro du client n’était pas vérifié', async () => {
  const pid = db.prepare("SELECT id FROM projects WHERE title = 'Plomberie à Paris'").get().id;
  db.prepare("UPDATE users SET phone_verified = 0 WHERE email = 'nouveau@test.fr'").run();
  const a = new Client(); await a.login('artisan@batimatch.test');
  await a.post(`/artisan/projet/${pid}/debloquer`);
  const u = db.prepare("SELECT u.id, u.credits_spent FROM unlocks u JOIN users a ON a.id=u.artisan_id WHERE project_id = ? AND a.email='artisan@batimatch.test'").get(pid);
  const before = credits('artisan@batimatch.test');
  await a.post(`/artisan/contacts/${u.id}/signaler`, { reason: 'faux_numero' });
  assert.strictEqual(credits('artisan@batimatch.test'), before + u.credits_spent);
});

test('devis : envoi, signature électronique, chantier et échéancier', async () => {
  const a = new Client(); await a.login('artisan@batimatch.test');
  const unlockId = db.prepare("SELECT u.id FROM unlocks u WHERE project_id = 1").get().id;
  await a.get(`/devis/nouveau/${unlockId}`);
  const r = await a.req('POST', `/devis/nouveau/${unlockId}`, new URLSearchParams([['_csrf', a.csrf], ['label', 'Chauffe-eau 200 L posé'], ['qty', '1'], ['unit', 'forfait'], ['price', '1200'], ['vat_rate', '10'], ['deposit_pct', '30']]).toString(), { headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  const qid = +r.location.split('/').pop();
  const q = db.prepare('SELECT * FROM quotes WHERE id = ?').get(qid);
  assert.strictEqual(q.total_ttc, 1320);
  const c = new Client(); await c.login('client@batimatch.test');
  await c.get(`/devis/${qid}`);
  const sig = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const s = await c.post(`/devis/${qid}/signer`, { signature: sig, signed_name: 'Julie Martin', agree: '1' });
  assert.match(s.location, /\/chantier\/\d+/);
  assert.strictEqual(db.prepare('SELECT status FROM quotes WHERE id = ?').get(qid).status, 'accepte');
  assert.strictEqual(db.prepare('SELECT status FROM projects WHERE id = 1').get().status, 'closed');
  const wid = +s.location.split('/').pop();
  const ms = db.prepare('SELECT * FROM milestones WHERE worksite_id = ? ORDER BY position').all(wid);
  assert.deepStrictEqual(ms.map(m => m.amount), [396, 924]);
  // un autre client ne peut pas voir le chantier
  const other = new Client(); await other.login('karim@batimatch.test');
  assert.strictEqual((await other.get(`/chantier/${wid}`)).location, '/');
  // étapes : l'artisan démarre, le client ne peut pas sauter d'étape
  await c.post(`/chantier/${wid}/etape`, { status: 'receptionne' });
  assert.strictEqual(db.prepare('SELECT status FROM worksites WHERE id = ?').get(wid).status, 'planifie');
  await a.post(`/chantier/${wid}/etape`, { status: 'en_cours' });
  assert.strictEqual(db.prepare('SELECT status FROM worksites WHERE id = ?').get(wid).status, 'en_cours');
});

test('messagerie réservée aux deux parties', async () => {
  const c = new Client(); await c.login('karim@batimatch.test');
  const t = db.prepare("SELECT id FROM unlocks WHERE project_id = 2 LIMIT 1").get().id;
  await c.post(`/messages/${t}`, { body: 'Bonjour, êtes-vous disponible jeudi ?' });
  assert.ok(db.prepare("SELECT 1 FROM messages WHERE body LIKE 'Bonjour, êtes-vous%'").get());
  const intrus = new Client(); await intrus.login('client@batimatch.test');
  assert.strictEqual((await intrus.get(`/messages/${t}`)).location, '/messages');
});

test('inscription artisan : SIRET invalide refusé, parrainage crédité', async () => {
  const c = new Client(); await c.get('/inscription/artisan');
  const base = { first_name: 'Paul', last_name: 'Roy', company: 'Roy Toiture', email: 'paul@roy.fr', phone: '0698765432', trades: 'toiture', departments: '01', password: 'motdepasse', cgv: '1' };
  assert.strictEqual((await c.post('/inscription/artisan', { ...base, siret: '12345678901234' })).status, 400);
  const code = db.prepare("SELECT referral_code FROM users WHERE email='artisan@batimatch.test'").get().referral_code;
  const r = await c.post('/inscription/artisan', { ...base, siret: '99900400000009', referral: code });
  assert.strictEqual(r.location, '/verification-telephone');
  assert.strictEqual(credits('paul@roy.fr'), 10);
});

test('mot de passe oublié : lien de réinitialisation fonctionnel', async () => {
  const c = new Client(); await c.get('/mot-de-passe-oublie');
  const r = await c.post('/mot-de-passe-oublie', { email: 'sophie@batimatch.test' });
  const link = r.text.match(/href="https?:\/\/[^/]+(\/reinitialiser\/[a-f0-9]+)"/)[1];
  await c.get(link);
  await c.post(link, { password: 'nouveaumotdepasse' });
  const d = new Client();
  assert.strictEqual((await d.login('sophie@batimatch.test', 'nouveaumotdepasse')).location, '/client');
});

test('administration réservée aux administrateurs', async () => {
  const c = new Client(); await c.login('client@batimatch.test');
  assert.strictEqual((await c.get('/admin')).status, 403);
  const ad = new Client(); await ad.login('admin@batimatch.test');
  assert.strictEqual((await ad.get('/admin')).status, 200);
  assert.strictEqual((await ad.get('/admin/moderation')).status, 200);
});

test('utilitaires : SIRET et distance', () => {
  assert.ok(isValidSiret('999 001 000 00002'));
  assert.ok(!isValidSiret('999 001 000 00003'));
  assert.ok(Math.abs(distanceKm({ lat: 48.8566, lng: 2.3522 }, { lat: 45.764, lng: 4.8357 }) - 392) < 5);
});
