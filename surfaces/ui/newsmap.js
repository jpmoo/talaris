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
  return { across, down, kept, zoomed, place, markers, holding };
})();
