function beacon(name, props) {
  try { navigator.sendBeacon('/e', new Blob([JSON.stringify({ name, ...props })], { type: 'application/json' })); } catch (e) {}
}
function bindCityLookup(cp, city, dl, lat, lng, after) {
  if (!cp) return;
  cp.addEventListener('input', async () => {
    cp.value = cp.value.replace(/\D/g, '').slice(0, 5);
    if (cp.value.length !== 5) return;
    try {
      const r = await fetch(`https://geo.api.gouv.fr/communes?codePostal=${cp.value}&fields=nom,centre`);
      const list = await r.json();
      if (dl) dl.innerHTML = list.map(c => `<option value="${c.nom}">`).join('');
      const pick = () => { const c = list.find(x => x.nom === city.value) || list[0]; if (c && c.centre && lat) { lat.value = c.centre.coordinates[1]; lng.value = c.centre.coordinates[0]; } };
      if (list.length === 1 || (list.length && !city.value)) city.value = list[0].nom;
      pick(); city.addEventListener('change', pick);
      after && after();
    } catch (e) { /* hors ligne : saisie manuelle, la zone se fera par département */ }
  });
}
// Assistant de dépôt de projet : une question par écran, validation immédiate, brouillon conservé.
(function () {
  const form = document.getElementById('wizard');
  if (!form) return;
  const steps = [...form.querySelectorAll('.wstep')];
  const bars = [...form.querySelectorAll('.progress i')];
  const prev = document.getElementById('prev'), next = document.getElementById('next'), submit = document.getElementById('submit');
  const label = document.getElementById('stepLabel');
  const DRAFT = 'batimatch-draft';
  let cur = 0;

  // Restauration du brouillon (sauf si le serveur a renvoyé des valeurs)
  const hasServerValues = !!form.querySelector('.alert-error');
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT) || 'null');
    if (d && !hasServerValues) {
      Object.entries(d).forEach(([k, val]) => {
        const els = form.elements[k]; if (!els || k === 'password' || k === '_csrf') return;
        if (els instanceof RadioNodeList) { [...els].forEach(e => { if (e.value === val && !form.querySelector(`[name="${k}"]:checked`)) e.checked = true; }); }
        else if (els.type === 'checkbox') els.checked = !!val;
        else if (!els.value) els.value = val;
      });
    }
  } catch (e) {}
  function saveDraft() {
    try {
      const d = {}; new FormData(form).forEach((v, k) => { if (k !== 'password' && k !== '_csrf') d[k] = v; });
      localStorage.setItem(DRAFT, JSON.stringify(d));
    } catch (e) {}
  }

  function validate(step) {
    let ok = true;
    step.querySelectorAll('.field').forEach(f => {
      let valid = true;
      const input = f.querySelector('input:not([type=radio]):not([type=checkbox]), textarea');
      if (f.dataset.required) valid = !!form.querySelector(`[name="${f.dataset.required}"]:checked`);
      if (f.dataset.checked) valid = form.elements[f.dataset.checked].checked;
      if (f.dataset.minlen && input) valid = input.value.trim().length >= +f.dataset.minlen;
      if (f.dataset.pattern && input) valid = new RegExp(f.dataset.pattern).test(input.value.trim());
      f.classList.toggle('invalid', !valid);
      if (!valid && ok) { ok = false; const el = f.querySelector('input, textarea'); if (el) el.focus({ preventScroll: true }); f.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    });
    return ok;
  }

  function recap() {
    const box = document.getElementById('recap');
    if (cur !== steps.length - 1) { box.hidden = true; return; }
    const g = n => { const e = form.querySelector(`[name="${n}"]:checked`); return e ? e.closest('.choice').innerText.trim() : '—'; };
    document.getElementById('recapBody').innerHTML =
      `${g('category')} · ${g('budget')} · ${g('delai')}<br>${(form.elements.postal_code.value || '')} ${(form.elements.city.value || '')}`;
    box.hidden = false;
  }

  function show(i) {
    cur = Math.max(0, Math.min(i, steps.length - 1));
    steps.forEach((s, k) => s.classList.toggle('active', k === cur));
    bars.forEach((b, k) => b.classList.toggle('on', k <= cur));
    prev.style.visibility = cur === 0 ? 'hidden' : 'visible';
    next.hidden = cur === steps.length - 1;
    submit.hidden = cur !== steps.length - 1;
    label.textContent = `Étape ${cur + 1} sur ${steps.length}`;
    beacon('wizard_etape', { step: cur + 1 });
    showEstimate();
    recap();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  next.addEventListener('click', () => { if (validate(steps[cur])) { saveDraft(); show(cur + 1); } });
  prev.addEventListener('click', () => show(cur - 1));
  form.addEventListener('submit', e => {
    for (let k = 0; k < steps.length; k++) if (!validate(steps[k])) { e.preventDefault(); show(k); validate(steps[k]); return; }
    try { localStorage.removeItem(DRAFT); } catch (err) {}
    submit.disabled = true; submit.textContent = 'Publication…';
  });
  form.addEventListener('input', saveDraft);
  // Entrée = étape suivante (sauf dans la zone de texte)
  form.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && cur < steps.length - 1) { e.preventDefault(); next.click(); } });

  // Passage automatique à l'étape suivante quand on touche une tuile de catégorie
  form.querySelectorAll('[name=category]').forEach(r => r.addEventListener('change', () => { saveDraft(); setTimeout(() => show(1), 180); }));
  // Effacer l'erreur dès que la saisie devient valide
  form.addEventListener('change', e => { const f = e.target.closest('.field'); if (f && f.classList.contains('invalid')) f.classList.remove('invalid'); });

  // Suggestions d'aide à la description
  const ta = document.getElementById('description'), counter = document.getElementById('counter');
  const count = () => { const n = ta.value.trim().length; counter.textContent = n >= 20 ? `${n} caractères ✓` : `${n} / 20 min.`; };
  ta.addEventListener('input', count); count();
  document.querySelectorAll('#prompts button').forEach(b => b.addEventListener('click', () => {
    ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + b.dataset.t; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); count(); saveDraft();
  }));

  // Ville et coordonnées à partir du code postal (API publique geo.api.gouv.fr ; saisie manuelle si indisponible)
  bindCityLookup(document.getElementById('postal_code'), document.getElementById('city'), document.getElementById('cities'), document.getElementById('lat'), document.getElementById('lng'), saveDraft);

  // Estimation de prix selon la catégorie choisie
  const EST = JSON.parse(document.getElementById('estimatesData').textContent);
  function showEstimate() {
    const c = form.querySelector('[name=category]:checked'); const box = document.getElementById('estimate');
    const rows = c && EST[c.value];
    if (!rows || !rows.length) { box.hidden = true; return; }
    document.getElementById('estimateRows').innerHTML = rows.map(r => `<tr><td>${r[0]}</td><td><b>${r[1]}</b></td></tr>`).join('');
    box.hidden = false;
  }

  // Photos : aperçu et suppression avant envoi
  const input = document.getElementById('photos'), previews = document.getElementById('previews'), drop = document.getElementById('drop');
  let files = [];
  function syncFiles() {
    const dt = new DataTransfer(); files.slice(0, 5).forEach(f => dt.items.add(f)); input.files = dt.files;
    previews.innerHTML = '';
    files.slice(0, 5).forEach((f, i) => {
      const d = document.createElement('div'); d.className = 'ph';
      const img = document.createElement('img'); img.src = URL.createObjectURL(f); img.alt = '';
      const b = document.createElement('button'); b.type = 'button'; b.textContent = '✕'; b.setAttribute('aria-label', 'Retirer la photo');
      b.onclick = () => { files.splice(i, 1); syncFiles(); };
      d.append(img, b); previews.append(d);
    });
  }
  input.addEventListener('change', () => {
    const add = [...input.files].filter(f => /^image\/(jpeg|png|webp)$/.test(f.type) && f.size <= 5 * 1024 * 1024);
    files = files.concat(add).slice(0, 5); syncFiles();
  });
  ['dragover', 'dragenter'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(e => drop.addEventListener(e, () => drop.classList.remove('over')));
  drop.addEventListener('drop', ev => { ev.preventDefault(); files = files.concat([...ev.dataTransfer.files].filter(f => f.type.startsWith('image/'))).slice(0, 5); syncFiles(); });

  // Si le serveur a signalé des erreurs, ouvrir la première étape invalide
  let start = 0;
  if (hasServerValues) { for (let k = 0; k < steps.length; k++) { if (!validate(steps[k])) { start = k; break; } start = steps.length - 1; } }
  else if (form.querySelector('[name=category]:checked')) start = 1;
  show(start);
})();

