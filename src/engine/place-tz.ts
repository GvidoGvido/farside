// The time zone of the place you are looking from (a destination you travelled to, not this device's): clocks, rise and
// set times and the guide all speak in it, so the hours read on screen match the day or night you see.
let known: { tz: string; lat: number; lon: number } | null = null;

/** Remember a place's time zone (the forecast names it). */
export function setPlaceTz(tz: string, lat: number, lon: number) {
  try { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); known = { tz, lat, lon }; } catch { /* not a zone this browser knows */ }
}

/** The time zone at lat/lon: the forecast's zone if it is for here, else the nearest whole hour from the longitude. */
export function placeTz(lat: number, lon: number): string {
  if (known && Math.abs(known.lat - lat) < 0.5 && Math.abs(known.lon - lon) < 0.5) return known.tz;
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // at home the device's own zone is right (daylight saving included)
  const off = -new Date().getTimezoneOffset() / 60, h = Math.round(lon / 15);
  if (Math.abs(off - lon / 15) < 1.5) return device;
  return h === 0 ? "UTC" : `Etc/GMT${h > 0 ? "-" : "+"}${Math.abs(h)}`; // Etc/GMT signs are inverted
}
