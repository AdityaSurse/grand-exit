/* Grand Exit panel: GE.panel(el, handlers) -> { set(state) }
   handlers: fire(id), back(), capture(), close(), select(id, side), leave(bool) */
window.GE = window.GE || {};
{
const star = (n, r1, r2) => [...Array(n * 2)].map((_, i) => { const a = i * Math.PI / n - Math.PI / 2, r = (i % 2 ? r2 : r1) * (i % 4 === 0 ? 1 : .94); return `${(64 + r * Math.cos(a)).toFixed(1)},${(64 + r * Math.sin(a)).toFixed(1)}`; }).join(' ');
/* Logo: a door kicked open in a burst */
GE.logo = `<svg viewBox="0 0 128 128" aria-hidden="true"><polygon points="${star(12, 63, 46)}" fill="#14110f"/><polygon points="${star(12, 55, 41)}" fill="#ffd400"/><path d="M42 28h44v72H42z" fill="#14110f"/><path d="M49 35h30v58H49z" fill="#fff"/><path d="M79 35 58 45v58l21-10z" fill="#f0302b"/><circle cx="64" cy="73" r="3.6" fill="#14110f"/></svg>`;
GE.panel = (el, on = {}) => {
  let side = 'heroes', sel = { heroes: 1, villains: 1 }, mode = 'ready';
  el.className = 'ge heroes'; el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'Grand Exit');
  el.innerHTML = `<div class="ge-top">${GE.logo}<b>Grand Exit</b><button data-x="close" aria-label="Close panel"><svg viewBox="0 0 20 20"><path d="M3 3l14 14M17 3 3 17" stroke="currentColor" stroke-width="4"/></svg></button></div>
  <div class="ge-sides"><button data-side="heroes"><span>Heroes</span></button><button data-side="villains"><span>Villains</span></button></div>
  <div class="ge-grid"></div><div class="ge-info" aria-live="polite"><h3></h3><p></p><p></p></div>
  <button class="ge-go" data-x="go"><i></i><span></span></button>
  <div class="ge-row"><button data-x="dice">Surprise me</button><button data-x="capture">Retake room</button></div>
  <label class="ge-opt">Leave the call after I vanish<input type="checkbox" id="ge-leave"></label><div class="ge-wipe"></div>`;
  const $ = q => el.querySelector(q), cur = () => GE.powers[side][sel[side]];
  const draw = () => {
    el.classList.toggle('villains', side === 'villains'); el.classList.toggle('heroes', side === 'heroes');
    el.querySelectorAll('[data-side]').forEach(b => b.setAttribute('aria-pressed', b.dataset.side === side));
    $('.ge-grid').innerHTML = GE.powers[side].map((p, i) => `<button class="ge-tile" data-i="${i}" aria-label="${p.name}" title="${p.name}" aria-pressed="${i === sel[side]}"><span>${GE.svg(p.id)}</span><kbd>${i + 1}</kbd></button>`).join('');
    info();
  };
  const info = () => { const p = cur(), h = el.querySelectorAll('.ge-info h3,.ge-info p'); h[0].textContent = p.name; h[1].textContent = p.gesture; h[2].textContent = p.exit; $('.ge-go span').textContent = { ready: 'Vanish', firing: 'Vanishing', gone: 'Come back', capture: 'Step out of frame' }[mode]; $('.ge-go').disabled = mode === 'firing' || mode === 'capture'; if (mode !== 'firing') $('.ge-go').style.setProperty('--p', 0); };
  const pick = i => { sel[side] = i; el.querySelectorAll('.ge-tile').forEach((b, j) => b.setAttribute('aria-pressed', j === i)); info(); on.select?.(cur().id, side); };
  const flip = (to, i) => { if (to === side) { if (i != null) pick(i); return; } const w = $('.ge-wipe'); w.style.background = to === 'villains' ? '#7df03a' : '#f0302b'; w.classList.remove('run'); void w.offsetWidth; w.classList.add('run'); setTimeout(() => { side = to; if (i != null) sel[side] = i; draw(); on.select?.(cur().id, side); }, matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 230); };
  el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.side) return flip(b.dataset.side); if (b.dataset.i) { if (mode === 'firing' || mode === 'capture') return; pick(+b.dataset.i); return on.fire?.(cur()); } const x = b.dataset.x; if (x === 'go') mode === 'gone' ? on.back?.() : on.fire?.(cur()); if (x === 'capture') on.capture?.(); if (x === 'close') on.close?.(); if (x === 'dice' && mode !== 'firing' && mode !== 'capture') { const n = Math.floor(Math.random() * 16), s = n < 8 ? 'heroes' : 'villains', same = s === side; flip(s, n % 8); setTimeout(() => on.fire?.(cur()), same ? 60 : 420); } });
  $('#ge-leave').addEventListener('change', e => on.leave?.(e.target.checked));
  addEventListener('keydown', e => { if (!e.altKey || !e.shiftKey) return; const n = /^Digit(\d)$/.exec(e.code)?.[1]; if (n === '0') on.back?.(); else if (n && n < 9) { if (mode !== 'firing' && mode !== 'capture') { pick(n - 1); on.fire?.(cur()); } } else if (e.code === 'KeyV') flip(side === 'heroes' ? 'villains' : 'heroes'); else if (e.code === 'KeyB') on.capture?.(); else return; e.preventDefault(); });
  draw();
  return { mode(m) { mode = m; info(); }, progress(p) { $('.ge-go').style.setProperty('--p', p); }, current: cur, flip, pick };
};
}
