// Assistants : demande guidée, estimation, aide à la rédaction, plan 2D. Fonctionne sans IA (moteur « règles » côté serveur).
(function () {
  const csrf = document.body.dataset.csrf;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = n => Math.round(n).toLocaleString('fr-FR') + ' €';
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) }).then(r => r.json());

  // Nom du fichier choisi dans les zones de dépôt
  document.querySelectorAll('input[type=file][data-filename]').forEach(i => i.addEventListener('change', () => {
    const s = i.parentElement.querySelector('span'); if (s && i.files.length) s.textContent = i.files.length > 1 ? `${i.files.length} fichiers choisis` : i.files[0].name;
  }));

  function estimateHtml(d, { cta } = {}) {
    if (!d || d.low == null) return `<p class="muted">${esc(d?.summary || 'Pas assez d’informations pour estimer.')}</p>`;
    const src = d.source === 'ia' ? '<span class="badge badge-brand">Estimation IA</span>' : '<span class="badge">Référentiel de prix</span>';
    return `<div class="est-head"><div><span class="small muted">Ordre de grandeur TTC</span><div class="est-range">${eur(d.low)} <span>–</span> ${eur(d.high)}</div></div>${src}</div>
      <p>${esc(d.summary)}</p>
      ${d.lines?.length ? `<table class="est-lines">${d.lines.map(l => `<tr><td>${esc(l.label)}</td><td>${eur(l.low)} – ${eur(l.high)}</td></tr>`).join('')}</table>` : ''}
      ${d.factors?.length ? `<p class="small muted">Pris en compte : ${d.factors.map(esc).join(' · ')}</p>` : ''}
      <div class="est-cols">
        ${d.tips?.length ? `<div><b>Conseils</b><ul>${d.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
        ${d.questions?.length ? `<div><b>À demander aux artisans</b><ul>${d.questions.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
      </div>
      ${d.references?.length ? `<details><summary class="small">Prix de référence du métier</summary><table class="est-lines">${d.references.map(r => `<tr><td>${esc(r.label)}</td><td>${esc(r.value)}</td></tr>`).join('')}</table></details>` : ''}
      <p class="small muted">Estimation indicative : seul le devis d’un artisan après visite fait foi.</p>${cta || ''}`;
  }

  // Champs guidés (prestation, quantité, questions) selon le métier
  function guided(root, REF, getCat, pre) {
    const sel = root.querySelector('[name=item]'), qtyF = root.querySelector('#qtyField'), qtyL = root.querySelector('#qtyLabel'), qs = root.querySelector('#questions');
    function build() {
      const r = REF[getCat()] || { items: [], questions: [] };
      const keep = sel.value || pre.item;
      sel.innerHTML = '<option value="">Choisissez…</option>' + r.items.map(i => `<option value="${i.slug}">${esc(i.label)}</option>`).join('') + '<option value="">Autre / je ne sais pas</option>';
      if (keep && r.items.some(i => i.slug === keep)) sel.value = keep;
      qs.innerHTML = r.questions.map(q => `<div class="field"><label>${esc(q.label)}</label><div class="chips">${q.options.map(o => `<label class="choice"><input type="radio" name="q_${q.name}" value="${esc(o)}" ${pre.answers?.[q.name] === o ? 'checked' : ''}><span>${esc(o)}</span></label>`).join('')}</div></div>`).join('');
      unit();
      pre = { answers: {} };
    }
    function unit() {
      const it = (REF[getCat()]?.items || []).find(i => i.slug === sel.value);
      const show = it && it.unit !== 'forfait';
      qtyF.hidden = !show; if (show) qtyL.textContent = it.qty || 'Quantité';
    }
    sel.addEventListener('change', unit);
    build();
    return { build, read: () => {
      const answers = {}; root.querySelectorAll('#questions input:checked').forEach(i => { answers[i.name.slice(2)] = i.value; });
      return { item: sel.value, qty: root.querySelector('[name=qty]')?.value, answers };
    } };
  }

  // ---------- Assistant de dépôt de projet ----------
  const wizard = document.getElementById('wizard');
  if (wizard && document.getElementById('refData')) {
    const REF = JSON.parse(document.getElementById('refData').textContent);
    const pre = JSON.parse(document.getElementById('preDetails').textContent);
    const cat = () => (wizard.querySelector('[name=category]:checked') || {}).value;
    const g = guided(wizard, REF, cat, pre);
    wizard.querySelectorAll('[name=category]').forEach(r => r.addEventListener('change', g.build));
    const ta = document.getElementById('description');
    const payload = () => ({ category: cat(), ...g.read(), description: ta.value, postal_code: wizard.elements.postal_code.value, budget: (wizard.querySelector('[name=budget]:checked') || {}).value });

    // Aide à la rédaction
    const btn = document.getElementById('aiImprove'), msg = document.getElementById('aiImproveMsg');
    btn?.addEventListener('click', async () => {
      if (!cat()) return;
      btn.disabled = true; msg.textContent = 'Rédaction en cours…';
      try {
        const d = await post('/api/ia/description', payload());
        const box = document.createElement('div'); box.className = 'ai-proposal card';
        box.innerHTML = `<div class="row"><b style="flex:1">Proposition</b>${d.source === 'ia' ? '<span class="badge badge-brand">IA</span>' : '<span class="badge">Modèle</span>'}</div><p style="white-space:pre-line;margin:8px 0">${esc(d.description)}</p>
          ${d.missing?.length ? `<p class="small muted">Pensez à préciser : ${d.missing.map(esc).join(', ')}</p>` : ''}
          <div class="row"><button type="button" class="btn btn-primary btn-sm" data-use>Utiliser ce texte</button><button type="button" class="btn btn-ghost btn-sm" data-keep>Garder le mien</button></div>`;
        btn.parentElement.after(box);
        box.querySelector('[data-use]').onclick = () => { ta.value = d.description; ta.dispatchEvent(new Event('input', { bubbles: true })); box.remove(); };
        box.querySelector('[data-keep]').onclick = () => box.remove();
        msg.textContent = '';
      } catch (e) { msg.textContent = 'Assistant indisponible, réessayez plus tard.'; }
      btn.disabled = false;
    });

    // Estimation à l'arrivée sur l'étape « Budget »
    const step3 = wizard.querySelector('.wstep[data-step="3"]'), out = document.getElementById('aiEstimate');
    let last = '';
    new MutationObserver(async () => {
      if (!step3.classList.contains('active') || !cat()) return;
      const p = payload(); const key = JSON.stringify(p);
      if (key === last) return; last = key;
      out.hidden = false; out.innerHTML = '<p class="muted"><span class="spin"></span> Calcul de l’ordre de grandeur…</p>';
      try {
        const d = await post('/api/ia/estimation', p);
        out.innerHTML = estimateHtml(d);
        // Pré-sélection du budget correspondant si aucun n'est choisi
        if (d.low != null && !wizard.querySelector('[name=budget]:checked')) {
          const mid = (d.low + d.high) / 2; const slug = mid < 1000 ? 'lt1000' : mid < 5000 ? '1000-5000' : mid < 15000 ? '5000-15000' : 'gt15000';
          const r = wizard.querySelector(`[name=budget][value="${slug}"]`); if (r) r.checked = true;
        }
      } catch (e) { out.hidden = true; }
    }).observe(step3, { attributes: true, attributeFilter: ['class'] });
  }

  // ---------- Page « Estimer mes travaux » ----------
  const est = document.getElementById('estimator');
  if (est) {
    const REF = JSON.parse(document.getElementById('refData').textContent);
    const cat = () => (est.querySelector('[name=category]:checked') || {}).value;
    const g = guided(est, REF, cat, { answers: {} });
    est.querySelectorAll('[name=category]').forEach(r => r.addEventListener('change', () => { g.build(); est.querySelector('#estStep2').hidden = false; est.querySelector('#estStep2').scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
    if (cat()) { g.build(); est.querySelector('#estStep2').hidden = false; }
    const out = document.getElementById('estResult');
    est.addEventListener('submit', async e => {
      e.preventDefault();
      if (!cat()) return;
      const p = { category: cat(), ...g.read(), description: est.elements.description.value, postal_code: est.elements.postal_code.value };
      const b = est.querySelector('button[type=submit]'); b.disabled = true;
      out.hidden = false; out.innerHTML = '<p class="muted"><span class="spin"></span> Estimation en cours…</p>';
      out.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try {
        const d = await post('/api/ia/estimation', p);
        const q = new URLSearchParams({ categorie: p.category, prestation: p.item || '', qte: p.qty || '' });
        out.innerHTML = estimateHtml(d, { cta: `<a class="btn btn-accent btn-lg" href="/projet/nouveau?${q}">Recevoir jusqu’à 4 devis gratuits</a>` });
      } catch (err) { out.innerHTML = '<p class="neg">Estimation indisponible, réessayez.</p>'; }
      b.disabled = false;
    });
  }

  // ---------- Plan 2D ----------
  const plan = document.getElementById('planner');
  if (plan) {
    const F = JSON.parse(document.getElementById('furniture').textContent);
    const saved = JSON.parse(document.getElementById('savedLayout').textContent);
    const svg = document.getElementById('planSvg'), W = plan.querySelector('[name=width]'), L = plan.querySelector('[name=length]'), notes = document.getElementById('planNotes');
    let els = saved?.elements || [], sel = null;
    if (saved) { W.value = saved.width; L.value = saved.length; plan.querySelector('[name=room]').value = saved.room || ''; }
    const NS = 'http://www.w3.org/2000/svg';
    function draw() {
      const w = +W.value || 300, l = +L.value || 250, pad = 30;
      svg.setAttribute('viewBox', `${-pad} ${-pad} ${w + pad * 2} ${l + pad * 2}`);
      svg.innerHTML = '';
      const mk = (tag, attrs) => { const e = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v)); svg.append(e); return e; };
      for (let x = 0; x <= w; x += 50) mk('line', { x1: x, y1: 0, x2: x, y2: l, class: 'grid' });
      for (let y = 0; y <= l; y += 50) mk('line', { x1: 0, y1: y, x2: w, y2: y, class: 'grid' });
      mk('rect', { x: 0, y: 0, width: w, height: l, class: 'room' });
      mk('text', { x: w / 2, y: -10, class: 'dim' }).textContent = `${w} cm`;
      const t = mk('text', { x: -12, y: l / 2, class: 'dim', transform: `rotate(-90 -12 ${l / 2})` }); t.textContent = `${l} cm`;
      els.forEach((e, i) => {
        const g = document.createElementNS(NS, 'g'); g.setAttribute('class', `el el-${e.type}${sel === i ? ' sel' : ''}`); g.dataset.i = i;
        const r = document.createElementNS(NS, 'rect'); Object.entries({ x: e.x, y: e.y, width: e.w, height: e.h, rx: 3 }).forEach(([k, v]) => r.setAttribute(k, v));
        const tx = document.createElementNS(NS, 'text'); Object.entries({ x: e.x + e.w / 2, y: e.y + e.h / 2 + 4 }).forEach(([k, v]) => tx.setAttribute(k, v));
        tx.textContent = Math.min(e.w, e.h) >= 30 ? (F[e.type]?.label || e.type) : '';
        g.append(r, tx); svg.append(g);
      });
    }
    // Déplacement à la souris / au doigt (pas de 5 cm, contenu dans la pièce)
    let drag = null;
    const pt = ev => { const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY; return p.matrixTransform(svg.getScreenCTM().inverse()); };
    svg.addEventListener('pointerdown', ev => {
      const g = ev.target.closest('g.el'); if (!g) { sel = null; draw(); return; }
      sel = +g.dataset.i; const p = pt(ev); drag = { dx: p.x - els[sel].x, dy: p.y - els[sel].y }; svg.setPointerCapture(ev.pointerId); draw();
    });
    svg.addEventListener('pointermove', ev => {
      if (!drag || sel == null) return; const p = pt(ev), e = els[sel];
      e.x = Math.max(0, Math.min(+W.value - e.w, Math.round((p.x - drag.dx) / 5) * 5));
      e.y = Math.max(0, Math.min(+L.value - e.h, Math.round((p.y - drag.dy) / 5) * 5)); draw();
    });
    svg.addEventListener('pointerup', () => { drag = null; });
    plan.querySelector('#addEl').addEventListener('click', () => {
      const t = plan.querySelector('#elType').value, f = F[t]; els.push({ type: t, x: 0, y: 0, w: f.w, h: f.h }); sel = els.length - 1; draw();
    });
    plan.querySelector('#rotEl').addEventListener('click', () => { if (sel == null) return; const e = els[sel]; [e.w, e.h] = [e.h, e.w]; e.x = Math.min(e.x, +W.value - e.w); e.y = Math.min(e.y, +L.value - e.h); draw(); });
    plan.querySelector('#delEl').addEventListener('click', () => { if (sel == null) return; els.splice(sel, 1); sel = null; draw(); });
    plan.querySelector('#clearEl').addEventListener('click', () => { els = []; sel = null; draw(); });
    [W, L].forEach(i => i.addEventListener('input', draw));
    plan.querySelector('#suggest').addEventListener('click', async ev => {
      const items = [...plan.querySelectorAll('[name=wish]:checked')].map(i => i.value);
      if (!items.length) { notes.innerHTML = '<p class="neg">Cochez les éléments que vous voulez placer.</p>'; return; }
      ev.target.disabled = true; notes.innerHTML = '<p class="muted"><span class="spin"></span> Recherche d’un aménagement…</p>';
      try {
        const d = await post('/api/ia/plan', { room: plan.querySelector('[name=room]').value, width: W.value, length: L.value, items, wishes: plan.querySelector('[name=wishes]').value });
        els = d.elements; sel = null; draw();
        notes.innerHTML = `${d.source === 'ia' ? '<span class="badge badge-brand">Proposition IA</span>' : '<span class="badge">Proposition automatique</span>'}<ul>${(d.notes || []).map(n => `<li>${esc(n)}</li>`).join('')}</ul>`;
      } catch (e) { notes.innerHTML = '<p class="neg">Indisponible, réessayez.</p>'; }
      ev.target.disabled = false;
    });
    plan.querySelector('#png').addEventListener('click', () => {
      const data = new XMLSerializer().serializeToString(svg);
      const img = new Image(); const w = 1200, h = Math.round(w * (+L.value + 60) / (+W.value + 60));
      img.onload = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
        const a = document.createElement('a'); a.download = 'plan-batimatch.png'; a.href = c.toDataURL('image/png'); a.click(); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data.replace('<svg', `<svg width="${w}" height="${h}"`).replace(/class="grid"/g, 'stroke="#e5ded2" stroke-width="1"').replace(/class="room"/g, 'fill="none" stroke="#1c1a17" stroke-width="6"'));
    });
    const save = plan.querySelector('#savePlan');
    save?.addEventListener('click', async () => {
      const d = await post(save.dataset.url, { room: plan.querySelector('[name=room]').value, width: W.value, length: L.value, elements: els });
      if (d.ok) location.href = d.link;
    });
    draw();
  }
})();

