// Visible passes of the space stations over the observer, predicted from their live orbits (TLEs).
// A pass is visible when the station is above 10°, still in sunlight, while your sky is dark.
import * as THREE from 'three';
import { DEG, altAz, satTopo, compass, type Observer, type Sat } from './astro.js';

const EARTH_R = 6371;
/** Low-precision Sun direction (equatorial, unit vector), good to ~0.01°: plenty for shadows. */
export function sunDir(d: Date) {
  const n = (d.getTime() - Date.UTC(2000, 0, 1, 12)) / 864e5;
  const L = (280.46 + 0.9856474 * n) * DEG, g = (357.528 + 0.9856003 * n) * DEG;
  const lam = L + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG, eps = (23.439 - 4e-7 * n) * DEG;
  return new THREE.Vector3(Math.cos(lam), Math.cos(eps) * Math.sin(lam), Math.sin(eps) * Math.sin(lam));
}
/** Is the satellite (geocentric position, km, equatorial) outside Earth's shadow? Cylindrical shadow model. */
function sunlit(geo: THREE.Vector3, sun: THREE.Vector3) {
  const along = geo.dot(sun);
  if (along > 0) return true;
  return geo.clone().addScaledVector(sun, -along).length() > EARTH_R;
}
export type Pass = { sat: Sat; rise: Date; peak: Date; set: Date; maxAlt: number; riseDir: string; peakDir: string; setDir: string; track: THREE.Vector3[]; visible: boolean };

/** Next pass starting within `minutes` (or happening now). Steps of 10 s. */
export function nextPass(sat: Sat, from: Date, obs: Observer, minutes = 30): Pass | null {
  const step = 10e3, end = from.getTime() + minutes * 60e3;
  let rise: Date | null = null, peak: Date | null = null, maxAlt = -90, track: THREE.Vector3[] = [], lit = 0, n = 0;
  const v = new THREE.Vector3();
  // observer position (geocentric, equatorial-of-date approximation) for sunlit test
  for (let t = from.getTime() - 6 * 60e3; t < end + 15 * 60e3; t += step) {
    const d = new Date(t), p = satTopo(sat, d, obs, v); if (!p) return null;
    const dir = p.clone().normalize(), aa = altAz(dir, d, obs);
    if (aa.alt > 10) {
      if (!rise) { if (t > end) break; rise = d; }
      track.push(dir); n++;
      if (aa.alt > maxAlt) { maxAlt = aa.alt; peak = d; }
      // geocentric satellite position = observer + topocentric vector
      const geo = obsGeo(obs, d).add(p.clone());
      if (sunlit(geo, sunDir(d))) lit++;
    } else if (rise) {
      if (t < from.getTime()) { rise = null; peak = null; maxAlt = -90; track = []; lit = 0; n = 0; continue; } // that pass is already over
      const sunAlt = altAz(sunDir(peak!), peak!, obs).alt;
      const dirAt = (dd: Date) => compass(altAz(satTopo(sat, dd, obs, new THREE.Vector3())!.normalize(), dd, obs).az);
      return { sat, rise, peak: peak!, set: d, maxAlt, riseDir: dirAt(rise), peakDir: dirAt(peak!), setDir: dirAt(new Date(t - step)), track, visible: lit > n * 0.3 && sunAlt < -4 };
    }
  }
  return null;
}
function obsGeo(obs: Observer, d: Date) {
  // same frame as satTopo (equator of date, before precession correction): close enough for a shadow test
  const gmst = (280.46061837 + 360.98564736629 * ((d.getTime() - Date.UTC(2000, 0, 1, 12)) / 864e5)) * DEG;
  const lst = gmst + obs.lon * DEG, phi = obs.lat * DEG;
  return new THREE.Vector3(EARTH_R * Math.cos(phi) * Math.cos(lst), EARTH_R * Math.cos(phi) * Math.sin(lst), EARTH_R * Math.sin(phi));
}
