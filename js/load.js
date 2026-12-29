// Loading feedback, the same everywhere:
//  - task(label): a thin bar across the top of the window while something takes time. It fills as the work reports how far it
//    is (t.set(0..1)); work that can't tell moves a stripe instead. Several at once share the bar. t.done() when finished.
//  - skel(kind): grey placeholders shaped like a page or panel while it loads (animated unless reduced motion is asked for).
const jobs = new Map();
let seq = 0, el = null, hideT = 0;

export function task(label) {
  const id = ++seq; jobs.set(id, { p: null, label }); paint();
  return {
    set(p) { const j = jobs.get(id); if (j) { j.p = Math.max(0, Math.min(1, +p || 0)); paint(); } },
    label(t) { const j = jobs.get(id); if (j) { j.label = t; paint(); } },
    done() { if (jobs.delete(id)) paint(); },
  };
}
// a task for a promise: shown while it runs
export function track(label, promise) { const t = task(label); Promise.resolve(promise).finally(() => t.done()); return promise; }

function paint() {
  if (!el) {
    el = document.createElement('div'); el.id = 'tprog'; el.className = 'tprog'; el.setAttribute('role', 'progressbar');
    el.innerHTML = '<i></i>'; document.body.appendChild(el);
  }
  const L = [...jobs.values()];
  clearTimeout(hideT);
  if (!L.length) {
    // fill up, then fade out
    el.classList.remove('ind'); el.firstChild.style.transform = 'scaleX(1)';
    hideT = setTimeout(() => { el.classList.remove('on'); el.firstChild.style.transform = 'scaleX(0)'; }, 350);
    el.removeAttribute('aria-valuenow'); el.setAttribute('aria-hidden', 'true');
    return;
  }
  const p = L.every(j => j.p != null) ? L.reduce((s, j) => s + j.p, 0) / L.length : null;
  el.classList.add('on'); el.classList.toggle('ind', p == null); el.removeAttribute('aria-hidden');
  el.setAttribute('aria-label', L.map(j => j.label).join(' · '));
  if (p != null) { el.firstChild.style.transform = 'scaleX(' + Math.max(0.02, Math.min(1, p)).toFixed(4) + ')'; el.setAttribute('aria-valuenow', Math.round(p * 100)); }
  else { el.firstChild.style.transform = ''; el.removeAttribute('aria-valuenow'); }
}

// placeholders
const B = (w, h, cls = '') => '<span class="sk' + cls + '" style="width:' + w + ';height:' + h + '"></span>';
const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const PAGES = {
  coach: () => '<div class="skw">' + B('120px', '22px') +
    '<div class="sk-g4">' + rows(4, () => '<div class="sk-card">' + B('72px', '72px', ' sq') + B('55%', '18px') + B('35%', '12px') + B('92%', '11px') + B('80%', '11px') + B('100%', '38px', ' bt') + '</div>') + '</div>' +
    B('160px', '22px') + rows(3, () => '<div class="sk-line">' + B('40px', '40px', ' sq') + B('40%', '14px') + B('60px', '24px') + B('90px', '14px') + '</div>') + '</div>',
  report: () => '<div class="skw">' + '<div class="sk-g2">' + rows(2, () => '<div class="sk-card">' + B('40px', '40px', ' sq') + B('50%', '28px') + B('80%', '8px') + '</div>') + '</div>' + rows(6, () => '<div class="sk-line">' + B('22px', '22px', ' sq') + B('45%', '12px') + B('20px', '12px') + B('20px', '12px') + '</div>') + '</div>',
  library: () => '<div class="skw">' + rows(7, () => '<div class="sk-line lib">' + B('96px', '96px', ' sq') + '<span class="sk-col">' + B('55%', '15px') + B('35%', '12px') + B('25%', '12px') + '</span>' + B('70px', '30px') + '</div>') + '</div>',
  stats: () => '<div class="skw">' + '<div class="sk-g4">' + rows(4, () => '<div class="sk-card">' + B('45%', '12px') + B('60%', '30px') + B('80%', '10px') + '</div>') + '</div>' + '<div class="sk-card">' + B('30%', '16px') + B('100%', '180px') + '</div>' + '<div class="sk-g2">' + rows(2, () => '<div class="sk-card">' + B('40%', '16px') + B('100%', '120px') + '</div>') + '</div></div>',
  tactics: () => '<div class="skw">' + B('140px', '22px') + B('70%', '13px') + '<div class="sk-g3">' + rows(6, () => '<div class="sk-card">' + B('60%', '16px') + B('90%', '11px') + B('40%', '11px') + '</div>') + '</div></div>',
  panel: () => '<div class="skw">' + B('60%', '20px') + B('40%', '12px') + '<div class="sk-card">' + B('48px', '48px', ' sq') + B('90%', '12px') + B('75%', '12px') + '</div>' + rows(5, () => '<div class="sk-line">' + B('22px', '22px', ' sq') + B('55%', '12px') + B('40px', '12px') + '</div>') + '</div>',
};
export function skel(kind) { return '<div class="skel" aria-hidden="true">' + (PAGES[kind] || PAGES.panel)() + '</div><span class="sr-only" role="status">Loading…</span>'; }