// ---------- Atelier pro : devis avec TVA par ligne, bibliothèque de prix, modèles et suggestions de réponse ----------
(function () {
  const csrf = document.body.dataset.csrf;
  const eur = n => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  // Remplissage depuis la bibliothèque : unité, prix et TVA de la prestation choisie
  document.addEventListener('change', e => {
    const i = e.target; if (!i.matches('input[name=label][list]')) return;
    const o = [...document.getElementById(i.getAttribute('list')).options].find(x => x.value === i.value); if (!o) return;
    const line = i.closest('.qline');
    const set = (n, v) => { const el = line.querySelector(`[name=${n}]`); if (el && v != null && v !== '') el.value = v; };
    set('unit', o.dataset.unit); set('price', String(o.dataset.price).replace('.', ',')); set('vat', o.dataset.vat);
    line.closest('form').dispatchEvent(new Event('input'));
  });
  const f = document.getElementById('proQuoteForm');
  if (f) {
    const body = document.getElementById('plines'), tpl = document.getElementById('plineTpl');
    const num = v => parseFloat(String(v || '0').replace(',', '.')) || 0;
    function total() {
      let ht = 0, vat = 0;
      body.querySelectorAll('.pline').forEach(l => {
        const t = num(l.querySelector('[name=qty]').value) * num(l.querySelector('[name=price]').value);
        l.querySelector('.lt').textContent = eur(t); ht += t; vat += t * num(l.querySelector('[name=vat]').value) / 100;
      });
      document.getElementById('pHt').textContent = eur(ht); document.getElementById('pVat').textContent = eur(vat); document.getElementById('pTtc').textContent = eur(ht + vat);
    }
    const add = () => { body.append(tpl.content.cloneNode(true)); total(); };
    document.getElementById('addPline').onclick = add;
    body.addEventListener('click', e => { if (e.target.matches('.rm')) { e.target.closest('.pline').remove(); total(); } });
    f.addEventListener('input', total); f.addEventListener('change', total);
    add();
  }
  // Modèles de réponse et suggestion (courriels et messagerie de la plateforme)
  const tplSel = document.getElementById('tpl'), reply = document.getElementById('replyBody') || document.querySelector('.composer textarea');
  tplSel?.addEventListener('change', () => { if (tplSel.value && reply) { reply.value = tplSel.value; reply.focus(); } });
  const sug = document.getElementById('suggest');
  if (sug && reply && sug.dataset.url) sug.addEventListener('click', async () => {
    const msg = document.getElementById('suggestMsg'); sug.disabled = true; if (msg) msg.textContent = 'Rédaction…';
    try {
      const d = await fetch(sug.dataset.url, { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: '{}' }).then(r => r.json());
      reply.value = d.reply || ''; reply.focus();
      if (msg) msg.textContent = (d.source === 'ia' ? 'Suggestion de l’IA' : 'Modèle adapté au type de message') + (d.urgent ? ' · message urgent' : '') + ' : relisez avant d’envoyer.';
    } catch (e) { if (msg) msg.textContent = 'Indisponible.'; }
    sug.disabled = false;
  });
})();

// Boutons « Copier le lien » (partage)
document.addEventListener('click', e => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  const done = () => { const t = b.textContent; b.textContent = 'Lien copié ✓'; setTimeout(() => (b.textContent = t), 1800); };
  if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.copy).then(done, () => prompt('Copiez ce lien :', b.dataset.copy));
  else prompt('Copiez ce lien :', b.dataset.copy);
});
