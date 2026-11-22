// The arrival screen: shown while a place is being built (your surroundings in 3D, the sky over them), so you
// arrive to a finished view instead of watching it sharpen. Waits until everything in view has loaded.
type Bd = { progress: number; placedFor: { lat: number; lon: number; t: number } };
const bd = () => (window as unknown as { __bd?: Bd }).__bd;

/** `at`: the place being built; the old place's finished view doesn't count. */
export function arrive(title: string, sub: string, opts: { maxMs?: number; minMs?: number; at?: { lat: number; lon: number } } = {}): Promise<void> {
  const maxMs = opts.maxMs ?? 30000, minMs = opts.minMs ?? 0;
  document.getElementById('building')?.remove();
  const veil = document.createElement('div'); veil.id = 'building';
  // a slowly turning wireframe globe; an orbit fills around it as the place is built, a satellite riding its edge
  const meridians = [0, 1, 2, 3, 4, 5].map((i) => `<ellipse class="mer" cx="60" cy="60" rx="26" ry="26" style="animation-delay:${(-i * 6) / 6}s"/>`).join('');
  veil.innerHTML = `<div><svg class="ld" viewBox="0 0 120 120" aria-hidden="true">
    <defs><linearGradient id="ldg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4c8df6"/><stop offset=".55" stop-color="#8ab4f8"/><stop offset="1" stop-color="#cfeaff"/></linearGradient>
    <radialGradient id="ldglow"><stop offset="0" stop-color="rgba(138,180,248,.28)"/><stop offset="1" stop-color="rgba(138,180,248,0)"/></radialGradient></defs>
    <circle cx="60" cy="60" r="46" fill="url(#ldglow)"/>
    <circle class="orbit" cx="60" cy="60" r="52"/>
    <circle class="arc" cx="60" cy="60" r="52" pathLength="100"/>
    <g class="globe"><circle cx="60" cy="60" r="26"/>${meridians}<ellipse cx="60" cy="60" rx="26" ry="8"/><line x1="34" y1="60" x2="86" y2="60"/></g>
    <circle class="sat" cx="60" cy="8" r="2.6"/>
  </svg><b></b><span></span><small></small></div>`;
  veil.querySelector('b')!.textContent = title; veil.querySelector('span')!.textContent = sub;
  document.body.append(veil);
  const arc = veil.querySelector('.arc') as SVGCircleElement, sat = veil.querySelector('.sat') as SVGCircleElement, pct = veil.querySelector('small') as HTMLElement, t0 = performance.now();
  let drawn = 0;
  return new Promise<void>((res) => {
    const tick = () => {
      if (!veil.isConnected) { res(); return; }
      const el = performance.now() - t0, b = bd();
      const here = !opts.at || (!!b && Math.abs(b.placedFor.lat - opts.at.lat) < 1e-4 && Math.abs(b.placedFor.lon - opts.at.lon) < 1e-4 && b.placedFor.t > t0 - 50);
      const p = here ? b?.progress ?? 0.02 : 0.02;
      const shown = Math.max(p, Math.min(0.3, el / 20000));
      drawn += (shown - drawn) * 0.08; // eases toward the real figure, never jumps
      arc.style.strokeDasharray = `${(drawn * 100).toFixed(2)} 100`;
      const a = (drawn * 360 - 90) * Math.PI / 180; sat.setAttribute('cx', (60 + 52 * Math.cos(a)).toFixed(2)); sat.setAttribute('cy', (60 + 52 * Math.sin(a)).toFixed(2));
      pct.textContent = `${Math.round(shown * 100)}%`;
      // everything in view finished (not just most of it), so nothing is still sharpening as you arrive
      if ((p >= 0.995 && el > minMs) || el > maxMs) {
        setTimeout(() => { veil.classList.add('done'); setTimeout(() => veil.remove(), 1400); res(); }, 700);
        return;
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
}
