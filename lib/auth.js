const { db } = require('../db');
function flash(req, type, msg) { req.session.flash = { type, msg }; }
const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) { req.session.returnTo = req.originalUrl; return res.redirect('/connexion'); }
  if (!roles.includes(req.user.role)) return res.status(403).render('error', { title: 'Accès refusé', message: "Cette page n'est pas accessible avec votre type de compte." });
  next();
};
function login(req, user) {
  return new Promise((resolve, reject) => {
    const keep = { flash: req.session.flash, returnTo: req.session.returnTo, sid: req.session.sid, pendingProject: req.session.pendingProject, acq: req.session.acq, acqDirect: req.session.acqDirect };
    req.session.regenerate(err => { // nouvelle session à la connexion (anti fixation de session)
      if (err) return reject(err);
      req.session.userId = user.id; Object.assign(req.session, keep);
      req.session.csrf = require('crypto').randomBytes(16).toString('hex');
      resolve();
    });
  });
}
const homeFor = u => u.role === 'artisan' ? '/artisan' : u.role === 'admin' ? '/admin' : '/client';
function track(req, name, props = {}) {
  db.prepare('INSERT INTO events (name, sid, user_id, props) VALUES (?,?,?,?)').run(name, req.session.sid ?? null, req.user?.id ?? null, JSON.stringify(props));
}
module.exports = { flash, requireRole, login, homeFor, track };
