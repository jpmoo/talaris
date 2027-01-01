// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// What Morgan Appliance Mode draws with (appliance.js): words in the old 5x7 dots, pictures in blocks, and her face —
// heymorgan's pi/screen.py, which draws them on a 320 by 240 panel, for a wide screen and in five styles. "smooth" and
// "nixie" draw the same things, in the same places, with curves and real type: nixie in glowing wire, its figures each
// in a glass of their own.

"use strict";

const Pen = (() => {
  // A column a byte, its low bit at the top.
  const FONT = { " ": [0, 0, 0, 0, 0] };
  for (const tok of String.raw`0000000000 !00005F0000 "0007000700 #147F147F14 $242A7F2A12 %2313086462 &3649552250 '0005030000 (001C224100 )0041221C00 *082A1C2A08 +08083E0808 ,0050300000 -0808080808 .0060600000 /2010080402 03E5149453E 100427F4000 24261514946 32141454B31 41814127F10 52745454539 63C4A494930 70171090503 83649494936 90649492916 :0036360000 ;0056360000 <0008142241 =1414141414 >4122140800 ?0201510906 @3249794132 A7E1111117E B7F49494936 C3E41414122 D7F4141221C E7F49494941 F7F09090101 G3E41415132 H7F0808087F I00417F4100 J2040413F01 K7F08142241 L7F40404040 M7F0204027F N7F0408107F O3E4141413E P7F09090906 Q3E4151215E R7F09192946 S4649494931 T01017F0101 U3F4040403F V1F2040201F W7F2018207F X6314081463 Y0304780403 Z6151494543 [00007F4141 \0204081020 ]41417F0000 ^0402010204 _4040404040 0001020400 a2054545478 b7F48444438 c3844444420 d384444487F e3854545418 f087E090102 g081454543C h7F08040478 i00447D4000 j2040443D00 k007F102844 l00417F4000 m7C04180478 n7C08040478 o3844444438 p7C14141408 q081414187C r7C08040408 s4854545420 t043F444020 u3C4040207C v1C2040201C w3C4030403C x4428102844 y0C5050503C z4464544C44 {0008364100 |00007F0000 }0041360800 ~1008081008 °0609090600`.split(" ")) {
    FONT[tok[0] === "\u0001" ? "`" : tok[0]] = [0, 1, 2, 3, 4].map((i) => parseInt(tok.slice(1 + 2 * i, 3 + 2 * i), 16));
  }
  const ICONS = {
    "sun": [
        "    #  #    ",
        " #   ##   # ",
        "   ######   ",
        "  ########  ",
        "# ######## #",
        "  ########  ",
        "   ######   ",
        " #   ##   # ",
        "    #  #    "
    ],
    "partly": [
        "  #  #      ",
        "   ###      ",
        "# #####     ",
        "  ####  ##  ",
        "   ## ######",
        "  ##########",
        " ###########",
        "  ######### ",
        "            "
    ],
    "cloud": [
        "            ",
        "    ####    ",
        "   ######   ",
        " ##########  ",
        "############",
        "############",
        " ########## ",
        "            ",
        "            "
    ],
    "rain": [
        "    ####    ",
        "  ########  ",
        " ########## ",
        "############",
        " ########## ",
        "            ",
        " #  #  #  # ",
        "#  #  #  #  ",
        "            "
    ],
    "snow": [
        "    ####    ",
        "  ########  ",
        " ########## ",
        "############",
        " ########## ",
        "            ",
        " #   #   #  ",
        "   #   #   #",
        " #   #   #  "
    ],
    "storm": [
        "    ####    ",
        "  ########  ",
        " ########## ",
        "############",
        " ##### #### ",
        "     ##     ",
        "    ##      ",
        "   ####     ",
        "     #      "
    ],
    "fog": [
        "            ",
        "############",
        "            ",
        " ########## ",
        "            ",
        "############",
        "            ",
        " ########## ",
        "            "
    ]
  };

  ICONS.moon = ["    ####    ", "  ####      ", "  ###       ", " ####       ", " ####       ", " #####    # ", "  ########  ", "   ######   ", "            "];
  const COLORS = {
    green: ["#33ff33"], amber: ["#ffb000"], orange: ["#ff7a1a"], red: ["#ff4b3e"], pink: ["#ff6ec7"], purple: ["#b98cff"], // look: its own light, not the theme's
    blue: ["#40a0ff"], cyan: ["#4df0e0"], white: ["#f0f0f0"], paper: ["#2b2620", "#ece5d6"], // look: its own light, not the theme's
  };
  const STYLES = ["pixels", "dots", "crt", "nixie", "smooth"];

  /** Words as the font can say them: its quotes and dashes, letters without their marks. */
  const plain = (s) => String(s ?? "").replace(/[‘’‛′]/g, "'").replace(/[“”„″]/g, '"').replace(/[–—−]/g, "-").replace(/…/g, "...")
    .replace(/[•·]/g, "-").replace(/\u00a0/g, " ").replace(/ß/g, "ss").replace(/[øØ]/g, (c) => (c === "ø" ? "o" : "O")).replace(/[łŁ]/g, (c) => (c === "ł" ? "l" : "L"))
    .replace(/[æÆ]/g, (c) => (c === "æ" ? "ae" : "AE")).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

  /** Words in lines of at most `n` letters, broken between words where that can be. */
  function wrap(s, n) {
    const out = [];
    let line = "";
    for (let word of plain(s).split(" ")) {
      while (word.length > n) {
        if (line) { out.push(line); line = ""; }
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= n) line += ` ${word}`;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
    return out;
  }
  /** One line of at most `n` letters. */
  const short = (s, n) => { const p = plain(s); return p.length > n ? `${p.slice(0, Math.max(1, n - 2)).trim()}..` : p; };

  const glyphs = new Map(); // drawn once each: a letter in a size, a style and a color

  const mixed = (a, b, by) => `rgb(${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - by) + parseInt(b.slice(i, i + 2), 16) * by)).join(",")})`;

  /** A pen on `ctx`, in `look` ({style, color}); `dim`: all of it darker (asleep, out of reach). */
  function pen(ctx, look, dim = false) {
    const [ink, ground = "#000000"] = COLORS[look.color] || COLORS.green; // look: its own light, not the theme's
    const style = STYLES.includes(look.style) ? look.style : "pixels";
    const base = dim ? .42 : 1;
    // Nixie: a wire nearly white where it is hottest, its color the glow about it.
    const wire = style === "nixie" && !COLORS[look.color]?.[1] ? mixed(ink, "#ffffff", .5) : ink; // look: its own light, not the theme's
    const glow = (g, r) => { if (style === "nixie") { g.shadowColor = ink; g.shadowBlur = r; } };

    /** One block of `c` pixels: the one thing every style but "smooth" is made of. */
    function block(g, x, y, c, by = 1) {
      g.fillStyle = ink;
      if (style === "dots") {
        g.globalAlpha = by;
        g.beginPath();
        g.arc(x + c / 2, y + c / 2, c * .46, 0, 7);
        g.fill();
      } else if (style === "crt") {
        // Its light spills over; the lines between its rows are dark.
        g.globalAlpha = by * .1;
        g.fillRect(x - c * .45, y - c * .45, c * 1.9, c * 1.9);
        g.globalAlpha = by * .16;
        g.fillRect(x - c * .2, y - c * .2, c * 1.4, c * 1.4);
        g.globalAlpha = by;
        if (c < 4) g.fillRect(x, y, c, Math.max(1, c - 1));
        else for (let j = 0; j < c; j += 4) g.fillRect(x, y + j, c, Math.min(3, c - j));
      } else {
        // A gap where there is room for one; else the lowest line a little darker, as a terminal's is.
        const gap = c >= 8 ? Math.max(1, Math.round(c / 10)) : 0, low = gap ? 0 : Math.max(1, c >> 2);
        g.globalAlpha = by;
        g.fillRect(x, y, c - gap, c - gap - low);
        if (low) { g.globalAlpha = by * .72; g.fillRect(x, y + c - low, c, low); }
      }
      g.globalAlpha = 1;
    }

    /** A tube's glass: round at the top, standing on its base, the light on its shoulder; a mesh in front of the wire. */
    function glass(x, y, w, h, c) {
      const r = w / 2, foot = Math.min(h * .09, 26);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h - foot, [r, r, r * .25, r * .25]);
      const warm = ctx.createRadialGradient(x + r, y + h * .5, 0, x + r, y + h * .5, Math.max(r, h * .5));
      warm.addColorStop(0, ink); warm.addColorStop(1, "transparent");
      ctx.fillStyle = warm;
      ctx.globalAlpha = .13 * base;
      ctx.fill();
      ctx.strokeStyle = "#c9d4dc"; // look: its own light, not the theme's
      ctx.lineWidth = Math.max(1, Math.min(3, c * .14));
      ctx.globalAlpha = .34;
      ctx.stroke();
      ctx.clip();
      ctx.lineWidth = 1;
      ctx.globalAlpha = .06;
      const step = Math.max(7, c * .9);
      ctx.beginPath();
      for (let k = -h; k < w; k += step) { ctx.moveTo(x + k, y); ctx.lineTo(x + k + h, y + h); ctx.moveTo(x + k + h, y); ctx.lineTo(x + k, y + h); }
      ctx.stroke();
      ctx.restore();
      ctx.save();
      // Light from the window, along its left side; and the nipple it was sealed at.
      ctx.strokeStyle = "#ffffff"; // look: its own light, not the theme's
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(1.5, w * .025);
      ctx.globalAlpha = .2;
      ctx.beginPath();
      ctx.moveTo(x + w * .1, y + h * .62);
      ctx.lineTo(x + w * .1, y + r);
      ctx.arc(x + r, y + r, r - w * .1, Math.PI, Math.PI * 1.32);
      ctx.stroke();
      ctx.fillStyle = "#8d979e"; // look: its own light, not the theme's
      ctx.globalAlpha = .4;
      ctx.beginPath(); ctx.ellipse(x + r, y - 1, Math.max(2, w * .035), Math.max(3, w * .05), 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = "#3a3430"; // look: its own light, not the theme's
      ctx.globalAlpha = .9;
      ctx.beginPath(); ctx.roundRect(x + w * .04, y + h - foot, w * .92, foot * .7, 3); ctx.fill();
      ctx.fillStyle = "#a08a5c"; // look: its own light, not the theme's
      for (let k = 0; k < 5; k++) ctx.fillRect(x + w * (.16 + k * .16), y + h - foot * .3, Math.max(1.5, w * .025), foot * .5);
      ctx.restore();
    }

    const me = {
      ink, wire, ground, style, glow, smooth: style === "smooth" || style === "nixie",
      clear() { ctx.globalAlpha = 1; ctx.fillStyle = ground; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); },
      dot: (x, y, c, by = 1) => block(ctx, x, y, c, by * base),
      /** A plain box of light. */
      fill(x, y, w, h, by = 1) { ctx.globalAlpha = by * base; ctx.fillStyle = ink; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1; },
      rule(x0, x1, y, by = .5) { me.fill(x0, y, x1 - x0, 3, by); },
      /** Words, each dot `c` pixels: 6 dots a letter along, 7 high. Answers where they end. */
      text(x, y, s, c = 3, by = 1) {
        const pad = Math.ceil(c * (style === "nixie" ? 2.4 : 1));
        for (const ch of String(s)) {
          if (ch !== " ") {
            const key = `${ch}|${c}|${style}|${look.color}`;
            let g = glyphs.get(key);
            if (!g) {
              if (glyphs.size > 1500) glyphs.clear();
              g = document.createElement("canvas");
              g.width = 6 * c + 2 * pad;
              g.height = 9 * c + 2 * pad;
              const on = g.getContext("2d");
              if (me.smooth) {
                on.fillStyle = wire;
                on.font = `${style === "nixie" ? 300 : 500} ${9.6 * c}px "JetBrains Mono", "Ubuntu Mono", "DejaVu Sans Mono", monospace`;
                on.textAlign = "center";
                on.textBaseline = "alphabetic";
                glow(on, 2.2 * c);
                on.fillText(ch, pad + 2.5 * c, pad + 7 * c);
                // Twice, the second for more of its glow.
                if (style === "nixie") on.fillText(ch, pad + 2.5 * c, pad + 7 * c);
              } else (FONT[ch] || FONT["?"]).forEach((bits, i) => { for (let j = 0; j < 7; j++) if ((bits >> j) & 1) block(on, pad + i * c, pad + j * c, c); });
              glyphs.set(key, g);
            }
            ctx.globalAlpha = by * base;
            ctx.drawImage(g, Math.round(x) - pad, Math.round(y) - pad);
          }
          x += 6 * c;
        }
        ctx.globalAlpha = 1;
        return x;
      },
      /** A time or a figure to be read across the room: nixie, each of its figures in a tube of its own. */
      figures(x, y, s, c, by = 1) {
        if (style === "nixie") [...String(s)].forEach((ch, i) => {
          const at = x + i * 6 * c;
          if (!/\d/.test(ch)) return;
          // The cathodes not lit, one behind another.
          me.text(at, y, "8", c, .07);
          glass(at - .3 * c, y - 2 * c, 5.6 * c, 11.2 * c, c);
        });
        return me.text(x, y, s, c, by);
      },
      glass: (x, y, w, h, c) => glass(x, y, w, h, c),
      wide: (s, c) => (6 * String(s).length - 1) * c,
      centered: (x, y, s, c, by) => me.text(x - me.wide(s, c) / 2, y, s, c, by),
      right: (x, y, s, c, by) => me.text(x - me.wide(s, c), y, s, c, by),
      sprite(x, y, art, c, by = 1) { art.forEach((line, j) => [...line].forEach((ch, i) => { if (ch !== " ") block(ctx, x + i * c, y + j * c, c, by * base); })); },
      /** The sky, 12 by 9 of `c`. */
      icon(x, y, name, c, by = 1) {
        if (!me.smooth) return me.sprite(x, y, ICONS[name] || ICONS.cloud, c, by);
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(c, c);
        ctx.globalAlpha = by * base;
        ctx.fillStyle = ctx.strokeStyle = wire;
        glow(ctx, 14);
        ctx.lineWidth = style === "nixie" ? .42 : .8;
        ctx.lineCap = "round";
        const line = (...p) => { ctx.beginPath(); ctx.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]); ctx.stroke(); };
        const body = () => (style === "nixie" ? ctx.stroke() : ctx.fill());
        const sun = (sx, sy, r, from = 0) => {
          ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7); body();
          for (let k = from; k < 8; k++) { const a = k * Math.PI / 4 + Math.PI; line(sx + Math.cos(a) * (r + 1), sy + Math.sin(a) * (r + 1), sx + Math.cos(a) * (r + 1.7), sy + Math.sin(a) * (r + 1.7)); }
        };
        const cloud = (top) => {
          // One outline, round its three humps and along its foot.
          ctx.beginPath();
          ctx.moveTo(3, top + 5.4);
          ctx.arc(3, top + 3.4, 2, Math.PI / 2, -Math.PI * .45);
          ctx.arc(6, top + 2.4, 2.5, -Math.PI * .87, -Math.PI * .1);
          ctx.arc(9, top + 3.3, 2.1, -Math.PI * .5, Math.PI / 2);
          ctx.closePath();
          body();
        };
        if (name === "moon") { ctx.beginPath(); ctx.arc(6, 4.5, 3.6, -Math.PI * .55, Math.PI * .95, false); ctx.quadraticCurveTo(7.4, 6, 5.4, .95); ctx.closePath(); body(); } else if (name === "sun") sun(6, 4.5, 2.5);
        else if (name === "partly") {
          ctx.globalAlpha = by * base * .6; sun(4, 3.2, 1.8);
          ctx.globalAlpha = by * base; cloud(3);
        } else if (name === "fog") [1, 3.5, 6, 8.5].forEach((ly, k) => line(k % 2 ? 2 : .6, ly, k % 2 ? 10 : 11.4, ly));
        else {
          cloud(name === "cloud" ? 1.8 : 0);
          if (name === "rain") [2.5, 5.5, 8.5].forEach((rx) => line(rx + .5, 6.6, rx - .3, 8.6));
          if (name === "snow") [2.6, 6, 9.4].forEach((rx, k) => { ctx.beginPath(); ctx.arc(rx, k % 2 ? 8.3 : 7.1, .6, 0, 7); ctx.fill(); });
          if (name === "storm") line(6.6, 5.9, 5.2, 7.4, 6.8, 7.4, 5.6, 9);
        }
        ctx.restore();
      },
      /** A button: its words in a frame. `on`: chosen, filled, its words in the ground's color. */
      button(x, y, w, h, words, { on = false, c = 3, by = 1 } = {}) {
        ctx.globalAlpha = by * base;
        ctx.fillStyle = ctx.strokeStyle = ink;
        ctx.lineWidth = 3;
        const round = me.smooth ? 14 : style === "dots" ? 8 : 0;
        ctx.beginPath();
        ctx.roundRect(x + 1.5, y + 1.5, w - 3, h - 3, round);
        if (on) ctx.fill();
        ctx.stroke();
        ctx.globalAlpha = 1;
        const tx = x + w / 2, ty = y + (h - 7 * c) / 2;
        if (!on) return me.centered(tx, ty, words, c, by);
        // Cut out of the light: the same letters, in what is behind.
        const g = document.createElement("canvas");
        g.width = w; g.height = h;
        const cut = pen(g.getContext("2d"), look);
        cut.centered(w / 2, (h - 7 * c) / 2, words, c);
        const on2 = g.getContext("2d");
        on2.globalCompositeOperation = "source-in";
        on2.fillStyle = ground;
        on2.fillRect(0, 0, w, h);
        ctx.drawImage(g, x, y);
      },
      face: (spec, x, y, c) => (me.smooth ? drawn(ctx, me, spec, x, y, c, base) : blocks(me, spec, x, y, c)),
    };
    return me;
  }

  // ---------------------------------------------------------------- her face, 32 blocks by 24

  const EMO = {
    eyes: FONT[":"], blink: [0, 0, 0x36, 0, 0], wink: FONT[";"],
    smile0: [0, 0x22, 0x1c, 0, 0], smile1: FONT[")"], oh: FONT.O, o: FONT.o, hmm: [0x30, 0x0e, 0, 0, 0], frown: FONT["("],
  };
  const TOP = 3, LEFT = 9;
  const SMALL = [" #", "# ", "# ", " #"], BIG = [" #", "# ", "# ", "# ", "# ", " #"];
  const back = (art) => art.map((r) => [...r].reverse().join(""));
  const BELL = ["  #  ", " ### ", " ### ", " ### ", "#####", "     ", "  #  "];
  const Z = [["####", "  # ", " #  ", "####"], ["###", " # ", "###"]];

  /**
   * Her face as `spec` has it: {eyes, mouth, dx, waves, meter, bubbles, zs, bell}. An old emoticon, ":)", turned a
   * quarter to stand upright: each of its dots two blocks.
   */
  function blocks(p, spec, x, y, c) {
    const dot = (i, j) => { if (i >= 0 && i < 32 && j >= 0 && j < 24) p.dot(x + i * c, y + j * c, c); };
    const box = (i, j, w, h) => { for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) dot(i + a, j + b); };
    const sprite = (i, j, art) => art.forEach((line, b) => [...line].forEach((ch, a) => { if (ch !== " ") dot(i + a, j + b); }));
    const put = (cols, down, aside = 0) => cols.forEach((bits, col) => { for (let r = 0; r < 7; r++) if ((bits >> r) & 1) box(LEFT + (6 - r + aside) * 2, TOP + (down + col) * 2, 2, 2); });
    if (spec.eyes === "asleep") for (const left of [LEFT + 1, LEFT + 7]) sprite(left, TOP + 3, ["#   #", "## ##", " ### "]);
    else if (spec.eyes === "crossed") put(FONT.X, 0);
    else put(EMO[spec.eyes] || EMO.eyes, 0, spec.dx || 0);
    if (spec.mouth === "snore") sprite(LEFT + 5, TOP + 11, [" ## ", "#  #", "#  #", " ## "]);
    else if (EMO[spec.mouth]) {
      // Its first dot two dots under where open eyes end, and in the middle beneath them, whatever its shape.
      const cols = EMO[spec.mouth], first = cols.findIndex(Boolean);
      const rows = cols.flatMap((bits) => [0, 1, 2, 3, 4, 5, 6].filter((r) => (bits >> r) & 1));
      put(cols, 5 - first, -Math.round(3 - (Math.min(...rows) + Math.max(...rows)) / 2));
    }
    if (spec.waves) { sprite(5, TOP + 3, SMALL); sprite(25, TOP + 3, back(SMALL)); }
    if (spec.waves > 1) { sprite(2, TOP + 2, BIG); sprite(28, TOP + 2, back(BIG)); }
    if (spec.meter) box(16 - spec.meter, 21, spec.meter * 2, 1);
    if (spec.bubbles > 0) box(24, 9, 1, 1);
    if (spec.bubbles > 1) box(26, 5, 2, 2);
    if (spec.bubbles > 2) { box(29, 0, 2, 1); box(28, 1, 1, 2); box(31, 1, 1, 2); box(29, 3, 2, 1); }
    (spec.zs || []).forEach(([i, j], k) => sprite(i, j, Z[k]));
    if (spec.bell) sprite(26, 0, rocked(spec.bell));
  }
  /** The bell, swung to a side as it rings (`way` -1 or 1; 2 hangs still). */
  const rocked = (way) => (way === 2 ? BELL : [...BELL.slice(0, 5).map((r) => (way > 0 ? ` ${r}`.slice(0, 5) : `${r} `.slice(1))), ...BELL.slice(5)]);

  /** The same face with curves. */
  function drawn(ctx, p, spec, x, y, c, base) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(c, c);
    ctx.globalAlpha = base;
    ctx.fillStyle = ctx.strokeStyle = p.wire;
    const thin = p.style === "nixie";
    p.glow(ctx, 26);
    ctx.lineWidth = thin ? .5 : 1.5;
    ctx.lineCap = ctx.lineJoin = "round";
    const curve = (x0, y0, cx, cy, x1, y1) => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(cx, cy, x1, y1); ctx.stroke(); };
    const line = (x0, y0, x1, y1) => curve(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2, x1, y1);
    const ring = (cx, cy, rx, ry) => { ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, 7); ctx.stroke(); };
    const aside = (spec.dx || 0) * 1.6;
    for (const [k, ex] of [12.4, 19.6].entries()) {
      const shut = spec.eyes === "blink" || (spec.eyes === "wink" && k === 1);
      if (spec.eyes === "asleep") curve(ex - 2, 7, ex, 9.2, ex + 2, 7);
      else if (spec.eyes === "crossed") { line(ex - 1.6, 5.4, ex + 1.6, 8.6); line(ex + 1.6, 5.4, ex - 1.6, 8.6); } else if (shut) line(ex - 1.8 + aside, 7.3, ex + 1.8 + aside, 7.3);
      else { ctx.beginPath(); ctx.ellipse(ex + aside, 7, 1.7, 2.2, 0, 0, 7); ctx[thin ? "stroke" : "fill"](); }
    }
    if (spec.mouth === "smile0") curve(11.8, 14, 16, 17.6, 20.2, 14);
    if (spec.mouth === "smile1") curve(11, 13.5, 16, 20, 21, 13.5);
    if (spec.mouth === "frown") curve(11.5, 17, 16, 11.5, 20.5, 17);
    if (spec.mouth === "hmm") curve(13.5, 15.2, 16, 15.6, 19, 14);
    if (spec.mouth === "oh") ring(16, 16, 3, 3.3);
    if (spec.mouth === "o") ring(16, 15.2, 2, 1.6);
    if (spec.mouth === "snore") ring(16, 15.6, 1.4, 1.5);
    for (let k = 0; k < (spec.waves || 0); k++) for (const way of [-1, 1]) { const wx = 16 + way * (9.5 + k * 2.6), h = 2 + k; curve(wx, 7 - h, wx + way * 1.6, 7, wx, 7 + h); }
    if (spec.meter) line(16 - spec.meter, 21.5, 16 + spec.meter, 21.5);
    ctx.lineWidth = thin ? .4 : .9;
    [[24.5, 9.5, .6], [26.8, 6, 1.1], [29.6, 2.2, 1.8]].slice(0, spec.bubbles || 0).forEach(([bx, by, r]) => { ctx.beginPath(); ctx.arc(bx, by, r, 0, 7); ctx.fill(); });
    (spec.zs || []).forEach(([i, j], k) => { const s = k ? 2.2 : 3.2; ctx.beginPath(); ctx.moveTo(i, j); ctx.lineTo(i + s, j); ctx.lineTo(i, j + s); ctx.lineTo(i + s, j + s); ctx.stroke(); });
    if (spec.bell) {
      // Nixie: smaller, outside her glass.
      ctx.translate(thin ? 29.8 : 28.5, .6);
      if (thin) ctx.scale(.6, .6);
      ctx.rotate(spec.bell === 2 ? 0 : spec.bell * .25);
      ctx.beginPath(); ctx.moveTo(-2.4, 4.6); ctx.quadraticCurveTo(-1.6, 3.8, -1.6, 2); ctx.quadraticCurveTo(-1.6, 0, 0, 0); ctx.quadraticCurveTo(1.6, 0, 1.6, 2); ctx.quadraticCurveTo(1.6, 3.8, 2.4, 4.6); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(0, 5.9, .7, 0, 7); ctx.fill();
    }
    ctx.restore();
  }

  return { pen, plain, wrap, short, COLORS, STYLES, FONT, ICONS, rocked };
})();
if (typeof globalThis !== "undefined") globalThis.Pen = Pen;
