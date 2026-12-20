const app = require('./app');
const PORT = process.env.PORT || 3000;
if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
  console.error('SESSION_SECRET est obligatoire en production.'); process.exit(1);
}
if (require('./lib/payments').isLiveKey && process.env.ALLOW_LIVE_PAYMENTS !== '1') {
  console.error('Clé Stripe live détectée : définissez ALLOW_LIVE_PAYMENTS=1 pour accepter de vrais paiements.'); process.exit(1);
}
app.listen(PORT, '0.0.0.0', () => console.log(`Batimatch : http://localhost:${PORT} (paiement : ${require('./lib/payments').mode})`));

// Tâches quotidiennes : expiration des justificatifs, relances J-30 / J-7, relance des devis non signés
const daily = () => {
  try { require('./lib/trust').sweepExpiries(); require('./lib/pro').remindQuotes(); } catch (e) { console.error('[tâches quotidiennes]', e.message); }
};
setTimeout(daily, 10e3).unref();
setInterval(daily, 24 * 3600e3).unref();