// Connexion rapide aux comptes de démonstration
document.querySelectorAll('[data-demo]').forEach(b => b.addEventListener('click', () => {
  const f = b.closest('form') || document.querySelector('form#login');
  f.elements.email.value = b.dataset.demo; f.elements.password.value = 'demo1234'; f.submit();
}));

// Adresse de base de l'artisan (inscription et profil) + rayon
bindCityLookup(document.getElementById('base_postal_code'), document.getElementById('base_city'), null, document.getElementById('base_lat'), document.getElementById('base_lng'));
document.querySelectorAll('input[type=range][data-out]').forEach(r => { const o = document.getElementById(r.dataset.out); const f = () => o.textContent = r.value + ' km'; r.addEventListener('input', f); f(); });

// Lignes de devis : ajout, suppression, totaux en direct
(function () {
  const f = document.getElementById('quoteForm'); if (!f) return;
  const body = document.getElementById('lines'), tpl = document.getElementById('lineTpl');
  const eur = n => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  function total() {
    let ht = 0;
    body.querySelectorAll('.qline').forEach(l => {
      const q = parseFloat((l.querySelector('[name=qty]').value || '0').replace(',', '.')) || 0;
      const p = parseFloat((l.querySelector('[name=price]').value || '0').replace(',', '.')) || 0;
      l.querySelector('.lt').textContent = eur(q * p); ht += q * p;
    });
    const vat = parseFloat(f.elements.vat_rate.value) / 100;
    document.getElementById('tHt').textContent = eur(ht);
    document.getElementById('tVat').textContent = eur(ht * vat);
    document.getElementById('tTtc').textContent = eur(ht * (1 + vat));
  }
  function add() { body.append(tpl.content.cloneNode(true)); total(); }
  document.getElementById('addLine').onclick = add;
  body.addEventListener('click', e => { if (e.target.matches('.rm')) { e.target.closest('.qline').remove(); total(); } });
  f.addEventListener('input', total); f.addEventListener('change', total);
  if (!body.children.length) add(); else total();
})();

