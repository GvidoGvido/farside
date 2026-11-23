// Astronomy core: time, precession, observer frame, ephemeris interpolation, satellites.
// Frames: data is ICRF/J2000 equatorial (x→RA 0h, y→RA 6h, z→north celestial pole).
// Three.js scene frame: x = east, y = up, z = south (so -z = north), before the alignment yaw.
import * as THREE from 'three';
import { twoline2satrec, propagate, type SatRec } from 'satellite.js';
import type { Ephemeris, Tle } from './data.js';

export const DEG = Math.PI / 180;
export const AU_KM = 149597870.7;
export const LIGHT_KM_S = 299792.458;
export const EARTH_R_KM = 6378.137;
export const PC_TO_LY = 3.261563777;

export type Observer = { lat: number; lon: number; label: string; source: 'gps' | 'timezone' | 'default' | 'saved' | 'offline' | 'travel' };

export const julian = (d: Date) => d.getTime() / 86400000 + 2440587.5;
/** Greenwich mean sidereal time, radians. */
export function gmst(d: Date): number {
  const T = (julian(d) - 2451545.0) / 36525;
  let g = 280.46061837 + 360.98564736629 * (julian(d) - 2451545.0) + 0.000387933 * T * T - (T * T * T) / 38710000;
  g = ((g % 360) + 360) % 360;
  return g * DEG;
}

/** IAU 1976 precession, J2000 → mean equator/equinox of date. */
export function precessionMatrix(d: Date, out = new THREE.Matrix4()): THREE.Matrix4 {
  const T = (julian(d) - 2451545.0) / 36525;
  const as = DEG / 3600;
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T ** 3) * as;
  const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T ** 3) * as;
  const th = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T ** 3) * as;
  const a = new THREE.Matrix4().makeRotationZ(z);
  const b = new THREE.Matrix4().makeRotationY(-th);
  const c = new THREE.Matrix4().makeRotationZ(zeta);
  return out.copy(a).multiply(b).multiply(c);
}

/**
 * ICRF → scene matrix for an observer at `obs` at time `d`, with heading offset `yaw` (radians about up).
 * scene = Yaw · B(lat) · Rz(-LST) · P
 */
export function skyMatrix(d: Date, obs: Observer, yaw: number, out = new THREE.Matrix4()): THREE.Matrix4 {
  const lst = gmst(d) + obs.lon * DEG;
  const phi = obs.lat * DEG, s = Math.sin(phi), c = Math.cos(phi);
  // rows: east = y1 ; up = c·x1 + s·z1 ; south(+z) = -(north) = s·x1 - c·z1
  const B = new THREE.Matrix4().set(
    0, 1, 0, 0,
    c, 0, s, 0,
    s, 0, -c, 0,
    0, 0, 0, 1,
  );
  const R = new THREE.Matrix4().makeRotationZ(-lst);
  const Y = new THREE.Matrix4().makeRotationY(yaw);
  return out.copy(Y).multiply(B).multiply(R).multiply(precessionMatrix(d));
}

/** Observer position, km, in ICRF (geocentric), spherical Earth. */
export function observerIcrf(d: Date, obs: Observer, out = new THREE.Vector3()): THREE.Vector3 {
  const lst = gmst(d) + obs.lon * DEG, phi = obs.lat * DEG;
  out.set(Math.cos(phi) * Math.cos(lst), Math.cos(phi) * Math.sin(lst), Math.sin(phi)).multiplyScalar(EARTH_R_KM);
  const Pinv = precessionMatrix(d).invert();
  return out.applyMatrix4(Pinv);
}

/** Alt/az (degrees) of an ICRF direction for this observer (yaw-free). */
export function altAz(dirIcrf: THREE.Vector3, d: Date, obs: Observer) {
  const v = dirIcrf.clone().normalize().applyMatrix4(skyMatrix(d, obs, 0));
  const alt = Math.asin(THREE.MathUtils.clamp(v.y, -1, 1)) / DEG;
  const az = ((Math.atan2(v.x, -v.z) / DEG) + 360) % 360; // 0 = north, 90 = east
  return { alt, az };
}
export const compass = (az: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(az / 45) % 8];

