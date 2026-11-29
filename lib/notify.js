// Notifications : dans l'application + e-mail + SMS.
// Les e-mails et SMS sont écrits dans la table « outbox ». En production, brancher ici un fournisseur
// (ex. Brevo, Mailjet, Twilio) : il suffit de remplacer sendEmail / sendSms.
const { db } = require('../db');

function sendEmail(to, subject, body) {
  db.prepare("INSERT INTO outbox (channel, to_addr, subject, body) VALUES ('email', ?, ?, ?)").run(to, subject, body);
  if (process.env.LOG_OUTBOX) console.log(`[email → ${to}] ${subject}\n${body}`);
}
function sendSms(to, body) {
  db.prepare("INSERT INTO outbox (channel, to_addr, body) VALUES ('sms', ?, ?)").run(to, body);
  if (process.env.LOG_OUTBOX) console.log(`[sms → ${to}] ${body}`);
}
// notify(userId, { text, link, email: { subject, body }, sms })
function notify(userId, { text, link, email, sms }) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!u) return;
  db.prepare('INSERT INTO notifications (user_id, text, link) VALUES (?,?,?)').run(userId, text, link || null);
  const base = process.env.BASE_URL || 'http://localhost:3000';
  if (email && (u.role !== 'artisan' || u.notify_email)) sendEmail(u.email, email.subject, `${email.body}${link ? `\n\n${base}${link}` : ''}`);
  if (sms && u.phone && (u.role !== 'artisan' || u.notify_sms)) sendSms(u.phone, sms);
}
module.exports = { notify, sendEmail, sendSms };