// Signature manuscrite sur écran tactile ou à la souris
(function () {
  const c = document.getElementById('sigpad'); if (!c) return;
  const ctx = c.getContext('2d'); let drawing = false, drawn = false;
  function size() { const r = c.getBoundingClientRect(); c.width = r.width * 2; c.height = r.height * 2; ctx.scale(2, 2); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.strokeStyle = '#14202b'; }
  size();
  const pos = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  c.addEventListener('pointerdown', e => { drawing = true; c.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pos(e)); });
  c.addEventListener('pointermove', e => { if (!drawing) return; ctx.lineTo(...pos(e)); ctx.stroke(); drawn = true; });
  ['pointerup', 'pointercancel'].forEach(t => c.addEventListener(t, () => { drawing = false; if (drawn) document.getElementById('signature').value = c.toDataURL('image/png'); }));
  document.getElementById('sigClear').onclick = () => { ctx.clearRect(0, 0, c.width, c.height); drawn = false; document.getElementById('signature').value = ''; };
})();

// Messagerie : défiler en bas
(function () { const c = document.getElementById('bas'); if (c) c.scrollIntoView(); })();

// Nouvelles notifications (toutes les 45 s) avec notification du navigateur si autorisée
(function () {
  const badge = document.querySelector('[data-unread]') || null;
  if (!document.querySelector('.bell')) return;
  let last = badge ? +badge.textContent : 0;
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const r = await (await fetch('/api/notifications/count')).json();
      document.querySelectorAll('.bell').forEach(b => {
        let d = b.querySelector('.dot-count');
        if (r.n && !d) { d = document.createElement('span'); d.className = 'dot-count'; b.append(d); }
        if (d) { d.textContent = r.n; d.hidden = !r.n; }
      });
      if (r.n > last && r.last && 'Notification' in window && Notification.permission === 'granted') new Notification('Batimatch', { body: r.last.text, icon: '/icon-192.png' });
      last = r.n;
    } catch (e) {}
  }, 45000);
  const ask = document.getElementById('askNotif');
  if (ask && 'Notification' in window && Notification.permission === 'default') { ask.hidden = false; ask.onclick = () => Notification.requestPermission().then(() => ask.remove()); }
})();