// ---------------------------------------------------------------- ephemeris
export type BodyState = { name: string; kind: string; geo: THREE.Vector3; topo: THREE.Vector3; distKm: number };
export function bodyAt(eph: Ephemeris, idx: number, d: Date, obs: Observer, out?: BodyState): BodyState {
  const b = eph.bodies[idx];
  const t0 = Date.parse(eph.start + 'T00:00:00Z');
  let f = (d.getTime() - t0) / 86400000 / eph.stepDays;
  // an invalid date would make every index NaN and throw mid-frame: the table's start instead
  if (!Number.isFinite(f)) f = 0;
  const i = Math.max(0, Math.min(b.km.length - 2, Math.floor(f)));
  const k = Math.max(0, Math.min(1, f - i));
  const a = b.km[i], c = b.km[i + 1];
  const st = out || { name: b.name, kind: b.kind, geo: new THREE.Vector3(), topo: new THREE.Vector3(), distKm: 0 };
  st.geo.set(a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k, a[2] + (c[2] - a[2]) * k);
  st.topo.copy(st.geo).sub(observerIcrf(d, obs));
  st.distKm = st.topo.length();
  return st;
}
export const ephemerisInRange = (eph: Ephemeris, d: Date) => {
  const t0 = Date.parse(eph.start + 'T00:00:00Z');
  const days = (d.getTime() - t0) / 86400000;
  return days >= 0 && days <= (eph.bodies[0].km.length - 1) * eph.stepDays;
};

/** Fraction of the disc lit (0..1) for a body given Sun and body geocentric vectors. */
export function illumination(body: THREE.Vector3, sun: THREE.Vector3): number {
  const toSun = sun.clone().sub(body).normalize(), toEarth = body.clone().negate().normalize();
  return (1 + toSun.dot(toEarth)) / 2;
}
export function moonPhaseName(illum: number, waxing: boolean): string {
  if (illum < 0.03) return 'New moon';
  if (illum > 0.97) return 'Full moon';
  if (Math.abs(illum - 0.5) < 0.06) return waxing ? 'First quarter' : 'Last quarter';
  return (illum < 0.5 ? (waxing ? 'Waxing crescent' : 'Waning crescent') : waxing ? 'Waxing gibbous' : 'Waning gibbous');
}

// ---------------------------------------------------------------- satellites
export type Sat = { name: string; rec: SatRec; intl: string };
export const loadSats = (t: Tle) => t.sats.map((s) => ({ name: s.n, rec: twoline2satrec(s.l1, s.l2), intl: s.l1.slice(9, 17).trim() }));
/** Topocentric ICRF vector (km) of a satellite, or null if propagation fails. TEME ≈ equator of date. */
export function satTopo(sat: Sat, d: Date, obs: Observer, out = new THREE.Vector3()): THREE.Vector3 | null {
  const pv = propagate(sat.rec, d);
  const p = pv && typeof pv.position === 'object' ? pv.position : null;
  if (!p) return null;
  const lst = gmst(d) + obs.lon * DEG, phi = obs.lat * DEG;
  out.set(p.x - EARTH_R_KM * Math.cos(phi) * Math.cos(lst), p.y - EARTH_R_KM * Math.cos(phi) * Math.sin(lst), p.z - EARTH_R_KM * Math.sin(phi));
  return out.applyMatrix4(precessionMatrix(d).invert());
}
export function satAltitudeKm(sat: Sat, d: Date): number | null {
  const pv = propagate(sat.rec, d);
  const p = pv && typeof pv.position === 'object' ? pv.position : null;
  return p ? Math.hypot(p.x, p.y, p.z) - EARTH_R_KM : null;
}
export function satSpeed(sat: Sat, d: Date): number | null {
  const pv = propagate(sat.rec, d);
  const v = pv && typeof pv.velocity === 'object' ? pv.velocity : null;
  return v ? Math.hypot(v.x, v.y, v.z) : null;
}

// ---------------------------------------------------------------- stars
/** B-V colour index → linear-ish RGB (Ballesteros 2012 temperature + blackbody approximation). */
export function bvToTemp(bv: number) { return 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)); }
export function tempToRgb(T: number): [number, number, number] {
  const t = T / 100;
  let r: number, g: number, b: number;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  const cl = (v: number) => Math.max(0, Math.min(255, v)) / 255;
  return [cl(r), cl(g), cl(b)];
}
export function spectralWord(sp: string | undefined, T: number): string {
  const c = (sp || '').trim()[0];
  const m: Record<string, string> = { O: 'blue supergiant-class', B: 'blue-white', A: 'white', F: 'yellow-white', G: 'yellow, Sun-like', K: 'orange', M: 'red' };
  return (c && m[c]) || (T > 10000 ? 'blue-white' : T > 7500 ? 'white' : T > 6000 ? 'yellow-white' : T > 5200 ? 'yellow' : T > 3700 ? 'orange' : 'red');
}
