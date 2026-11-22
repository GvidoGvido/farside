// The arrival screen: shown while a place is being built (your surroundings in 3D, the sky over them), so you
// arrive to a finished view instead of watching it sharpen. Waits until everything in view has loaded.
type Bd = { progress: number };
const bd = () => (window as unknown as { __bd?: Bd }).__bd;

export function arrive(title: string, sub: string, opts: { maxMs?: number; minMs?: number } = {}): Promise<void> {
  const maxMs = opts.maxMs ?? 45000, minMs = opts.minMs ?? 0;
  document.getElementById('building')?.remove();
  const veil = document.createElement('div'); veil.id = 'building';
  veil.innerHTML = '<div><b></b><span></span><i><em></em></i><small></small></div>';
  veil.querySelector('b')!.textContent = title; veil.querySelector('span')!.textContent = sub;
  document.body.append(veil);
  const bar = veil.querySelector('em') as HTMLElement, pct = veil.querySelector('small') as HTMLElement, t0 = performance.now();
  return new Promise<void>((res) => {
    const tick = () => {
      if (!veil.isConnected) { res(); return; }
      const el = performance.now() - t0, p = bd()?.progress ?? 0.02;
      const shown = Math.max(p, Math.min(0.3, el / 20000));
      bar.style.width = `${Math.round(shown * 100)}%`; pct.textContent = `${Math.round(shown * 100)}%`;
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
