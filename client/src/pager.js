// Slide pager from the design (wheel / swipe / keys / dots), as an attachable function.
// Order on every step: current text fades out -> brain glides across -> new text reveals.
export function attachPager(root, brain) {
  const ac = new AbortController();
  const opt = { signal: ac.signal };
  const slides = Array.from(root.querySelectorAll('.slide'));
  const dots = Array.from(root.querySelectorAll('.dot'));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DUR = reduce ? 1 : 1700;
  const names = ['top', 'how', 'analyze'];
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };
  let idx = 0, busy = false, lockUntil = 0, dead = false;

  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const block = (s) => s.querySelector('[data-reveal]');

  function setActive(i) {
    slides.forEach((s, k) => { s.classList.toggle('active', k === i); s.toggleAttribute('inert', k !== i); s.setAttribute('aria-hidden', k !== i); });
    dots.forEach((d, k) => d.setAttribute('aria-current', k === i ? 'true' : 'false'));
    try { history.replaceState(null, '', i === 0 ? location.pathname : '#' + names[i]); } catch (e) { /* ignore */ }
  }
  function show(i) { const b = block(slides[i]); if (b) { b.classList.remove('out'); b.classList.add('in'); } }

  function go(to, instant) {
    to = Math.max(0, Math.min(slides.length - 1, to));
    if (busy || to === idx) return;
    if (instant) { idx = to; brain.setProgress(to); setActive(to); show(to); return; }
    busy = true;
    const from = idx, leaving = block(slides[from]);
    if (leaving) { leaving.classList.remove('in'); leaving.classList.add('out'); }
    later(() => slides[from].classList.remove('active'), 380);
    const dist = Math.abs(to - from), dur = DUR * (dist > 1 ? 1.35 : 1), delay = 380, start = performance.now() + delay;
    let done = false;
    function finish() {
      if (done || dead) return; done = true;
      brain.setProgress(to);
      idx = to; setActive(to); show(to);
      if (leaving) leaving.classList.remove('out');
      busy = false; lockUntil = performance.now() + 450;
    }
    (function step(now) {
      if (done || dead) return;
      const t = Math.max(0, Math.min(1, (now - start) / dur));
      brain.setProgress(from + (to - from) * ease(t));
      if (t < 1) requestAnimationFrame(step);
    })(performance.now());
    later(finish, delay + dur + 30);
  }

  function canScrollInside(dir) {
    const el = slides[idx];
    if (el.scrollHeight - el.clientHeight < 24) return false;
    return dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 2 : el.scrollTop > 0;
  }
  addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) < 6) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    if (canScrollInside(dir)) return;
    e.preventDefault();
    if (busy || performance.now() < lockUntil) return;
    go(idx + dir);
  }, { passive: false, signal: ac.signal });

  addEventListener('keydown', (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'PageDown' || (k === ' ' && !e.shiftKey)) { if (!canScrollInside(1)) { e.preventDefault(); go(idx + 1); } }
    else if (k === 'ArrowUp' || k === 'PageUp' || (k === ' ' && e.shiftKey)) { if (!canScrollInside(-1)) { e.preventDefault(); go(idx - 1); } }
    else if (k === 'Home') go(0); else if (k === 'End') go(slides.length - 1);
  }, opt);

  let ty = null;
  addEventListener('touchstart', (e) => { ty = e.touches[0].clientY; }, { passive: true, signal: ac.signal });
  addEventListener('touchend', (e) => {
    if (ty == null) return;
    const dy = ty - e.changedTouches[0].clientY; ty = null;
    if (Math.abs(dy) < 50) return;
    const dir = dy > 0 ? 1 : -1;
    if (canScrollInside(dir)) return;
    go(idx + dir);
  }, { passive: true, signal: ac.signal });

  dots.forEach((d, k) => d.addEventListener('click', () => go(k), opt));

  const hash = { '#how': 1, '#analyze': 2 }[location.hash];
  setActive(0);
  if (hash) go(hash, true); else { brain.setProgress(0); later(() => show(0), 600); }

  return {
    go,
    destroy() { dead = true; ac.abort(); timers.forEach(clearTimeout); },
  };
}
