// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The news map's arithmetic, flat or a globe: where a place falls, what is in view, and which stories share a marker. Nothing of the page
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
  function markers(stories, v, w, h, near = 30, where = place) {
    const out = [];
    for (const s of stories) {
      if (!s.place) continue;
      const at = where(v, w, h, s.place.lat, s.place.lon);
      if (!at) continue; // round the back of the globe
      const [x, y] = at;
      if (x < 0 || y < 0 || x > w || y > h) continue; // `beyond` has it, whole, at the edge
      const by = out.find((m) => Math.hypot(m.x - x, m.y - y) < near);
      if (by) by.stories.push(s); else out.push({ x, y, stories: [s] });
    }
    return out;
  }
  /** Which way each place is from the middle, `[right, down]`, and how far: off the edge of the map. */
  const bearing = (v, w, h, lat, lon) => { const [x, y] = place(v, w, h, lat, lon); return [x - w / 2, y - h / 2]; };
  /**
   * The stories no marker shows, as markers at the edge, each the way its place is: `{x, y, turn, stories}`, `turn` in
   * degrees from the right, clockwise. `room` is what is kept clear: `[top, right, bottom, left]`. `round`, a globe's
   * edge, when that is nearer than the map's: about it they stand, for what is behind it.
   */
  function beyond(stories, shown, v, w, h, { room = [22, 22, 22, 22], near = 40, way = bearing, round = Infinity } = {}) {
    const there = new Set(shown.flatMap((m) => m.stories)), out = [];
    for (const s of stories) {
      if (!s.place || there.has(s)) continue;
      let [dx, dy] = way(v, w, h, s.place.lat, s.place.lon);
      const d = Math.hypot(dx, dy);
      [dx, dy] = d > 1e-9 ? [dx / d, dy / d] : [0, -1]; // Right behind: over the top, as good a way as any.
      const far = Math.min(round, dx ? (dx > 0 ? w / 2 - room[1] : w / 2 - room[3]) / Math.abs(dx) : Infinity, dy ? (dy > 0 ? h / 2 - room[2] : h / 2 - room[0]) / Math.abs(dy) : Infinity);
      const x = w / 2 + dx * far, y = h / 2 + dy * far, by = out.find((m) => Math.hypot(m.x - x, m.y - y) < near);
      if (by) by.stories.push(s); else out.push({ x, y, turn: Math.atan2(dy, dx) / Math.PI * 180, stories: [s] });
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
   * One over the edge of the world goes on past it (lon beyond 180). `poles`: Antarctica too, which goes round the pole
   * and is closed there — a globe's; the map ends above it.
   */
  function land(lines, poles = false) {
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
      const round = Math.abs(x - start.p[0][0]) >= 1;
      if (poles && round && ring.length > 100 && ring.every(([, y]) => y < -5500) && x > start.p[0][0]) {
        rings.push([...ring, [x, ring[0][1]], [x, -9000], [ring[0][0], -9000]].flatMap(([a, b]) => [a / 100, b / 100]));
        continue;
      }
      // Not closed: gone round the pole (Antarctica, below the map). And the Caspian, closed off by its shores, is no land.
      if (area > 0 && ring.length > 2 && !round && !holds(ring, 5050, 4200)) rings.push(ring.flatMap(([a, b]) => [a / 100, b / 100]));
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
  // Flat or a globe, each asked the same things. A view is the same three numbers for both, so one can be turned into
  // the other where it stands; a globe `scale` round its middle is `scale / 2π` from its middle to its edge.
  const flat = {
    one: 2600, kept, zoomed, place, markers, beyond, holding, opened,
    /** Dragged by so many pixels. */
    moved: (v, w, h, dx, dy) => kept({ ...v, x: v.x - dx / v.scale, y: v.y - dy / v.scale }, w, h),
    /** From one to the other: how far across, the way it is gone. */
    apart: (a, b) => b - a,
  };

  const RAD = Math.PI / 180, ROUND = 2 * Math.PI;
  const lonAt = (x) => x * 360 - 180, latAt = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;
  const globe = (() => {
    const mid = (v) => { const la = latAt(v.y) * RAD, lo = lonAt(v.x) * RAD; return { la, lo, s: Math.sin(la), c: Math.cos(la), r: v.scale / ROUND }; };
    /** How `v` turns a place's direction, as three rows: right, up, and toward the eye. */
    function turn(v) {
      const { lo, s, c } = mid(v), S = Math.sin(lo), C = Math.cos(lo);
      return [-S, C, 0, -s * C, -s * S, c, c * C, c * S, s];
    }
    const toward = (lat, lon) => { const a = lat * RAD, o = lon * RAD, c = Math.cos(a); return [c * Math.cos(o), c * Math.sin(o), Math.sin(a)]; };
    /** A place on it, and how squarely it faces (1 the middle, 0 the edge, less round the back). */
    function put(v, w, h, lat, lon) {
      const t = turn(v), [a, b, c] = toward(lat, lon), r = v.scale / ROUND;
      return [w / 2 + r * (t[0] * a + t[1] * b), h / 2 - r * (t[3] * a + t[4] * b + t[5] * c), t[6] * a + t[7] * b + t[8] * c];
    }
    const placed = (v, w, h, lat, lon) => { const p = put(v, w, h, lat, lon); return p[2] > .06 ? [p[0], p[1]] : null; };
    /** The place under a pixel, `[lat, lon]`, or null off it. */
    function under(v, w, h, px, py) {
      const { la, lo, s, c, r } = mid(v), x = (px - w / 2) / r, y = (h / 2 - py) / r, d = x * x + y * y;
      if (d > 1) return null;
      const z = Math.sqrt(1 - d);
      return [Math.asin(Math.max(-1, Math.min(1, z * s + y * c))) / RAD, (lo + Math.atan2(x, z * c - y * s)) / RAD];
    }
    /** All of it in sight at its smallest, and round and round. */
    function keep(v, w, h) {
      const least = ROUND * .46 * Math.min(w, h);
      return { scale: Math.max(least, Math.min(v.scale, 48000)), x: ((v.x % 1) + 1) % 1, y: Math.max(HIGH, Math.min(1 - HIGH, v.y)) };
    }
    /** Turned as a hand would, what is under the pointer going with it (nearly: it stays upright). */
    function moved(v, w, h, dx, dy) {
      const { la, c, r } = mid(v), lat = Math.max(-TOP, Math.min(TOP, la / RAD + dy / r / RAD));
      return keep({ scale: v.scale, x: v.x - dx / r / Math.max(.25, c) / ROUND, y: down(lat) }, w, h);
    }
    function zoomed(v, w, h, by, px = w / 2, py = h / 2) {
      const on = under(v, w, h, px, py);
      let to = keep({ ...v, scale: v.scale * by }, w, h);
      // Turned until what was under the pointer is again; at its smallest it is left as it stands.
      for (let i = 0; on && to.scale !== v.scale && i < 6; i++) {
        const [x, y, z] = put(to, w, h, ...on);
        if (z < .2 || Math.hypot(px - x, py - y) < .3) break;
        to = moved(to, w, h, px - x, py - y);
      }
      return to;
    }
    const between = (a, b) => 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2));
    /** The view that has the middle of `stories` before it, and all of them where one side can show them. */
    function holding(stories, w, h, most = 9000) {
      const at = stories.map((s) => toward(s.place.lat, s.place.lon));
      // Midway between the two farthest apart.
      let two = [at[0], at[0]], far = 0;
      at.forEach((p, i) => at.slice(i + 1).forEach((q) => { const d = between(p, q); if (d > far) { far = d; two = [p, q]; } }));
      const sum = [0, 1, 2].map((i) => two[0][i] + two[1][i]), len = Math.hypot(...sum);
      const m = len > 1e-6 ? sum.map((n) => n / len) : at[0];
      const to = { x: across(Math.atan2(m[1], m[0]) / RAD), y: down(Math.asin(m[2]) / RAD), scale: ROUND };
      // As far across and up as they reach on a globe of one, and so how large it can be.
      let r = Infinity;
      for (const st of stories) { const [x, y, z] = put(to, 0, 0, st.place.lat, st.place.lon); r = z <= 0 ? 0 : Math.min(r, .42 * w / Math.max(Math.abs(x), 1e-6), .4 * h / Math.max(Math.abs(y), 1e-6)); }
      return keep({ ...to, scale: Math.min(most, r * ROUND) }, w, h);
    }
    function opened(stories, v, w, h, near = 46, one = 4200) {
      const at = [], same = 30 / 48000 * ROUND;
      for (const s of stories) { const p = toward(s.place.lat, s.place.lon); if (!at.some((q) => between(p, q) <= same)) at.push(p); }
      let least = Infinity;
      at.forEach((p, i) => at.slice(i + 1).forEach((q) => { least = Math.min(least, between(p, q)); }));
      return holding(stories, w, h, Math.max(v.scale, at.length > 1 ? near / least * ROUND : one));
    }
    /**
     * The picture's tiles on the side in view: `{z, x, y, n, cells}`, each cut into `n` by `n` pieces small enough to
     * lie flat, a piece being `[column, row, left, top, and how far one across it and one down it go]`.
     */
    function tiles(v, w, h, dpr = 1, most = 8) {
      const r = v.scale / ROUND;
      // The picture is stretched toward the poles, where a coarser one is as sharp: a tile is cut in four until it is as
      // sharp as where it is needs, so no place is drawn twice.
      const level = (lat) => Math.max(1, Math.min(most, Math.ceil(Math.log2(v.scale * dpr * Math.cos(lat * RAD) / 256) - .3))), hit = [], out = [];
      const t = turn(v), at = (lat, lon) => { const [a, b, c] = toward(lat, lon); return [w / 2 + r * (t[0] * a + t[1] * b), h / 2 - r * (t[3] * a + t[4] * b + t[5] * c), t[6] * a + t[7] * b + t[8] * c]; };
      const cut = (z, x, y) => {
        const many = 2 ** z, north = latAt(y / many), south = latAt((y + 1) / many);
        // Out of sight: round the back, or off the screen, by a grid of its places and a little over for the curve between them.
        let front = false, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) {
          const q = at(north + (south - north) * j / 4, lonAt((x + i / 4) / many));
          front = front || q[2] > -.3 / many;
          x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]);
        }
        const over = v.scale / many / 8;
        if (z > 1 && (!front || x1 < -over || x0 > w + over || y1 < -over || y0 > h + over)) return;
        if (z < level(north * south <= 0 ? 0 : Math.min(Math.abs(north), Math.abs(south)))) for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) cut(z + 1, 2 * x + i, 2 * y + j);
        else hit.push([z, x, y]);
      };
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) cut(1, x, y);
      for (const [z, x, y] of hit) {
        const many = 2 ** z, n = Math.max(2, Math.ceil(v.scale / many / Math.sqrt(2.4 * r))), dots = [], cells = [];
        for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
          const p = at(latAt((y + j / n) / many), lonAt((x + i / n) / many));
          // Just round the back: brought to the edge.
          if (p[2] < 0) { const dx = p[0] - w / 2, dy = p[1] - h / 2, d = r / (Math.hypot(dx, dy) || 1); p[0] = w / 2 + dx * d; p[1] = h / 2 + dy * d; }
          dots.push(p);
        }
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const a = dots[j * (n + 1) + i], b = dots[j * (n + 1) + i + 1], c = dots[(j + 1) * (n + 1) + i], d = dots[(j + 1) * (n + 1) + i + 1];
          if (Math.max(a[2], b[2], c[2], d[2]) <= 0) continue;
          if (Math.max(a[0], b[0], c[0], d[0]) < 0 || Math.min(a[0], b[0], c[0], d[0]) > w || Math.max(a[1], b[1], c[1], d[1]) < 0 || Math.min(a[1], b[1], c[1], d[1]) > h) continue;
          const ux = (b[0] + d[0] - a[0] - c[0]) / 2, uy = (b[1] + d[1] - a[1] - c[1]) / 2, dx = (c[0] + d[0] - a[0] - b[0]) / 2, dy = (c[1] + d[1] - a[1] - b[1]) / 2;
          cells.push([i, j, (a[0] + b[0] + c[0] + d[0]) / 4 - (ux + dx) / 2, (a[1] + b[1] + c[1] + d[1]) / 4 - (uy + dy) / 2, ux, uy, dx, dy]);
        }
        if (cells.length) out.push({ z, x, y, n, cells });
      }
      return out;
    }
    return { one: 4200, kept: keep, zoomed, moved, holding, opened, tiles, turn, toward, put, under,
      place: placed, markers: (stories, v, w, h, near = 30) => markers(stories, v, w, h, near, placed),
      // The way round it to each: what is behind goes by the edge it is soonest reached over.
      beyond: (stories, shown, v, w, h, more = {}) => beyond(stories, shown, v, w, h, { round: v.scale / ROUND + 20, ...more,
        way: (at, W, H, lat, lon) => { const p = put(at, W, H, lat, lon); return [p[0] - W / 2, p[1] - H / 2]; } }),
      /** The short way round. */
      apart: (a, b) => ((((b - a) % 1) + 1.5) % 1) - .5 };
  })();
  /** As `down`, to where the tiles end and not to where the map does. */
  function truly(lat) { const s = Math.sin(lat * RAD); return .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); }

  return { across, down, kept, zoomed, place, markers, holding, opened, land, holds, tiles, flat, globe, latAt, lonAt };
})();
