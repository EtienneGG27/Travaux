// Webhook Stripe : confirme les paiements même si l'artisan ferme la page avant le retour.
const express = require('express');
const router = express.Router();
const payments = require('../lib/payments');
router.post('/', express.raw({ type: 'application/json' }), (req, res) => {
  if (payments.mode !== 'stripe' || !process.env.STRIPE_WEBHOOK_SECRET) return res.status(404).end();
  let event;
  try { event = payments.constructEvent(req.body, req.get('stripe-signature')); }
  catch (e) { return res.status(400).send('Signature invalide'); }
  if (event.type === 'checkout.session.completed' && event.data.object.payment_status === 'paid') {
    const s = event.data.object;
    require('../lib/credits').fulfillPurchase(+s.metadata.artisan_id, { kind: s.metadata.kind, slug: s.metadata.slug, ref: s.id });
  }
  res.json({ received: true });
});
module.exports = router;
