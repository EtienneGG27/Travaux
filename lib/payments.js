// Paiement : Stripe Checkout (mode test) si STRIPE_SECRET_KEY est défini, sinon paiement simulé dans l'application.
const C = require('./constants');
const stripeKey = process.env.STRIPE_SECRET_KEY;
const stripe = stripeKey ? require('stripe')(stripeKey) : null;
const mode = stripe ? 'stripe' : 'simule';
const isLiveKey = stripeKey && stripeKey.startsWith('sk_live');

function product(kind, slug) {
  if (kind === 'plan') return { name: C.PLAN.label, ht: C.PLAN.price };
  const p = C.PACKS.find(x => x.slug === slug);
  return p && { name: `Pack ${p.label} (${p.credits} crédits)`, ht: p.price };
}
async function createCheckout({ kind, slug, user, baseUrl }) {
  const p = product(kind, slug);
  const ttcCents = Math.round(p.ht * (1 + C.VAT) * 100);
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: user.email,
    line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: ttcCents, product_data: { name: p.name } } }],
    metadata: { artisan_id: String(user.id), kind, slug },
    success_url: `${baseUrl}/artisan/paiement/retour?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/artisan/credits`,
  });
  return session.url;
}
async function retrieve(sessionId) { return stripe.checkout.sessions.retrieve(sessionId); }
function constructEvent(raw, sig) { return stripe.webhooks.constructEvent(raw, sig, process.env.STRIPE_WEBHOOK_SECRET); }
module.exports = { mode, isLiveKey, product, createCheckout, retrieve, constructEvent };
