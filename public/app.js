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

  // Ville à partir du code postal (API publique geo.api.gouv.fr ; saisie manuelle si indisponible)
  const cp = document.getElementById('postal_code'), city = document.getElementById('city'), dl = document.getElementById('cities');
  cp.addEventListener('input', async () => {
    cp.value = cp.value.replace(/\D/g, '').slice(0, 5);
    if (cp.value.length !== 5) return;
    try {
      const r = await fetch(`https://geo.api.gouv.fr/communes?codePostal=${cp.value}&fields=nom`);
      const list = await r.json();
      dl.innerHTML = list.map(c => `<option value="${c.nom}">`).join('');
      if (list.length === 1 || (list.length && !city.value)) city.value = list[0].nom;
      saveDraft();
    } catch (e) { /* hors ligne : saisie manuelle */ }
  });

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