// Application installable (PWA)
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
(function () {
  let deferred; const bar = document.getElementById('install');
  let dismissed = false; try { dismissed = localStorage.getItem('bm-install') === 'non'; } catch (e) {}
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; if (!dismissed && document.body.classList.contains('has-tabbar')) bar.hidden = false; });
  document.getElementById('installBtn').onclick = async () => { bar.hidden = true; if (deferred) { deferred.prompt(); const r = await deferred.userChoice; if (r.outcome === 'accepted') beacon('pwa_installee', {}); } };
  document.getElementById('installClose').onclick = () => { bar.hidden = true; try { localStorage.setItem('bm-install', 'non'); } catch (e) {} };
})();

// Confirmation avant action payante ou irréversible
document.querySelectorAll('form[data-confirm]').forEach(f => f.addEventListener('submit', e => { if (!confirm(f.dataset.confirm)) e.preventDefault(); }));

// ---------- Effets v3 : apparitions au défilement, compteurs, parallaxe, en-tête ----------
(function () {
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const els = document.querySelectorAll('.reveal, .reveal-img');
  if (!('IntersectionObserver' in window) || reduce) { els.forEach(e => e.classList.add('in')); }
  else {
    const io = new IntersectionObserver(entries => entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }), { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    els.forEach(e => io.observe(e));
    // Compteurs
    const co = new IntersectionObserver(entries => entries.forEach(en => {
      if (!en.isIntersecting) return; co.unobserve(en.target);
      const el = en.target, to = Number(el.dataset.count) || 0, t0 = performance.now(), dur = 1400;
      const step = t => { const k = Math.min(1, (t - t0) / dur); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))).toLocaleString('fr-FR'); if (k < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    }), { threshold: 0.5 });
    document.querySelectorAll('[data-count]').forEach(e => co.observe(e));
  }
  // En-tête qui se détache au défilement
  const bar = document.querySelector('.topbar');
  const onScroll = () => bar && bar.classList.toggle('scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
  // Parallaxe légère sur les photos marquées data-parallax
  const px = reduce ? [] : [...document.querySelectorAll('[data-parallax]')];
  if (px.length) {
    let ticking = false;
    const run = () => {
      const vh = window.innerHeight;
      px.forEach(el => {
        const r = el.getBoundingClientRect(); if (r.bottom < 0 || r.top > vh) return;
        const k = Number(el.dataset.parallax) || 0.06;
        const target = el.tagName === 'IMG' ? el : el.querySelector('img');
        if (target) target.style.translate = `0 ${((r.top + r.height / 2 - vh / 2) * -k).toFixed(1)}px`;
      });
      ticking = false;
    };
    window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(run); } }, { passive: true }); run();
  }
})();
