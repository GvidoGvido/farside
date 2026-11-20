// Tasteful haptics. Hands have no motors, so this only fires for Quest controllers
// (gamepad.hapticActuators) and Android phones (navigator.vibrate). Short, soft, rare.
type Pulse = { pulse?: (intensity: number, ms: number) => Promise<boolean> };
let session: XRSession | null = null;
export const haptics = {
  attach(s: XRSession | null) { session = s; },
  /** one soft pulse on every connected controller */
  pulse(intensity: number, ms: number) {
    if (session) for (const src of session.inputSources) { const a = (src.gamepad as unknown as { hapticActuators?: Pulse[] })?.hapticActuators?.[0]; a?.pulse?.(intensity, ms); }
    else if ('vibrate' in navigator && matchMedia('(pointer: coarse)').matches) { try { navigator.vibrate(Math.max(8, ms * intensity)); } catch { /* ignore */ } }
  },
  /** a faint tick when something locks on */
  lock() { this.pulse(0.12, 14); },
  /** a gentle double-tap when a panel opens */
  open() { this.pulse(0.25, 22); setTimeout(() => this.pulse(0.15, 18), 110); },
  /** a slow swell under the "bring it closer" moment */
  swell() { [0.05, 0.09, 0.14, 0.2, 0.26, 0.18, 0.1].forEach((v, i) => setTimeout(() => this.pulse(v, 60), i * 160)); },
  /** dock buttons */
  press() { this.pulse(0.35, 12); },
};
