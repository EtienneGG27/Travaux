// Démarre l'application sur une base temporaire et fournit un petit client HTTP avec cookies.
const fs = require('fs');
const os = require('os');
const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batimatch-test-'));
process.env.DB_PATH = path.join(dir, 'test.sqlite');
process.env.UPLOAD_DIR = path.join(dir, 'uploads');
process.env.SIRENE_OFFLINE = '1';
process.env.SESSION_SECRET = 'test';
const app = require('../app');
const { db } = require('../db');

let server, base;
async function start() {
  await new Promise(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
}
function stop() { server.close(); }

class Client {
  constructor() { this.cookie = ''; this.csrf = null; }
  async req(method, url, form, opts = {}) {
    const headers = { cookie: this.cookie, ...(opts.headers || {}) };
    let body;
    if (form instanceof FormData) body = form;
    else if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
    if (opts.body) body = opts.body;
    const res = await fetch(base + url, { method, headers, body, redirect: 'manual' });
    const set = res.headers.getSetCookie();
    if (set.length) this.cookie = set.map(c => c.split(';')[0]).join('; ');
    const text = await res.text();
    const m = text.match(/name="_csrf" value="([a-f0-9]+)"/) || text.match(/data-csrf="([a-f0-9]+)"/);
    if (m) this.csrf = m[1];
    return { status: res.status, location: res.headers.get('location'), text };
  }
  get(url) { return this.req('GET', url); }
  async post(url, form = {}) {
    if (!this.csrf) await this.get('/connexion');
    return this.req('POST', url, form instanceof FormData ? form : { _csrf: this.csrf, ...form });
  }
  async login(email, password = 'demo1234') {
    await this.get('/connexion');
    const r = await this.post('/connexion', { email, password });
    await this.get(r.location || '/');
    return r;
  }
}
module.exports = { start, stop, Client, db };
