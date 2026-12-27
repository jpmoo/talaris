// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The news map's arithmetic: where a place falls, what is in view, and which stories share a marker. Nothing of the page
// in it, so it can be checked alone (test_newsmap.mjs). Drawn by news.js.

const NewsMap = (() => {
  const TOP = 83.5; // As far toward a pole as the map goes: Mercator has no end.
  /** A place on a square world, 0 to 1 across and down. */
  const across = (lon) => (lon + 180) / 360;
  function down(lat) {
    const s = Math.sin(Math.max(-TOP, Math.min(TOP, lat)) * Math.PI / 180);
    return .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  }
  const HIGH = down(TOP), LOW = down(-60);

  /** The view kept on the world: `x`, `y` its middle, `scale` the world's width in pixels. Never wider than the world. */
  function kept(v, w, h) {
    const scale = Math.max(w, h / (LOW - HIGH), Math.min(v.scale, 48000));
    const hw = w / 2 / scale, hh = h / 2 / scale;
    return { scale, x: Math.max(hw, Math.min(1 - hw, v.x)), y: Math.max(HIGH + hh, Math.min(LOW - hh, v.y)) };
  }
  /** Closer or farther by `by`, what is under (px, py) staying there. */
  function zoomed(v, w, h, by, px = w / 2, py = h / 2) {
    const to = kept({ ...v, scale: v.scale * by }, w, h), real = to.scale / v.scale;
    const ax = v.x + (px - w / 2) / v.scale, ay = v.y + (py - h / 2) / v.scale;
    return kept({ scale: v.scale * real, x: ax - (px - w / 2) / to.scale, y: ay - (py - h / 2) / to.scale }, w, h);
  }
  const place = (v, w, h, lat, lon) => [(across(lon) - v.x) * v.scale + w / 2, (down(lat) - v.y) * v.scale + h / 2];

  /**
   * The stories as markers: those within `near` pixels of a more pressing one are under it. `stories` come the most
   * pressing first, so a marker looks as its first does.
   */
  function markers(stories, v, w, h, near = 30) {
    const out = [];
    for (const s of stories) {
      if (!s.place) continue;
      const [x, y] = place(v, w, h, s.place.lat, s.place.lon);
      if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
      const by = out.find((m) => Math.hypot(m.x - x, m.y - y) < near);
      if (by) by.stories.push(s); else out.push({ x, y, stories: [s] });
    }
    return out;
  }
  /** The view that holds all of `stories`, none closer than `most`. */
  function holding(stories, w, h, most = 9000) {
    const xs = stories.map((s) => across(s.place.lon)), ys = stories.map((s) => down(s.place.lat));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    return kept({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale: Math.min(most, .6 * w / Math.max(x1 - x0, 1e-6), .6 * h / Math.max(y1 - y0, 1e-6)) }, w, h);
  }
  /**
   * The view that opens a marker: all its places in it, and no closer than shows each apart (`near` pixels). Those at
   * one place cannot part: they are gone nearer to, `one` at least. Never farther than `v`.
   */
  function opened(stories, v, w, h, near = 46, one = 2600) {
    const at = [], same = 30 / 48000; // as near as this, they share a marker at the closest there is
    for (const s of stories) {
      const p = [across(s.place.lon), down(s.place.lat)];
      if (!at.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) <= same)) at.push(p);
    }
    let least = Infinity;
    at.forEach((p, i) => at.slice(i + 1).forEach((q) => { least = Math.min(least, Math.hypot(q[0] - p[0], q[1] - p[1])); }));
    return holding(stories, w, h, Math.max(v.scale, at.length > 1 ? near / least : one));
  }

  /**
   * The land, from the outlines (map-lines.js): the ground the coasts and borders close off, as rings of `[lon, lat, …]`
   * in degrees, to be filled together. The lines meet only at their ends, so each side of each is followed round,
   * turning as sharply as it can at every meeting; what is gone round one way is land, the other way the sea about it.
   * One over the edge of the world goes on past it (lon beyond 180).
   */
  function land(lines) {
    const AROUND = 36000, wrap = (x) => ((x % AROUND) + AROUND) % AROUND;
    const at = new Map(), sides = [], twice = new Set();
    for (const f of lines) {
      const pts = [[f[0], f[1]]];
      for (let i = 2; i < f.length; i += 2) {
        const [x, y] = pts.at(-1);
        // A step across the edge is the short way round.
        const dx = f[i] > 18000 ? f[i] - AROUND : f[i] < -18000 ? f[i] + AROUND : f[i];
        pts.push([x + dx, y + f[i + 1]]);
      }
      // What was simplified away to nothing — an islet gone out and back, a border drawn twice — would lead round it wrong.
      const ends = [pts[0], pts.at(-1)], same = Math.abs(ends[0][0] - ends[1][0]) < 1 && ends[0][1] === ends[1][1];
      if (pts.length < (same ? 4 : 2)) continue;
      if (pts.length === 2) {
        const key = ends.map(([x, y]) => `${wrap(x)},${y}`).sort().join();
        if (twice.has(key)) continue;
        twice.add(key);
      }
      for (const p of [pts, [...pts].reverse()]) {
        const from = `${wrap(p[0][0])},${p[0][1]}`, side = { p, to: `${wrap(p.at(-1)[0])},${p.at(-1)[1]}`, angle: Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]), done: false };
        sides.push(side);
        if (!at.has(from)) at.set(from, []);
        at.get(from).push(side);
      }
      sides.at(-1).back = sides.at(-2);
      sides.at(-2).back = sides.at(-1);
    }
    for (const out of at.values()) out.sort((a, b) => a.angle - b.angle);
    const rings = [];
    for (const start of sides) {
      if (start.done) continue;
      const ring = [];
      let side = start, x = start.p[0][0];
      while (side && !side.done) {
        side.done = true;
        const off = x - side.p[0][0];
        for (const [px, py] of side.p.slice(0, -1)) ring.push([px + off, py]);
        x = side.p.at(-1)[0] + off;
        // The next at this meeting, clockwise from the way back.
        const out = at.get(side.to), i = out.indexOf(side.back);
        side = out[(i - 1 + out.length) % out.length];
      }
      let area = 0;
      for (let i = 0; i < ring.length; i++) { const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length]; area += ax * by - bx * ay; }
      // Not closed: gone round the pole (Antarctica, below the map). And the Caspian, closed off by its shores, is no land.
      if (area > 0 && ring.length > 2 && Math.abs(x - start.p[0][0]) < 1 && !holds(ring, 5050, 4200)) rings.push(ring.flatMap(([a, b]) => [a / 100, b / 100]));
    }
    return rings;
  }
  /** Whether a ring has a place in it. */
  function holds(ring, x, y) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  }

  /** The picture's tiles in view, as web maps cut the world: `{z, x, y, left, top, size}`, `z` the level as sharp as the screen, to `most`. */
  function tiles(v, w, h, dpr = 1, most = 8) {
    const z = Math.max(1, Math.min(most, Math.ceil(Math.log2(v.scale * dpr / 256) - .3))), n = 2 ** z, size = v.scale / n, out = [];
    const x0 = v.x - w / 2 / v.scale, y0 = v.y - h / 2 / v.scale;
    for (let y = Math.max(0, Math.floor(y0 * n)); y < Math.min(n, (y0 + h / v.scale) * n); y++) {
      for (let x = Math.max(0, Math.floor(x0 * n)); x < Math.min(n, (x0 + w / v.scale) * n); x++) out.push({ z, x, y, left: (x / n - x0) * v.scale, top: (y / n - y0) * v.scale, size });
    }
    return out;
  }
  return { across, down, kept, zoomed, place, markers, holding, opened, land, holds, tiles };
})();
