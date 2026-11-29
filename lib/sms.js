// Codes de vérification par SMS (6 chiffres, valables 10 minutes, 5 essais).
const crypto = require('crypto');
const { db } = require('../db');
const { sendSms } = require('./notify');
const hash = c => crypto.createHash('sha256').update(String(c)).digest('hex');
function sendCode(user) {
  const recent = db.prepare("SELECT COUNT(*) n FROM sms_codes WHERE user_id = ? AND created_at > datetime('now','-10 minutes')").get(user.id).n;
  if (recent >= 3) return { error: 'Trop de demandes. Réessayez dans 10 minutes.' };
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  db.prepare("INSERT INTO sms_codes (user_id, code_hash, expires_at) VALUES (?, ?, datetime('now','+10 minutes'))").run(user.id, hash(code));
  sendSms(user.phone, `Batimatch : votre code de vérification est ${code}. Il expire dans 10 minutes.`);
  return { code }; // le code n'est renvoyé que pour l'affichage en mode démo
}
function checkCode(user, code) {
  const row = db.prepare("SELECT * FROM sms_codes WHERE user_id = ? AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1").get(user.id);
  if (!row) return { error: 'Code expiré. Demandez un nouveau code.' };
  if (row.attempts >= 5) return { error: 'Trop d’essais. Demandez un nouveau code.' };
  db.prepare('UPDATE sms_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
  if (!crypto.timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(hash(String(code).trim())))) return { error: 'Code incorrect.' };
  db.prepare('UPDATE users SET phone_verified = 1 WHERE id = ?').run(user.id);
  db.prepare('DELETE FROM sms_codes WHERE user_id = ?').run(user.id);
  return { ok: true };
}
module.exports = { sendCode, checkCode };
