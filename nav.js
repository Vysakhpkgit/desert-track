// Navigation logic. No page code here, so it can be tested on its own.
const Nav = (() => {
  const R = 6371008.8, RAD = Math.PI / 180;
  const norm = d => ((d % 360) + 360) % 360;
  function dist(a, b) {
    const p = a.lat * RAD, q = b.lat * RAD, x = Math.sin((q - p) / 2), y = Math.sin((b.lon - a.lon) * RAD / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x * x + Math.cos(p) * Math.cos(q) * y * y)));
  }
  function bearing(a, b) {
    const p = a.lat * RAD, q = b.lat * RAD, l = (b.lon - a.lon) * RAD;
    return norm(Math.atan2(Math.sin(l) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(l)) / RAD);
  }
  // Flat offset in metres (x east, y north) from o
  const offset = (p, o) => ({ x: (p.lon - o.lon) * RAD * R * Math.cos(o.lat * RAD), y: (p.lat - o.lat) * RAD * R });
  // p.gap = the line from the previous point was NOT recorded
  const length = pts => pts.reduce((s, p, i) => i && !p.gap ? s + dist(pts[i - 1], p) : s, 0);

  // Decides whether a GPS fix becomes part of the route. Returns the point or null.
  function accept(fix, last, resumed) {
    if (!(fix.acc >= 0 && fix.acc <= 40)) return null;
    if (!last) return fix.acc <= 20 ? { ...fix, gap: false } : null;   // wait for a good start point
    const dt = (fix.t - last.t) / 1000, d = dist(last, fix);
    if (dt <= 0 || d < Math.max(12, Math.min(fix.acc, 25))) return null; // standing still / GPS noise
    if (fix.speed != null && fix.speed >= 0 && fix.speed < 0.4 && d < 40) return null;
    if (d / dt > 70) return null;                                        // GPS jump
    return { ...fix, gap: d > 250 || (resumed && d > 60) };
  }

  const OFF = 40, ARRIVE = 25;
  // Guides along a recorded track to its last point (or first, if reversed).
  function guide(src, reversed) {
    if (!src.length) return null;
    let pts = src.length === 1 ? [src[0], { ...src[0], gap: false }] : src.slice();
    if (reversed) pts = pts.map((p, i) => ({ ...p, gap: i + 1 < pts.length ? !!pts[i + 1].gap : false })).reverse();
    const n = pts.length, left = new Float64Array(n), end = pts[n - 1];
    for (let i = n - 2; i >= 0; i--) left[i] = left[i + 1] + dist(pts[i], pts[i + 1]);
    function at(target) {
      let lo = 0, hi = n - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (left[m] <= target) hi = m; else lo = m + 1; }
      if (!lo) return pts[0];
      const a = pts[lo - 1], b = pts[lo], span = left[lo - 1] - left[lo], f = span > 0 ? (left[lo - 1] - target) / span : 1;
      return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
    }
    function advise(me, speed = 0) {
      const D = new Float64Array(n - 1), T = new Float64Array(n - 1), ok = i => !pts[i + 1].gap || T[i] === 0 || T[i] === 1;
      let best = Infinity, a = offset(pts[0], me);
      for (let i = 0; i < n - 1; i++) {
        const b = offset(pts[i + 1], me), dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
        T[i] = l > 0 ? Math.min(1, Math.max(0, -(a.x * dx + a.y * dy) / l)) : 0;
        D[i] = Math.hypot(a.x + T[i] * dx, a.y + T[i] * dy);
        if (ok(i)) best = Math.min(best, D[i]);
        a = b;
      }
      const direct = dist(me, end), arrived = direct <= ARRIVE;
      // Crossing an unrecorded section: head for its far side.
      if (best > OFF) {
        let g = -1;
        for (let i = 0; i < n - 1; i++)
          if (pts[i + 1].gap && T[i] > 0 && T[i] < 1 && D[i] < best && D[i] <= Math.max(100, (left[i] - left[i + 1]) / 2) && (g < 0 || D[i] <= D[g])) g = i;
        if (g >= 0) {
          const far = pts[g + 1], across = dist(me, far);
          return { bearing: bearing(me, far), remaining: across + left[g + 1], direct, off: D[g], isOff: false, gap: across, arrived };
        }
      }
      // Where the track passes here more than once, take the pass nearest the destination.
      let s = 0;
      for (let i = n - 2; i >= 0; i--) if (ok(i) && D[i] <= best + 12) { s = i; break; }
      while (s + 1 < n - 1 && !pts[s + 2].gap && D[s + 1] < D[s]) s++;
      while (s > 0 && !pts[s].gap && D[s - 1] < D[s]) s--;
      const t = T[s], off = D[s], p = pts[s], q = pts[s + 1], rem = left[s + 1] + (left[s] - left[s + 1]) * (1 - t), isOff = off > OFF;
      let aim = isOff ? { lat: p.lat + (q.lat - p.lat) * t, lon: p.lon + (q.lon - p.lon) * t }
                      : at(Math.max(0, rem - Math.min(120, Math.max(30, speed * 6))));
      if (dist(me, aim) < 3) aim = end;
      let gap = null;
      for (let i = s + 1; i < n && rem - left[i - 1] <= 300; i++)
        if (pts[i].gap && !(i === s + 1 && t === 1)) { gap = dist(pts[i - 1], pts[i]); break; }
      return { bearing: bearing(me, aim), remaining: rem + (isOff ? off : 0), direct, off, isOff, gap, arrived };
    }
    return { points: pts, advise };
  }

  // GPX: the standard GPS file format
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const iso = t => new Date(t).toISOString();
  function gpx(tracks, spots) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="DesertTrack" xmlns="http://www.topografix.com/GPX/1/1">\n' +
      spots.map(s => `<wpt lat="${s.lat.toFixed(7)}" lon="${s.lon.toFixed(7)}"><time>${iso(s.t)}</time><name>${esc(s.name)}</name><desc>${esc(s.note || '')}</desc><type>${esc(s.kind)}</type></wpt>\n`).join('') +
      tracks.map(r => `<trk><name>${esc(r.name)}</name><trkseg>\n` + r.points.map(p =>
        `${p.gap ? '</trkseg><trkseg>\n' : ''}<trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}"><ele>${(p.alt || 0).toFixed(1)}</ele><time>${iso(p.t)}</time></trkpt>\n`).join('') + '</trkseg></trk>\n').join('') + '</gpx>\n';
  }
  return { dist, bearing, offset, length, accept, guide, gpx, norm, esc };
})();
if (typeof module !== 'undefined') module.exports = Nav;
