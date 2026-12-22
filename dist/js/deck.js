// The second design: "VFD-7000", a champagne-silver two-deck component system (spectrum analyzer on top, receiver
// below). Everything is laid out in a fixed 1390 x 744 design space and scaled to the window as one piece.
// The chrome is painted once per size onto a canvas, the keys are real buttons, and the two displays are canvases
// that are redrawn every frame. State and audio stay in main.js; this file only draws and reports key presses.
(function (global) {
  'use strict';
  const VFD = (global.VFD = global.VFD || {});

  const W = 1390;
  const H = 744;
  const TOP_H = 366; // the upper deck alone (the "display only" view)
  const TITLE = { x: 538, y: 26, w: 434, h: 43 }; // the window in the header, between logo and model name
  const BANDS_NEW = 32;
  const BANDS_VINTAGE = 14; // the analyzers of the day had a dozen or so fat bars
  const MAX_BANDS = 32;
  const FONT_UI = '"Helvetica Neue", Helvetica, Arial, sans-serif';

  // glass of the analyzer, in design units
  const G = { x: 152, y: 76, w: 1106, h: 224 };
  const LIST = { x: 56, y: 76, w: 94 };
  // receiver display (meters, date, time)
  const R = { x: 270, y: 418, w: 800, h: 204 };

  const PATTERNS = ['BLUE', 'ICE', 'DISC', 'DIAL', 'ECHO', 'FALL', 'DEPTH', 'TRI', 'DIGI', 'RING'];
  // the colour a pattern wears until a colour key overrides it
  const PATTERN_COLOR = { BLUE: 'BLUE', ICE: 'ICE', DISC: 'MULTI', DIAL: 'AMBER', ECHO: 'MULTI', FALL: 'MULTI', DEPTH: 'MULTI', TRI: 'MULTI', DIGI: 'GREEN', RING: 'MULTI' };
  const COLORS = ['BLUE', 'GREEN', 'AMBER', 'MULTI', 'ICE', 'RED', 'VIOLET', 'WHITE', 'TRAFFIC'];
  const SOLID = { BLUE: [112, 240, 220], GREEN: [110, 255, 130], AMBER: [255, 178, 40], ICE: [130, 195, 255], RED: [255, 84, 60], VIOLET: [185, 125, 255], WHITE: [225, 238, 255] };
  const ILLUMS = [
    { id: 'GREEN', rgb: [118, 255, 160] },
    { id: 'BLUE', rgb: [118, 188, 255] },
    { id: 'AMBER', rgb: [255, 182, 84] },
    { id: 'WHITE', rgb: [228, 236, 255] },
  ];
  const LEVELS = [
    { id: 'LOW', sens: 0.25 },
    { id: 'MID', sens: 0.5 },
    { id: 'HIGH', sens: 0.75 },
  ];
  const DEFAULT_MEMORY = [['BLUE', ''], ['FALL', ''], ['DEPTH', ''], ['RING', ''], ['ECHO', ''], ['DIAL', '']];
  const BOTTOM_LABELS = [
    // [printed legend, what pressing it does, tooltip]
    ['SPECTRUM', 'mode', 'パターン切替'],
    ['PEAK HOLD', 'peak', 'ピーク表示 ON / OFF'],
    ['RESPONSE', 'speed', 'バーの落ちる速さ'],
    ['WIDE', 'theater', 'ディスプレイだけを大きく表示'],
    ['DIGITAL', 'fps', '30 / 60 fps'],
    ['DISPLAY', 'dim', '減光'],
    ['ILLUM', 'illum', 'キーの照明色'],
    ['ANALYZER', 'agc', 'AGC ON / OFF'],
    ['STEREO', 'dsp', '音場 (HALL / LIVE / CLUB)'],
    ['CONTROL', 'settings', '設定'],
  ];
  // VU scale of the level indicator, and the dBFS peak that reads 0
  const VU = [-20, -15, -10, -7, -5, -3, -1, 0, 1, 2, 3, 4];
  const VU_ZERO_DBFS = -3.5;
  const FREQ_MARKS = [['63', 216], ['125', 325], ['250', 432], ['500', 539], ['1K', 854], ['2K', 942], ['4K', 1030], ['8K', 1119], ['16K', 1209]];

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const pad2 = (n) => String(n).padStart(2, '0');
  const rgba = (c, a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  const mix = (a, b, t) => [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];

  // by-frequency colouring: blue - cyan - green - yellow - orange
  const MULTI_STOPS = [[0, [70, 150, 255]], [0.18, [80, 215, 255]], [0.34, [100, 255, 205]], [0.52, [120, 255, 110]], [0.68, [225, 250, 80]], [0.82, [255, 200, 50]], [1, [255, 128, 40]]];
  function multi(x) {
    x = clamp01(x);
    for (let i = 1; i < MULTI_STOPS.length; i++) {
      const b = MULTI_STOPS[i];
      if (x <= b[0]) {
        const a = MULTI_STOPS[i - 1];
        return mix(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
      }
    }
    return MULTI_STOPS[MULTI_STOPS.length - 1][1];
  }
  // colour of a cell at frequency position x (0..1) and height y (0..1)
  function colorAt(id, x, y) {
    if (id === 'FL') return y > 0.83 ? [255, 98, 56] : [88, 255, 204];
    if (id === 'MULTI') return multi(x);
    if (id === 'TRAFFIC') return y > 0.8 ? [255, 70, 50] : y > 0.58 ? [255, 205, 60] : [90, 255, 120];
    return SOLID[id] || SOLID.BLUE;
  }

  function canvas(cls, parent) {
    const c = document.createElement('canvas');
    if (cls) c.className = cls;
    if (parent) parent.appendChild(c);
    return c;
  }

  // ---- 5x7 dot-matrix text on a canvas -----------------------------------------------------------
  function dotWidth(text, pitch) { return text.length * 6 * pitch - pitch; }
  function dotText(g, text, x, y, pitch, color, opts) {
    const o = opts || {};
    const size = pitch * (o.fill || 0.8);
    const font = VFD.FONT;
    if (o.ghost) {
      g.fillStyle = o.ghost;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === ' ') continue;
        for (let c = 0; c < 5; c++) for (let r = 0; r < 7; r++) g.fillRect(x + (i * 6 + c) * pitch, y + r * pitch, size, size);
      }
    }
    g.fillStyle = color;
    for (let i = 0; i < text.length; i++) {
      const glyph = font[text[i]] || font['?'];
      for (let c = 0; c < 5; c++) {
        if (!glyph[c]) continue;
        for (let r = 0; r < 7; r++) if (glyph[c] & (1 << r)) g.fillRect(x + (i * 6 + c) * pitch, y + r * pitch, size, size);
      }
    }
  }
  const dotCenter = (g, text, cx, y, pitch, color, opts) => dotText(g, text, cx - dotWidth(text, pitch) / 2, y, pitch, color, opts);

  // ---- slanted 7-segment digits, with the unlit "8" showing behind them --------------------------
  const SEG7 = { 0: 0x3f, 1: 0x06, 2: 0x5b, 3: 0x4f, 4: 0x66, 5: 0x6d, 6: 0x7d, 7: 0x07, 8: 0x7f, 9: 0x6f, '-': 0x40, ' ': 0 };
  function seg7(g, x, y, w, h, bits) {
    const t = w * 0.2;
    const k = 0.11; // slant
    const P = (px, py) => [x + px + (h - py) * k, y + py];
    const poly = (pts) => {
      pts.forEach((p, i) => {
        const q = P(p[0], p[1]);
        if (i) g.lineTo(q[0], q[1]);
        else g.moveTo(q[0], q[1]);
      });
      g.closePath();
    };
    const gap = 0.7;
    const hz = (cy) => poly([[gap + t * 0.5, cy], [gap + t, cy - t / 2], [w - gap - t, cy - t / 2], [w - gap - t * 0.5, cy], [w - gap - t, cy + t / 2], [gap + t, cy + t / 2]]);
    const vt = (cx, y0, y1) => poly([[cx, y0 + gap], [cx + t / 2, y0 + gap + t / 2], [cx + t / 2, y1 - gap - t / 2], [cx, y1 - gap], [cx - t / 2, y1 - gap - t / 2], [cx - t / 2, y0 + gap + t / 2]]);
    g.beginPath();
    if (bits & 0x01) hz(t / 2);
    if (bits & 0x02) vt(w - t / 2, t / 2, h / 2);
    if (bits & 0x04) vt(w - t / 2, h / 2, h - t / 2);
    if (bits & 0x08) hz(h - t / 2);
    if (bits & 0x10) vt(t / 2, h / 2, h - t / 2);
    if (bits & 0x20) vt(t / 2, t / 2, h / 2);
    if (bits & 0x40) hz(h / 2);
    g.fill();
  }
  // digits and ':' / '.' / '/' from the left edge x; returns nothing, the width is fixed per character
  function segText(g, str, x, y, w, h, color, ghost) {
    for (const ch of str) {
      if (ch === ':' || ch === '.' || ch === '/' || (ch === ' ' && str.length === 5 && str.indexOf(ch) !== 0)) {
        g.fillStyle = color;
        if (ch === '/') {
          g.beginPath();
          g.moveTo(x + 1, y + h);
          g.lineTo(x + w * 0.55, y);
          g.lineTo(x + w * 0.55 + 3, y);
          g.lineTo(x + 4, y + h);
          g.fill();
          x += w * 0.75;
        } else {
          if (ch === ' ') g.fillStyle = ghost;
          if (ch !== '.') g.fillRect(x + 3.6, y + h * 0.27, 4, 4);
          g.fillRect(x + 1.6, y + h * (ch === '.' ? 0.88 : 0.66), 4, 4);
          x += w * 0.6;
        }
        continue;
      }
      g.fillStyle = ghost;
      seg7(g, x, y, w, h, 0x7f);
      g.fillStyle = color;
      seg7(g, x, y, w, h, SEG7[ch] || 0);
      x += w + 6;
    }
  }

  // The glass of a set that has been in use for thirty years: a honeycomb grid, sagging filament wires, grain,
  // dust, fine scratches and the room reflected in the acrylic window.
  function paintOldGlass(c, w, h, s, logicalH) {
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    const rnd = noise(4242);
    const r = Math.max(2.2, 2.7 * s);
    const hw = r * Math.sqrt(3);
    g.strokeStyle = 'rgba(0,0,0,0.3)';
    g.lineWidth = Math.max(0.7, 0.5 * s);
    g.beginPath();
    for (let row = 0, y = 0; y < h + r; row++, y += r * 1.5) {
      for (let x = row % 2 ? hw / 2 : 0; x < w + hw; x += hw) {
        for (let k = 0; k < 4; k++) {
          const a = Math.PI / 6 + (k * Math.PI) / 3;
          if (k) g.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
          else g.moveTo(x + r * Math.cos(a), y + r * Math.sin(a));
        }
      }
    }
    g.stroke();
    for (let y = 22; y < logicalH - 8; y += 37) {
      for (const [dy, col, lw] of [[1.6, 'rgba(0,0,0,0.3)', 1], [0, 'rgba(255,170,130,0.2)', 0.75]]) {
        g.strokeStyle = col;
        g.lineWidth = Math.max(0.7, lw * s);
        g.beginPath();
        g.moveTo(0, (y + dy) * s);
        g.quadraticCurveTo(w / 2, (y + dy + 2.2) * s, w, (y + dy) * s);
        g.stroke();
      }
    }
    const specks = Math.round((w * h) / 90);
    for (let i = 0; i < specks; i++) {
      g.fillStyle = rnd() > 0.5 ? 'rgba(200,230,220,' + rnd() * 0.085 + ')' : 'rgba(0,0,0,' + rnd() * 0.2 + ')';
      g.fillRect(rnd() * w, rnd() * h, s * 1.1, s * 1.1);
    }
    for (let i = 0; i < 46; i++) {
      g.fillStyle = 'rgba(225,230,220,' + (0.12 + rnd() * 0.22) + ')';
      g.beginPath();
      g.arc(rnd() * w, rnd() * h, s * (0.4 + rnd() * 0.8), 0, Math.PI * 2);
      g.fill();
    }
    g.lineWidth = Math.max(0.5, 0.45 * s);
    for (let i = 0; i < 16; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      g.strokeStyle = 'rgba(230,235,230,' + (0.05 + rnd() * 0.1) + ')';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (rnd() - 0.3) * 90 * s, y + (rnd() - 0.5) * 24 * s);
      g.stroke();
    }
    const sheen = g.createLinearGradient(0, 0, w * 0.55, h * 1.5);
    sheen.addColorStop(0, 'rgba(210,225,235,0.09)');
    sheen.addColorStop(0.3, 'rgba(210,225,235,0.025)');
    sheen.addColorStop(0.31, 'rgba(210,225,235,0.085)');
    sheen.addColorStop(0.46, 'rgba(210,225,235,0)');
    g.fillStyle = sheen;
    g.fillRect(0, 0, w, h);
    const vig = g.createRadialGradient(w / 2, h / 2, h * 0.4, w / 2, h / 2, w * 0.62);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.42)');
    g.fillStyle = vig;
    g.fillRect(0, 0, w, h);
  }

  // The works of the display tube that can be seen through its face: the glass envelope and its frit seal, the
  // springs that hold the filaments taut, the getter's silver stain, and the row of leads along the bottom.
  function paintTube(c, w, h, s, lw, lh) {
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.setTransform(s, 0, 0, s, 0, 0);
    const metal = (x0, y0, x1, y1) => {
      const m = g.createLinearGradient(x0, y0, x1, y1);
      m.addColorStop(0, 'rgba(225,228,222,0.9)');
      m.addColorStop(0.5, 'rgba(130,134,128,0.85)');
      m.addColorStop(1, 'rgba(70,72,68,0.85)');
      return m;
    };
    const ring = (inset, r, width, style) => {
      g.strokeStyle = style;
      g.lineWidth = width;
      g.beginPath();
      g.roundRect(inset, inset, lw - inset * 2, lh - inset * 2, r);
      g.stroke();
    };
    // getter flash in one corner, with the faint colours at its rim
    const gx = lw - 16;
    const stain = g.createRadialGradient(gx, 34, 2, gx, 34, 40);
    stain.addColorStop(0, 'rgba(190,196,200,0.5)');
    stain.addColorStop(0.45, 'rgba(105,108,112,0.45)');
    stain.addColorStop(0.7, 'rgba(120,80,130,0.22)');
    stain.addColorStop(0.85, 'rgba(70,110,120,0.14)');
    stain.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = stain;
    g.fillRect(lw - 58, 0, 58, 80);
    // filament supports: a bus bar at each end, a tab and a coil spring per wire
    g.globalAlpha = 0.75;
    for (const [x, dir] of [[9, 1], [lw - 9, -1]]) {
      g.fillStyle = metal(x - 3, 0, x + 3, 0);
      g.fillRect(x - 2.5, 14, 5, lh - 34);
      for (let y = 22; y < lh - 8; y += 37) {
        g.fillStyle = metal(0, y - 4, 0, y + 4);
        g.fillRect(dir > 0 ? x : x - 9, y - 3.5, 9, 7);
        g.strokeStyle = 'rgba(205,200,188,0.8)';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x + dir * 9, y);
        for (let k = 1; k <= 8; k++) g.lineTo(x + dir * (9 + k * 1.8), y + (k === 8 ? 0 : k % 2 ? -3 : 3));
        g.stroke();
        g.fillStyle = 'rgba(40,42,40,0.9)';
        g.beginPath();
        g.arc(x, y, 1.6, 0, Math.PI * 2);
        g.fill();
      }
    }
    // leads coming out through the seal
    g.globalAlpha = 0.55;
    for (let x = 52; x < lw - 52; x += 12.5) {
      g.fillStyle = metal(x, 0, x + 4, 0);
      g.fillRect(x, lh - 8, 4, 8);
      g.fillRect(x - 1, lh - 10, 6, 3);
      g.strokeStyle = 'rgba(150,140,110,0.3)';
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(x + 2, lh - 10);
      g.lineTo(x + 2 + (x < lw / 2 ? 5 : -5), lh - 17);
      g.stroke();
    }
    g.globalAlpha = 1;
    ring(7, 13, 2.4, 'rgba(160,152,128,0.34)'); // frit seal
    ring(9.4, 11, 1, 'rgba(0,0,0,0.5)');
    ring(2, 17, 3.2, 'rgba(188,214,220,0.3)'); // edge of the glass
    ring(4.4, 15, 1.2, 'rgba(0,0,0,0.55)');
    const shine = g.createLinearGradient(0, 0, lw, 0);
    shine.addColorStop(0, 'rgba(255,255,255,0)');
    shine.addColorStop(0.18, 'rgba(255,255,255,0.45)');
    shine.addColorStop(0.55, 'rgba(255,255,255,0.08)');
    shine.addColorStop(0.82, 'rgba(255,255,255,0.3)');
    shine.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = shine;
    g.fillRect(16, 2.6, lw - 32, 1.3);
    g.fillRect(16, lh - 3.2, lw - 32, 0.8);
    // the sealed-off exhaust tip
    g.fillStyle = metal(0, lh - 34, 0, lh - 22);
    g.beginPath();
    g.ellipse(lw - 30, lh - 22, 9, 6, 0, 0, Math.PI * 2);
    g.globalAlpha = 0.45;
    g.fill();
    g.globalAlpha = 1;
  }

  // A lit layer with its halo: draw into .g, then composite() puts the blurred copies under the crisp one.
  class Glow {
    constructor(view) {
      this.view = view;
      this.ctx = view.getContext('2d');
      this.lit = canvas();
      this.g = this.lit.getContext('2d');
      this.mips = [canvas(), canvas(), canvas()];
      this.base = canvas();
      this.bg = this.base.getContext('2d');
      this.front = canvas(); // what sits in front of the phosphor: filament wires and the grid mesh
      this.old = canvas(); // ... and the same for the aged finish
      this.aged = false;
    }

    resize(w, h, s) {
      this.w = w;
      this.h = h;
      this.s = s;
      for (const c of [this.view, this.lit, this.base]) {
        c.width = Math.max(1, Math.round(w * s));
        c.height = Math.max(1, Math.round(h * s));
      }
      const f = this.front;
      f.width = this.view.width;
      f.height = this.view.height;
      const fg = f.getContext('2d');
      const tile = canvas();
      const p = Math.max(3, Math.round(3.2 * s));
      tile.width = tile.height = p;
      const tg = tile.getContext('2d');
      tg.fillStyle = 'rgba(0,0,0,0.3)';
      tg.fillRect(0, 0, p, 1);
      tg.fillRect(0, 0, 1, p);
      fg.fillStyle = fg.createPattern(tile, 'repeat');
      fg.fillRect(0, 0, f.width, f.height);
      for (let y = 30; y < h - 10; y += 46) {
        fg.fillStyle = 'rgba(0,0,0,0.22)';
        fg.fillRect(0, (y + 1.3) * s, f.width, Math.max(1, s * 0.7));
        fg.fillStyle = 'rgba(255,190,150,0.085)';
        fg.fillRect(0, y * s, f.width, Math.max(1, s * 0.6));
      }
      paintOldGlass(this.old, this.view.width, this.view.height, s, h);
      if (this.tube) paintTube(this.works || (this.works = canvas()), this.view.width, this.view.height, s, w, h);
      this.mips.forEach((m, i) => {
        m.width = Math.max(1, Math.round((w * s) / (2 << i)));
        m.height = Math.max(1, Math.round((h * s) / (2 << i)));
      });
    }

    begin() {
      const g = this.g;
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (this.aged && !this.small) {
        // phosphor afterglow: the last frame fades out instead of vanishing
        g.globalCompositeOperation = 'destination-out';
        g.fillStyle = 'rgba(0,0,0,0.66)';
        g.fillRect(0, 0, this.lit.width, this.lit.height);
        g.globalCompositeOperation = 'source-over';
      } else g.clearRect(0, 0, this.lit.width, this.lit.height);
      g.setTransform(this.s, 0, 0, this.s, 0, 0);
      return g;
    }

    printLayer() {
      if (!this.ink) this.ink = canvas();
      if (this.ink.width !== this.view.width || this.ink.height !== this.view.height) {
        this.ink.width = this.view.width;
        this.ink.height = this.view.height;
      }
      this.print = this.ink.getContext('2d');
      this.print.setTransform(1, 0, 0, 1, 0, 0);
      this.print.clearRect(0, 0, this.ink.width, this.ink.height);
    }

    composite(gain) {
      let src = this.lit;
      for (const m of this.mips) {
        const g = m.getContext('2d');
        g.clearRect(0, 0, m.width, m.height);
        g.drawImage(src, 0, 0, m.width, m.height);
        src = m;
      }
      const ctx = this.ctx;
      const { width, height } = this.view;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(this.base, 0, 0);
      ctx.globalCompositeOperation = 'lighter';
      const weights = this.aged && !this.small ? [0.55, 0.74, 0.95] : [0.28, 0.4, 0.5];
      for (let i = 0; i < 3; i++) {
        ctx.globalAlpha = weights[i] * gain;
        ctx.drawImage(this.mips[i], 0, 0, width, height);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = this.aged && !this.small ? gain * 0.86 : gain;
      ctx.drawImage(this.lit, 0, 0);
      if (this.aged && !this.small) {
        // the face of an old tube is never razor sharp
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = gain * 0.16;
        const o = Math.max(1, this.s * 1.3);
        ctx.drawImage(this.lit, o, 0);
        ctx.drawImage(this.lit, -o, 0);
        ctx.drawImage(this.lit, 0, o);
      }
      ctx.globalAlpha = 1;
      // the grid only shows where there is glass behind it (not across the metal around the receiver window)
      ctx.globalCompositeOperation = 'source-atop';
      ctx.drawImage(this.aged ? this.old : this.front, 0, 0);
      if (this.aged && this.tube) {
        if (this.grids) ctx.drawImage(this.grids, 0, 0);
        ctx.drawImage(this.works, 0, 0);
      }
      if (this.ink) ctx.drawImage(this.ink, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // ---- chrome painting ----------------------------------------------------------------------------
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  // rectangle with 45-degree-ish corner cuts (top cuts `t`, bottom cuts `b`), corners slightly rounded
  function chamfer(g, x, y, w, h, t, b, r) {
    const pts = [[x + t, y], [x + w - t, y], [x + w, y + t], [x + w, y + h - b], [x + w - b, y + h], [x + b, y + h], [x, y + h - b], [x, y + t]];
    g.beginPath();
    g.moveTo((pts[7][0] + pts[0][0]) / 2, (pts[7][1] + pts[0][1]) / 2);
    for (let i = 0; i < 8; i++) {
      const p = pts[i];
      const n = pts[(i + 1) % 8];
      g.arcTo(p[0], p[1], n[0], n[1], r);
    }
    g.closePath();
  }

  function vgrad(g, y0, y1, stops) {
    const gr = g.createLinearGradient(0, y0, 0, y1);
    for (const s of stops) gr.addColorStop(s[0], s[1]);
    return gr;
  }

  // deterministic noise, so the brushed finish is the same at every resize
  function noise(seed) {
    let s = seed;
    return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  }

  // the aged set is brushed silver; the new one keeps its champagne finish
  let silver = true;
  const ink = () => (silver ? '#2a2d32' : '#37322a');

  function paintDeckPlate(g, x, y, w, h) {
    // outer shadow edge, champagne body, brushed grain, bevel
    roundRect(g, x - 2, y - 1, w + 4, h + 4, 24);
    g.fillStyle = silver ? '#121315' : '#17140f';
    g.fill();
    roundRect(g, x, y, w, h, 22);
    g.fillStyle = vgrad(g, y, y + h, silver
      ? [[0, '#ffffff'], [0.035, '#e8ebee'], [0.12, '#c3c7cc'], [0.45, '#adb1b7'], [0.7, '#c2c6cb'], [0.93, '#8e9298'], [1, '#505359']]
      : [[0, '#f6f2e8'], [0.035, '#e2dccd'], [0.12, '#bdb5a4'], [0.45, '#a9a190'], [0.7, '#bcb4a2'], [0.93, '#8d8575'], [1, '#575043']]);
    g.fill();
    g.save();
    g.clip();
    const rnd = noise(9157 + y);
    for (let i = 0; i < 2600; i++) {
      const ly = y + rnd() * h;
      const lx = x + rnd() * w - 60;
      g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,' + (0.03 + rnd() * 0.13) + ')' : 'rgba(25,28,34,' + (0.02 + rnd() * 0.07) + ')';
      g.fillRect(lx, ly, 30 + rnd() * 240, 0.6 + rnd() * 0.6);
    }
    const side = g.createLinearGradient(x, 0, x + w, 0);
    side.addColorStop(0, 'rgba(255,255,255,0.22)');
    side.addColorStop(0.03, 'rgba(0,0,0,0.12)');
    side.addColorStop(0.3, 'rgba(255,255,255,0.14)');
    side.addColorStop(0.62, 'rgba(0,0,0,0.04)');
    side.addColorStop(0.97, 'rgba(255,255,255,0.14)');
    side.addColorStop(1, 'rgba(0,0,0,0.3)');
    g.fillStyle = side;
    g.fillRect(x, y, w, h);
    g.restore();
    roundRect(g, x + 8, y + 7, w - 16, h - 14, 16);
    g.strokeStyle = vgrad(g, y, y + h, [[0, 'rgba(255,255,255,0.85)'], [0.5, 'rgba(255,255,255,0.15)'], [1, 'rgba(40,34,24,0.55)']]);
    g.lineWidth = 2;
    g.stroke();
  }

  function paintWell(g, x, y, w, h, t, b) {
    // a black smoked window set into the metal: bright lip, dark rim, glossy black
    chamfer(g, x - 7, y - 7, w + 14, h + 14, t + 3, b + 3, 14);
    g.fillStyle = vgrad(g, y - 7, y + h + 7, silver ? [[0, '#43464b'], [0.5, '#8b8f95'], [0.97, '#fbfdff'], [1, '#c4c8cd']] : [[0, '#4a4438'], [0.5, '#8d8676'], [0.97, '#fbf8ee'], [1, '#c9c2b0']]);
    g.fill();
    chamfer(g, x - 3, y - 3, w + 6, h + 6, t + 1, b + 1, 12);
    g.fillStyle = vgrad(g, y, y + h, [[0, '#050505'], [1, '#2b2822']]);
    g.fill();
    chamfer(g, x, y, w, h, t, b, 11);
    g.fillStyle = vgrad(g, y, y + h, [[0, '#222226'], [0.2, '#151518'], [0.75, '#09090b'], [1, '#121214']]);
    g.fill();
    chamfer(g, x + 5, y + 5, w - 10, h - 10, t - 2, b - 2, 9);
    g.strokeStyle = 'rgba(255,255,255,0.09)';
    g.lineWidth = 1.2;
    g.stroke();
  }

  function text(g, str, x, y, size, color, opts) {
    const o = opts || {};
    g.font = (o.italic ? 'italic ' : '') + (o.weight || 700) + ' ' + size + 'px ' + FONT_UI;
    g.textAlign = o.align || 'center';
    g.textBaseline = 'middle';
    if ('letterSpacing' in g) g.letterSpacing = (o.spacing || 0) + 'px';
    if (o.engrave) {
      g.fillStyle = 'rgba(255,255,255,0.6)';
      g.fillText(str, x, y + 1);
    }
    g.fillStyle = color;
    g.fillText(str, x, y);
    if ('letterSpacing' in g) g.letterSpacing = '0px';
  }

  // our own mark: five little analyzer bars under a rising arc
  function paintLogo(g, x, y, height) {
    const k = height / 30;
    g.save();
    g.translate(x, y);
    g.scale(k, k);
    g.beginPath();
    g.arc(21, 22, 19, Math.PI * 1.12, Math.PI * 1.88);
    g.strokeStyle = '#f2cf7a';
    g.lineWidth = 3;
    g.stroke();
    const hs = [9, 17, 23, 15, 11];
    for (let i = 0; i < 5; i++) {
      g.fillStyle = i < 2 ? '#62c8ff' : i < 4 ? '#6ff2d0' : '#f2cf7a';
      g.fillRect(2 + i * 8.4, 30 - hs[i], 5.6, hs[i]);
    }
    g.restore();
    g.save();
    g.translate(x + 46 * k, y + 16 * k);
    g.transform(1, 0, -0.18, 1, 0, 0);
    g.font = '900 ' + 31 * k + 'px ' + FONT_UI;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillStyle = vgrad(g, -13 * k, 13 * k, [[0, '#ffffff'], [0.5, '#e9edf2'], [0.52, '#b9c0ca'], [1, '#f4f6f8']]);
    g.fillText('VFD SPECTRUM', 0, 0, 262 * k);
    const used = Math.min(262 * k, g.measureText('VFD SPECTRUM').width);
    g.font = '900 ' + 31 * k + 'px ' + FONT_UI;
    g.fillStyle = '#f2cf7a';
    g.fillText('7000', used + 8 * k, 0);
    g.restore();
  }

  function paintChrome(g, info) {
    g.fillStyle = '#050505';
    g.fillRect(0, 0, W, H);
    paintDeckPlate(g, 4, 3, 1382, 358);
    paintDeckPlate(g, 4, 378, 1382, 362);

    // ---- upper deck ----
    paintWell(g, 38, 22, 1236, 310, 38, 38);
    paintLogo(g, 104, 33, 29);
    const line = (x0, x1, y) => {
      const gr = g.createLinearGradient(x0, 0, x1, 0);
      gr.addColorStop(0, 'rgba(190,170,130,0.05)');
      gr.addColorStop(0.5, 'rgba(190,170,130,0.55)');
      gr.addColorStop(1, 'rgba(190,170,130,0.05)');
      g.fillStyle = gr;
      g.fillRect(x0, y, x1 - x0, 1.4);
    };
    roundRect(g, TITLE.x - 4, TITLE.y - 3, TITLE.w + 8, TITLE.h + 6, 6);
    g.fillStyle = vgrad(g, TITLE.y - 3, TITLE.y + TITLE.h + 3, [[0, '#000'], [0.85, '#08090b'], [1, '#5a5e64']]);
    g.fill();
    text(g, 'DIGITAL SPECTRUM ANALYZER', 1097, 38, 12.5, '#e8e2d2');
    text(g, 'SA-7000   /   ' + info.bands + ' BAND', 1097, 54, 12.5, '#e6c583', { italic: true });
    // gloss across the corner of the window
    g.save();
    chamfer(g, 38, 22, 1236, 310, 38, 38, 11);
    g.clip();
    g.beginPath();
    g.moveTo(38, 22);
    g.lineTo(190, 22);
    g.lineTo(38, 250);
    g.closePath();
    g.fillStyle = 'rgba(255,255,255,0.035)';
    g.fill();
    g.restore();
    // glass surround
    roundRect(g, LIST.x - 2, G.y - 4, G.x + G.w - LIST.x + 4, G.h + 8, 12);
    g.fillStyle = '#030305';
    g.fill();
    // legends under the glass
    BOTTOM_LABELS.forEach((l, i) => {
      const cx = 133 + i * 112.5;
      g.fillStyle = '#6f6752';
      g.fillRect(cx - 42, 308, 84, 2.4);
      text(g, l[0], cx, 319, 9.5, '#cfc9ba');
    });
    // side column legends (the values under PEAK / LEVEL / ILLUM are live text elements)
    text(g, 'POWER', 1327, 72, 11.5, ink(), { engrave: true });
    text(g, 'RESET', 1327, 340, 11, ink(), { engrave: true });

    // ---- lower deck ----
    paintWell(g, 40, 392, 1064, 236, 34, 34);
    paintWell(g, 1126, 392, 228, 236, 28, 14);
    text(g, 'COLOR SELECT', 1240, 411, 12.5, '#e4ddca');
    paintLogo(g, 276, 398, 19);
    text(g, 'STEREO    /    DIGITAL  AUDIO  RECEIVER', 663, 408, 12.5, '#d9d3c2');
    text(g, 'RX-7000', 1042, 409, 18, '#e6c583', { italic: true, align: 'right' });
    // CD slot
    g.strokeStyle = '#d6d1c4';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(295, 530, 10, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(295, 530, 2.6, 0, Math.PI * 2);
    g.stroke();
    text(g, 'CD', 324, 530, 13, '#d6d1c4');
    roundRect(g, 345, 517, 650, 29, 6);
    g.fillStyle = vgrad(g, 517, 546, [[0, '#000'], [0.7, '#111113'], [0.86, '#5d5c60'], [1, '#1a1a1c']]);
    g.fill();
    roundRect(g, 351, 523, 638, 15, 4);
    g.fillStyle = '#030303';
    g.fill();
    const rnd = noise(77);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = 'rgba(255,255,255,' + rnd() * 0.09 + ')';
      g.fillRect(352 + rnd() * 634, rnd() > 0.5 ? 523 + rnd() * 3 : 534 + rnd() * 3, 1.6, 1);
    }
    // vent ticks right of the display
    g.fillStyle = '#4d4c49';
    for (let i = 0; i < 14; i++) g.fillRect(1077, 442 + i * 10.3, 12, 3);
    // key bays
    const bay = (x, w) => {
      roundRect(g, x - 2, 650, w + 4, 58, 10);
      g.fillStyle = vgrad(g, 650, 708, silver ? [[0, '#54585e'], [1, '#fbfdff']] : [[0, '#5a5344'], [1, '#fdfaf0']]);
      g.fill();
      roundRect(g, x, 652, w, 54, 9);
      g.fillStyle = '#0a0a09';
      g.fill();
    };
    bay(100, 522);
    bay(638, 564);
    bay(1243, 103);
    // speaker slots
    for (let i = 0; i < 5; i++) {
      g.fillStyle = '#25221c';
      g.fillRect(47 + i * 7, 664, 3.6, 31);
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillRect(50.6 + i * 7, 664, 1, 31);
    }
    g.fillStyle = 'rgba(40,34,24,0.45)';
    g.fillRect(26, 730, 1338, 1.4);
    // function LED
    const led = g.createRadialGradient(1221, 678, 0, 1221, 680, 7);
    led.addColorStop(0, info.power ? '#ffd9a0' : '#8a6a55');
    led.addColorStop(0.45, info.power ? '#ff6a1e' : '#5a2c18');
    led.addColorStop(1, '#2a1208');
    g.beginPath();
    g.arc(1221, 680, 7, 0, Math.PI * 2);
    g.fillStyle = led;
    g.fill();

    // the feature printing every component of the period carried
    const print = (str, x, y, o) => text(g, str, x, y, 8.6, ink(), Object.assign({ engrave: true, spacing: 0.9 }, o));
    print('HI-FI STEREO GRAPHIC ANALYZER', 100, 348.5, { align: 'left' });
    print('DIGITAL SIGNAL PROCESSOR   \u2022   FL DISPLAY SYSTEM', 695, 348.5);
    print(info.bands + ' BAND REAL TIME', 1206, 348.5, { align: 'right', italic: true });
    print('1BIT D/A CONVERTER', 100, 720, { align: 'left' });
    print('8 TIMES OVERSAMPLING DIGITAL FILTER', 360, 720);
    print('SUPER BASS   \u2022   3D SURROUND', 638, 720, { align: 'left' });
    print('SYNTHESIZER TIMER', 1198, 720, { align: 'right', italic: true });

    // knob dial: ticks and +/- around the GAIN knob
    const cx = 155;
    const cy = 500;
    for (let i = 0; i <= 44; i++) {
      const a = (Math.PI / 180) * (-228 + (i * 276) / 44);
      g.strokeStyle = '#c9c1a8';
      g.lineWidth = i % 11 === 0 ? 2.4 : 1.5;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * 91, cy + Math.sin(a) * 91);
      g.lineTo(cx + Math.cos(a) * 101, cy + Math.sin(a) * 101);
      g.stroke();
    }
    text(g, '\u2212', 66, 576, 18, '#e4ddca');
    text(g, '+', 243, 576, 18, '#e4ddca');
  }

  // thirty years of use on the metal: a warm cast, grime in the corners, hairline scratches and dust
  function paintWear(g) {
    const rnd = noise(31337);
    g.save();
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = '#dfe1e3';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 70; i++) {
      const x = rnd() * W;
      const y = [6, 355, 382, 736][Math.floor(rnd() * 4)];
      const r = 14 + rnd() * 60;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(92,94,98,' + (0.1 + rnd() * 0.2) + ')');
      gr.addColorStop(1, 'rgba(92,94,98,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = rnd() > 0.55 ? 'rgba(255,255,255,' + rnd() * 0.14 + ')' : 'rgba(10,12,16,' + rnd() * 0.2 + ')';
      g.fillRect(rnd() * W, rnd() * H, 1.3, 1.3);
    }
    g.lineWidth = 0.7;
    for (let i = 0; i < 150; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      g.strokeStyle = rnd() > 0.45 ? 'rgba(255,255,255,' + (0.12 + rnd() * 0.3) + ')' : 'rgba(20,22,28,' + (0.12 + rnd() * 0.25) + ')';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (rnd() - 0.5) * 70, y + (rnd() - 0.5) * 16);
      g.stroke();
    }
    g.restore();
  }

  // ---- the deck --------------------------------------------------------------------------------------
  VFD.createDeck = function (host, api) {
    const state = { finish: 'vintage', pattern: 'BLUE', color: '', illum: 0, peak: true, level: 1, knob: 'gain', memory: DEFAULT_MEMORY.map((m) => m.slice()) };

    const vintage = () => state.finish !== 'new';
    const bandCount = () => (vintage() ? BANDS_VINTAGE : BANDS_NEW);

    host.innerHTML = '';
    const unit = document.createElement('div');
    unit.className = 'dk-unit';
    host.appendChild(unit);
    const chrome = canvas('dk-chrome', unit);
    const analyzer = canvas('dk-analyzer', unit);
    const receiver = canvas('dk-receiver', unit);
    Object.assign(analyzer.style, { left: G.x + 'px', top: G.y + 'px', width: G.w + 'px', height: G.h + 'px' });
    Object.assign(receiver.style, { left: R.x + 'px', top: R.y + 'px', width: R.w + 'px', height: R.h + 'px' });
    const film = canvas('dk-film', unit);
    film.width = W;
    film.height = H;
    (function paintFilm(g) {
      const lamp = g.createRadialGradient(W * 0.2, -120, 40, W * 0.2, -120, W * 0.85);
      lamp.addColorStop(0, 'rgba(238,244,255,0.17)');
      lamp.addColorStop(0.5, 'rgba(230,238,255,0.04)');
      lamp.addColorStop(1, 'rgba(230,238,255,0)');
      g.fillStyle = lamp;
      g.fillRect(0, 0, W, H);
      const shade = g.createLinearGradient(0, 0, W, H);
      shade.addColorStop(0.35, 'rgba(0,0,0,0)');
      shade.addColorStop(1, 'rgba(2,4,8,0.34)');
      g.fillStyle = shade;
      g.fillRect(0, 0, W, H);
      const rnd = noise(2024);
      for (let i = 0; i < 26000; i++) {
        g.fillStyle = rnd() > 0.5 ? 'rgba(245,248,255,' + rnd() * 0.075 + ')' : 'rgba(0,0,0,' + rnd() * 0.13 + ')';
        g.fillRect(rnd() * W, rnd() * H, 1.6, 1.6);
      }
    })(film.getContext('2d'));
    const main = new Glow(analyzer);
    main.tube = true;
    const sub = new Glow(receiver);
    sub.small = true;

    const el = (tag, cls, rect, parent) => {
      const e = document.createElement(tag);
      e.className = cls;
      if (tag === 'button') e.type = 'button';
      if (rect) Object.assign(e.style, { left: rect[0] + 'px', top: rect[1] + 'px', width: rect[2] + 'px', height: rect[3] + 'px' });
      (parent || unit).appendChild(e);
      return e;
    };
    const key = (cls, rect, label, action, title) => {
      const b = el('button', 'dk-key ' + cls, rect);
      b.innerHTML = '<span>' + label + '</span>';
      if (action) b.dataset.action = action;
      if (title) b.title = title;
      return b;
    };
    const press = (b, fn) => b.addEventListener('click', (e) => {
      fn();
      if (e.detail > 0) b.blur();
    });
    unit.addEventListener('click', (e) => {
      if (e.target.closest('.dk-key, .dk-pat, .dk-legend, .dk-power, .dk-timer')) api.beep();
    });
    const save = () => api.save();
    const say = (t) => api.flash(t);
    const powered = () => api.info().power;

    // glass: a click steps through the patterns (or switches the unit on)
    const glass = el('button', 'dk-glass', [G.x, G.y, G.w, G.h]);
    glass.title = 'クリックでパターン切替';
    press(glass, () => {
      if (api.swallowed()) return;
      if (!powered()) api.action('power');
      else cyclePattern(1);
    });
    glass.addEventListener('wheel', (e) => {
      if (!powered()) return;
      e.preventDefault();
      api.stepDim(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });

    // pattern list
    const list = el('div', 'dk-list', [LIST.x, G.y, LIST.w, 192]);
    const items = PATTERNS.map((p) => {
      const b = el('button', 'dk-pat', null, list);
      b.dataset.pattern = p;
      const c = canvas('', b);
      c.width = 270;
      c.height = 48;
      press(b, () => {
        if (!powered()) api.action('power');
        setPattern(p);
      });
      b.setAttribute('aria-label', p);
      return { id: p, b, c };
    });
    const demo = key('demo', [59, 271, 91, 27], 'DEMO', 'src-demo', 'デモ音源');

    BOTTOM_LABELS.forEach((l, i) => {
      const b = el('button', 'dk-legend', [133 + i * 112.5 - 46, 302, 92, 28]);
      b.title = l[2];
      b.setAttribute('aria-label', l[0]);
      press(b, () => {
        if (l[1] === 'peak') togglePeak();
        else api.action(l[1]);
      });
    });

    // side column
    const power = el('button', 'dk-power', [1307, 20, 41, 41]);
    power.dataset.action = 'power';
    power.title = 'POWER (P)';
    power.setAttribute('aria-label', 'Power');
    power.innerHTML = '<i></i>';
    const peakKey = key('black', [1286, 90, 84, 43], 'PEAK', null, 'ピーク表示');
    const levelKey = key('black', [1286, 156, 84, 43], 'LEVEL', null, '感度 LOW / MID / HIGH');
    const illumKey = key('black', [1286, 222, 84, 43], 'ILLUM', 'illum', 'キーの照明色 (I)');
    const val = (y) => el('div', 'dk-value', [1286, y, 84, 14]);
    const peakVal = val(132);
    const levelVal = val(198);
    const illumVal = val(264);
    const reset = el('button', 'dk-pin', [1314, 298, 27, 27]);
    reset.dataset.action = 'reset';
    reset.title = 'RESET: 出荷状態に戻す';
    reset.setAttribute('aria-label', 'Reset');

    // GAIN / VOL knob
    const knob = el('div', 'dk-knob', [72, 417, 166, 166]);
    knob.tabIndex = 0;
    knob.setAttribute('role', 'slider');
    knob.title = 'ドラッグ / ホイールで調整。クリックで GAIN ⇔ VOL';
    knob.innerHTML = '<div class="ring"></div><div class="cap"></div><div class="ind"><i></i></div>';
    const knobLabel = el('div', 'dk-knoblabel', [75, 605, 160, 18]);
    const knobValue = () => api.knob(state.knob);
    const knobSet = (v) => api.setKnob(state.knob, clamp01(v));
    let drag = null;
    knob.addEventListener('pointerdown', (e) => {
      try { knob.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
      drag = { y: e.clientY, x: e.clientX, v: knobValue(), moved: false };
      e.preventDefault();
    });
    knob.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const d = drag.y - e.clientY + (e.clientX - drag.x);
      if (Math.abs(d) > 3) drag.moved = true;
      if (drag.moved) knobSet(drag.v + d / 180);
    });
    knob.addEventListener('pointerup', () => {
      if (drag && !drag.moved) {
        state.knob = state.knob === 'gain' ? 'vol' : 'gain';
        say(state.knob === 'gain' ? 'KNOB GAIN' : 'KNOB VOL');
        save();
      }
      drag = null;
    });
    knob.addEventListener('pointercancel', () => (drag = null));
    knob.addEventListener('wheel', (e) => {
      e.preventDefault();
      knobSet(knobValue() - Math.sign(e.deltaY) * 0.03);
    }, { passive: false });
    knob.addEventListener('keydown', (e) => {
      const step = { ArrowUp: 0.025, ArrowRight: 0.025, ArrowDown: -0.025, ArrowLeft: -0.025 }[e.key];
      if (step === undefined) return;
      e.preventDefault();
      knobSet(knobValue() + step);
    });

    const slot = el('button', 'dk-slot', [282, 512, 716, 39]);
    slot.title = '音声ファイルを開く (O)';
    slot.setAttribute('aria-label', 'Open audio files');
    press(slot, () => api.openFiles());
    const slotLamp = el('i', 'dk-slotlamp', [1012, 528, 30, 3.5]);

    // colour keys
    const colorKeys = [['BLUE', 1148, 431], ['GREEN', 1237, 431], ['AMBER', 1148, 492], ['MULTI', 1237, 492]].map((c) => {
      const b = key('green sq', [c[1], c[2], 81, 52], c[0], null, c[0] + '（もう一度押すと自動に戻る）');
      press(b, () => {
        if (!powered()) return;
        state.color = state.color === c[0] ? '' : c[0];
        say('COLOR ' + (state.color || 'AUTO'));
        save();
      });
      return { id: c[0], b };
    });
    const colorKey = key('green sq', [1148, 553, 170, 51], 'COLOR', 'color', '色を順に切替 (C)');

    // bottom row
    const memoryKeys = [0, 1, 2, 3, 4, 5].map((i) => {
      const b = key('green', [103 + i * 86.6, 655, 83, 48], String(i + 1), null, 'タップで呼び出し / 長押しで今のパターンと色を登録');
      let timer = null;
      let stored = false;
      b.addEventListener('pointerdown', () => {
        stored = false;
        timer = setTimeout(() => {
          if (!powered()) return;
          stored = true;
          state.memory[i] = [state.pattern, state.color];
          say('MEMORY ' + (i + 1));
          save();
        }, 700);
      });
      const stop = () => clearTimeout(timer);
      b.addEventListener('pointerup', stop);
      b.addEventListener('pointerleave', stop);
      b.addEventListener('pointercancel', stop);
      press(b, () => {
        if (stored) return;
        if (!powered()) api.action('power');
        state.color = state.memory[i][1];
        setPattern(state.memory[i][0]);
      });
      return b;
    });
    const micKey = key('dark', [641, 655, 92, 48], 'MIC', 'src-mic', 'マイク');
    const sysKey = key('dark', [734.5, 655, 92, 48], api.native ? 'SYS' : 'TAB', 'src-tab', api.native ? 'Mac の再生音' : '別タブの音声');
    const prevKey = key('dark', [828, 655, 92, 48], '&#9664;', null, 'タップ: 前の曲 / 長押し: 巻戻し');
    api.bindHold(prevKey, -1);
    const playKey = key('dark', [921.5, 655, 92, 48], '&#9654;&#10074;&#10074;', 'play', '再生 / 停止 (Space)');
    const nextKey = key('dark', [1015, 655, 92, 48], '&#9654;', null, 'タップ: 次の曲 / 長押し: 早送り');
    api.bindHold(nextKey, 1);
    const nightKey = key('dark', [1108.5, 655, 91, 48], 'NIGHT', 'dim', '夜間の減光 (D)');
    key('green func', [1246, 655, 97, 48], 'FUNC', 'settings', '設定 (,)');
    const timerKey = el('button', 'dk-timer', [770, 558, 235, 44]);
    timerKey.title = 'クリック: 時計 → タイマー(0から) → 時計';
    timerKey.setAttribute('aria-label', 'Clock / timer');
    press(timerKey, () => api.toggleTimer());

    // ---- settings owned by the deck ----
    function setPattern(p) {
      if (!PATTERNS.includes(p)) return;
      state.pattern = p;
      say(p);
      save();
    }
    function cyclePattern(dir) {
      setPattern(PATTERNS[(PATTERNS.indexOf(state.pattern) + (dir || 1) + PATTERNS.length) % PATTERNS.length]);
    }
    function cycleColor(dir) {
      const cur = COLORS.indexOf(colorId());
      state.color = COLORS[(cur + (dir || 1) + COLORS.length) % COLORS.length];
      say('COLOR ' + state.color);
      save();
    }
    function cycleIllum() {
      state.illum = (state.illum + 1) % ILLUMS.length;
      say('ILLUM ' + ILLUMS[state.illum].id);
      applyIllum();
      save();
    }
    function togglePeak() {
      if (!powered()) return;
      state.peak = !state.peak;
      say(state.peak ? 'PEAK ON' : 'PEAK OFF');
      save();
    }
    press(peakKey, togglePeak);
    press(levelKey, () => {
      if (!powered()) return;
      state.level = (state.level + 1) % LEVELS.length;
      api.setKnob('gain', LEVELS[state.level].sens);
      say('LEVEL ' + LEVELS[state.level].id);
      save();
    });
    const colorId = () => state.color || (vintage() ? 'FL' : PATTERN_COLOR[state.pattern]);
    function applyIllum() {
      unit.style.setProperty('--il', ILLUMS[state.illum].rgb.join(','));
    }

    // ---- sizing ----
    let scale = 1;
    let px = 1; // device pixels per design unit of the canvases
    let chromeKey = '';
    let theater = false;
    function resize() {
      const bw = host.clientWidth;
      const bh = host.clientHeight;
      if (!bw || !bh) return;
      const vw = W;
      // the display-only view shows the upper deck alone
      unit.style.clipPath = theater ? 'inset(0 0 ' + (H - TOP_H) + 'px 0)' : '';
      const vh = theater ? TOP_H : H;
      scale = Math.max(0.2, Math.min(bw / vw, bh / vh));
      unit.style.transform = 'translate(' + ((bw - W * scale) / 2).toFixed(1) + 'px,' + ((bh - vh * scale) / 2).toFixed(1) + 'px) scale(' + scale.toFixed(4) + ')';
      const want = Math.min(2.4, scale * (global.devicePixelRatio || 1));
      if (Math.abs(want - px) > 0.01 || !chromeKey) {
        px = want;
        chrome.width = Math.round(W * px);
        chrome.height = Math.round(H * px);
        main.resize(G.w, G.h, px);
        sub.resize(R.w, R.h, px);
        chromeKey = '';
        baseKey = '';
        subKey = '';
      }
    }
    new ResizeObserver(resize).observe(host);

    // ---- pattern list sprites ----
    let listKey = '';
    function paintList(lit) {
      const k = (lit ? state.pattern : '') + '|' + lit;
      if (k === listKey) return;
      listKey = k;
      for (const it of items) {
        const g = it.c.getContext('2d');
        const sel = lit && it.id === state.pattern;
        g.clearRect(0, 0, 270, 48);
        g.shadowColor = sel ? 'rgba(90,255,220,0.95)' : 'transparent';
        g.shadowBlur = sel ? 12 : 0;
        const col = sel ? '#c8fff0' : '#56706c';
        g.fillStyle = col;
        g.fillRect(6, 3, 10, 41);
        dotText(g, it.id, 27, 3, 6.1, col, { fill: 0.82 });
      }
    }

    // ---- analyzer ----
    let baseKey = '';
    let history = [];
    const STEP_MS = 46; // the analyzer is refreshed ~22 times a second, in visible steps
    const held = { bars: new Float32Array(MAX_BANDS), peaks: new Float32Array(MAX_BANDS), at: -1e9 };
    let discAngle = 0;
    const needle = [0, 0];
    const needleV = [0, 0];

    // Each grid pattern is described by cell(col, row) -> [polygon], so the unlit ghost and the lit cells share it.
    const quad = (g, p) => {
      g.beginPath();
      g.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
      g.closePath();
      g.fill();
    };
    const box = (x, y, w, h) => [x, y, x + w, y, x + w, y + h, x, y + h];
    const BASE = 167; // bottom of the bars, glass coordinates
    const TOPY = 11;

    let N = BANDS_VINTAGE;
    // x geometry is given for 32 bands; fewer bands share the same span with fatter cells
    const spread = () => 32 / N;
    function barLayout(left, pitch, width, rows) {
      const rp = (BASE - TOPY) / rows;
      return { rows, cell: (c, r) => box(left + c * pitch * spread(), BASE - (r + 1) * rp + rp * 0.3, width * spread() * (N < 20 ? 0.94 : 1), rp * 0.68) };
    }
    function buildLayouts(n) {
      N = n;
      const k = spread();
      const vt = n < 20;
      return {
      BLUE: barLayout(74, 30.1, 25, vt ? 14 : 16),
      FALL: barLayout(vt ? 74 : 42, vt ? 30.1 : 32.1, 26, vt ? 14 : 16),
      ECHO: barLayout(vt ? 74 : 58, vt ? 30.1 : 31, 24, vt ? 14 : 18),
      ICE: (() => {
        const rp = 4.9;
        return { rows: 26, cell: (c, r) => box(62 + c * 30.8 * k, 134 - (r + 1) * rp, 21 * k, 3.3) };
      })(),
      DIGI: (() => {
        const rp = (BASE - TOPY) / 22;
        return { rows: 22, cell: (c, r) => box(58 + c * 31.1 * k, BASE - (r + 1) * rp, 24 * k, rp * 0.62) };
      })(),
      TRI: (() => {
        const rows = 12;
        const rp = (BASE - TOPY) / rows;
        return {
          rows,
          cell: (c, r) => {
            const x = 58 + c * 31 * k;
            const y = BASE - (r + 1) * rp + 1;
            const h = rp - 2;
            const w = 30 * k;
            return (c + r) % 2 ? [x, y, x + w, y, x + w / 2, y + h] : [x + w / 2, y, x + w, y + h, x, y + h];
          },
        };
      })(),
      DEPTH: (() => {
        // a floor of cells running away from the viewer: columns converge toward a point above the glass
        const rows = 16;
        const cx = G.w / 2;
        const sx = (y) => 0.52 + 0.48 * ((y - TOPY) / (BASE - TOPY));
        const yAt = (u) => BASE - (BASE - TOPY) * (u * 1.14 - u * u * 0.14);
        return {
          rows,
          cell: (c, r) => {
            const y0 = yAt((r + 0.72) / rows);
            const y1 = yAt(r / rows);
            const x0 = (c - n / 2) * 30 * k + 2.5;
            const x1 = x0 + 24 * k;
            return [cx + x0 * sx(y0), y0, cx + x1 * sx(y0), y0, cx + x1 * sx(y1), y1, cx + x0 * sx(y1), y1];
          },
        };
      })(),
      RING: (() => {
        const rows = 11;
        const cx = G.w / 2;
        const cy = 172;
        const at = (a, r) => [cx - Math.cos(a) * r * 3.15, cy - Math.sin(a) * r];
        return {
          rows,
          cell: (c, r) => {
            const a0 = Math.PI * (0.015 + (c * 0.97) / n);
            const a1 = a0 + (Math.PI * 0.97 * 0.8) / n;
            const r0 = 44 + r * 11;
            const r1 = r0 + 7.6;
            return [].concat(at(a0, r0), at(a0, r1), at(a1, r1), at(a1, r0));
          },
        };
      })(),
      DISC: (() => {
        const rows = 8;
        const cx = G.w / 2;
        const cy = 90;
        return {
          rows,
          cell: (c, r) => {
            const a0 = (c / n) * Math.PI * 2 - Math.PI / 2 + discAngle;
            const a1 = a0 + ((Math.PI * 2) / n) * 0.72;
            const r0 = 27 + r * 6.8;
            const r1 = r0 + 4.8;
            return [cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0, cx + Math.cos(a0) * r1, cy + Math.sin(a0) * r1,
              cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1, cx + Math.cos(a1) * r0, cy + Math.sin(a1) * r0];
          },
        };
      })(),
          };
    }
    let LAYOUTS = buildLayouts(N);
    // a fixed unevenness per cell: no two segments of an old tube are equally bright
    const wear = [];
    const wr = noise(99);
    for (let i = 0; i < MAX_BANDS * 32; i++) wear.push(0.66 + wr() * 0.34);
    const worn = (c, r) => (vintage() ? wear[c * 32 + r] * (1 - 0.14 * Math.abs(c / (N - 1) - 0.45)) : 1);

    // the quarter-circle LOW / HIGH meters of the DEPTH pattern
    function fan(g, mirror, level, color, ghost) {
      const rings = 10;
      const ax = mirror ? G.w - 30 : 30;
      const ay = 113;
      const dir = mirror ? -1 : 1;
      const n = Math.round(clamp01(level) * rings);
      g.lineCap = 'butt';
      for (let r = 0; r < rings; r++) {
        const on = r < n;
        if (!on && !ghost) continue;
        g.strokeStyle = on && !ghost ? rgba(mix(color, [255, 255, 255], 0.12), 1) : rgba(color, 0.13);
        g.lineWidth = 3 + r * 0.33;
        const rad = 10 + r * 10.6;
        for (let s = 0; s < 5; s++) {
          const a0 = -Math.PI / 2 + s * 0.284;
          const a1 = a0 + 0.255;
          g.beginPath();
          for (let k = 0; k <= 6; k++) {
            const a = a0 + ((a1 - a0) * k) / 6;
            const x = ax + dir * Math.cos(a) * rad * 1.32;
            const y = ay + Math.sin(a) * rad;
            if (k) g.lineTo(x, y);
            else g.moveTo(x, y);
          }
          g.stroke();
        }
      }
    }

    function dialFace(g, cx, lit, level, peak, color, name) {
      const cy = 224;
      const rad = 194;
      const A0 = -Math.PI / 2 - 0.9;
      const A1 = -Math.PI / 2 + 0.9;
      const ticks = 41;
      for (let i = 0; i < ticks; i++) {
        const u = i / (ticks - 1);
        const a = A0 + (A1 - A0) * u;
        const hot = u > 0.78;
        const c = hot ? [255, 90, 60] : color;
        const on = lit && u <= level + 1e-3;
        g.strokeStyle = rgba(c, on ? 1 : lit ? 0.3 : 0.16);
        g.lineWidth = 5;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * (rad - (i % 5 === 0 ? 24 : 15)), cy + Math.sin(a) * (rad - (i % 5 === 0 ? 24 : 15)));
        g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
        g.stroke();
      }
      if (!lit) return;
      ['-20', '-10', '-5', '0', '+4'].forEach((t, i) => {
        const a = A0 + (A1 - A0) * [0, 0.24, 0.45, 0.75, 1][i];
        dotCenter(g, t, cx + Math.cos(a) * (rad - 39), cy + Math.sin(a) * (rad - 39) - 6, 1.9, rgba(color, 0.8));
      });
      dotCenter(g, name, cx, 138, 3.4, rgba(color, 0.95));
      const a = A0 + (A1 - A0) * clamp01(level);
      g.strokeStyle = '#fff4dc';
      g.lineWidth = 2.6;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * 62, cy + Math.sin(a) * 62);
      g.lineTo(cx + Math.cos(a) * (rad + 6), cy + Math.sin(a) * (rad + 6));
      g.stroke();
      if (state.peak && peak > 0.02) {
        const p = A0 + (A1 - A0) * clamp01(peak);
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.arc(cx + Math.cos(p) * (rad + 9), cy + Math.sin(p) * (rad + 9), 3.4, 0, Math.PI * 2);
        g.fill();
      }
    }

    // The fixed part of the glass: tinted background, unlit cells and frequency marks (rebuilt when it changes).
    function paintBase(lit) {
      const k = state.pattern + '|' + colorId() + '|' + lit + '|' + state.finish;
      if (k === baseKey && state.pattern !== 'DISC') return;
      baseKey = k;
      const g = main.bg;
      g.setTransform(main.s, 0, 0, main.s, 0, 0);
      g.fillStyle = vgrad(g, 0, G.h, [[0, '#07111a'], [0.75, '#050b12'], [1, '#080a10']]);
      g.fillRect(0, 0, G.w, G.h);
      const col = colorId();
      if (lit) {
        const tint = g.createLinearGradient(0, 0, G.w, 0);
        for (let i = 0; i <= 6; i++) tint.addColorStop(i / 6, rgba(colorAt(col === 'TRAFFIC' ? 'GREEN' : col, i / 6, 0), 0.11));
        g.fillStyle = tint;
        g.fillRect(0, 0, G.w, BASE + 6);
      }
      const L = LAYOUTS[state.pattern];
      if (L) {
        for (let c = 0; c < N; c++) {
          for (let r = 0; r < L.rows; r++) {
            const a = vintage() ? (lit ? 0.27 : 0.17) * worn(c, r) : lit ? 0.135 : 0.07;
            g.fillStyle = rgba(mix(colorAt(col, c / (N - 1), r / (L.rows - 1)), vintage() ? [196, 204, 188] : [150, 165, 160], vintage() ? 0.66 : 0.45), a);
            quad(g, L.cell(c, r));
          }
        }
      }
      if (state.pattern === 'DEPTH') {
        fan(g, false, 1, colorAt(col, 0, 0), true);
        fan(g, true, 1, colorAt(col, 1, 0), true);
      }
      // smoked-glass reflection
      g.fillStyle = vgrad(g, 0, 34, [[0, 'rgba(255,255,255,0.05)'], [1, 'rgba(255,255,255,0)']]);
      g.fillRect(0, 0, G.w, 34);
    }

    let gridKey = '';
    function paintGrids() {
      const k = state.pattern + '|' + N + '|' + main.view.width + '|' + main.view.height;
      if (k === gridKey) return;
      gridKey = k;
      const c2 = main.grids || (main.grids = canvas());
      c2.width = main.view.width;
      c2.height = main.view.height;
      const L = LAYOUTS[state.pattern];
      if (!L || !['BLUE', 'FALL', 'ECHO', 'DIGI', 'ICE', 'TRI'].includes(state.pattern)) return;
      const g = c2.getContext('2d');
      g.setTransform(main.s, 0, 0, main.s, 0, 0);
      const boxes = [];
      for (let c = 0; c < N; c++) {
        const xs = [];
        const ys = [];
        for (let r = 0; r < L.rows; r++) {
          const p = L.cell(c, r);
          for (let i = 0; i < p.length; i += 2) {
            xs.push(p[i]);
            ys.push(p[i + 1]);
          }
        }
        boxes.push([Math.min(...xs) - 5, Math.min(...ys) - 4, Math.max(...xs) + 5, Math.max(...ys) + 3]);
      }
      const R0 = 3.4;
      const hw = R0 * Math.sqrt(3);
      for (const [x0, y0, x1, y1] of boxes) {
        g.save();
        g.beginPath();
        g.rect(x0, y0, x1 - x0, y1 - y0);
        g.clip();
        g.strokeStyle = 'rgba(176,186,170,0.2)';
        g.lineWidth = 0.6;
        g.beginPath();
        for (let row = 0, y = y0; y < y1 + R0; row++, y += R0 * 1.5) {
          for (let x = x0 + (row % 2 ? hw / 2 : 0); x < x1 + hw; x += hw) {
            for (let j = 0; j < 4; j++) {
              const a = Math.PI / 6 + (j * Math.PI) / 3;
              if (j) g.lineTo(x + R0 * Math.cos(a), y + R0 * Math.sin(a));
              else g.moveTo(x + R0 * Math.cos(a), y + R0 * Math.sin(a));
            }
          }
        }
        g.stroke();
        g.restore();
        g.strokeStyle = 'rgba(170,176,160,0.42)';
        g.lineWidth = 0.9;
        g.strokeRect(x0, y0, x1 - x0, y1 - y0);
        // the tab that feeds the grid
        g.fillStyle = 'rgba(170,176,160,0.45)';
        g.fillRect((x0 + x1) / 2 - 2, y0 - 5, 4, 5);
      }
      // anode wiring on the substrate, between the grids
      g.strokeStyle = 'rgba(176,148,100,0.3)';
      g.lineWidth = 0.8;
      for (let c = 0; c + 1 < N; c++) {
        const x = (boxes[c][2] + boxes[c + 1][0]) / 2;
        for (const dx of [-1.6, 1.6]) {
          g.beginPath();
          g.moveTo(x + dx, boxes[c][1] + 8);
          g.lineTo(x + dx, boxes[c][3]);
          g.stroke();
        }
      }
    }

    function drawAnalyzer(f) {
      const lit = f.lit;
      if (state.pattern === 'DISC' && f.power) discAngle += f.dt * (0.35 + f.activity * 1.8);
      main.aged = vintage();
      if (main.aged) paintGrids();
      main.printLayer();
      paintBase(lit);
      const g = main.begin();
      if (!lit) {
        main.composite(1);
        return;
      }
      const col = colorId();
      if (f.now - held.at >= STEP_MS || f.opening) {
        held.at = f.now;
        held.bars.set(f.model.bars.subarray(0, N));
        held.peaks.set(f.model.peaks.subarray(0, N));
      }
      const model = held;
      const n = N;
      const L = LAYOUTS[state.pattern];
      const pattern = state.pattern;
      const logoPhase = f.opening && f.openT >= VFD.OPENING.lineStart && f.openT < VFD.OPENING.flashAt;
      const showPeak = state.peak && !f.opening;

      if (pattern === 'ECHO') {
        history.push(Float32Array.from(model.bars));
        if (history.length > 16) history.shift();
      } else history = [];

      if (logoPhase) {
        const t = f.openT;
        const u = clamp01((t - VFD.OPENING.lineStart) / 0.35);
        g.fillStyle = 'rgba(170,255,235,0.9)';
        g.fillRect(G.w / 2 - 500 * u, 128, 1000 * u, 2.5);
        const word = 'VFD-7000';
        const shown = word.slice(0, Math.max(0, Math.floor((t - VFD.OPENING.letterStart) / VFD.OPENING.letterGap) + 1));
        if (t >= VFD.OPENING.letterStart) dotText(g, shown, G.w / 2 - dotWidth(word, 9) / 2, 45, 9, '#c8fff0');
        if (t >= VFD.OPENING.subStart) dotCenter(g, 'DIGITAL SPECTRUM ANALYZER', G.w / 2, 141, 2.8, 'rgba(160,215,255,0.9)');
      } else if (pattern === 'DIAL') {
        for (let ch = 0; ch < 2; ch++) {
          const target = f.power ? clamp01(f.vu[ch] / 12) : 0;
          // a needle with a little inertia and overshoot
          needleV[ch] += (target - needle[ch]) * 190 * f.dt - needleV[ch] * Math.min(1, 16 * f.dt);
          needle[ch] = clamp01(needle[ch] + needleV[ch] * f.dt);
          dialFace(g, ch ? 803 : 303, true, needle[ch], clamp01(f.vuPeak[ch] / 12), colorAt(col, ch ? 0.82 : 0.25, 0), ch ? 'RIGHT' : 'LEFT');
        }
      } else if (L) {
        const rows = L.rows;
        for (let c = 0; c < n; c++) {
          const x = c / (n - 1);
          const level = clamp01(model.bars[c]);
          const lv = Math.round(level * rows);
          const pk = Math.min(rows - 1, Math.round(clamp01(model.peaks[c]) * rows) - 1);
          const color = (r) => colorAt(col, x, r / (rows - 1));
          // FALL hangs from the top, so its rows are counted downward
          const at = (r) => L.cell(c, pattern === 'FALL' ? rows - 1 - r : r);
          for (let r = 0; r < lv; r++) {
            const tip = r === lv - 1;
            g.fillStyle = rgba(tip && !vintage() ? mix(color(r), [255, 255, 255], 0.3) : color(r), (pattern === 'BLUE' && !tip ? 0.86 : 1) * worn(c, pattern === 'FALL' ? rows - 1 - r : r));
            quad(g, at(r));
          }
          if (showPeak && pk >= 0 && pk >= lv) {
            const drop = pattern === 'FALL' ? Math.min(rows - 1, pk + 2) : pk;
            g.fillStyle = rgba(vintage() ? color(drop) : mix(color(drop), [255, 255, 255], 0.38), 1);
            quad(g, at(drop));
          }
          if (pattern === 'ECHO') {
            [[history.length - 5, 0.6], [history.length - 9, 0.38], [history.length - 14, 0.22]].forEach((h) => {
              const frame = history[h[0]];
              if (!frame) return;
              const er = Math.round(clamp01(frame[c]) * rows) - 1;
              if (er >= lv) {
                g.fillStyle = rgba(color(er), h[1]);
                quad(g, L.cell(c, er));
              }
            });
          }
          if (pattern === 'ICE') {
            const mirror = Math.round(level * 8);
            for (let r = 0; r < mirror; r++) {
              g.fillStyle = rgba(color(0), 0.3 * (1 - r / 9));
              g.fillRect(62 + c * 30.8 * spread(), 138 + r * 4.2, 21 * spread(), 2.6);
            }
          }
        }
        if (pattern === 'DISC') {
          // side wings: bass next to the disc, treble toward the edges
          for (let c = 0; c < n; c++) {
            const h = 3 + clamp01(model.bars[c]) * 120;
            g.fillStyle = rgba(colorAt(col, c / (n - 1), 0), 0.95);
            for (const dir of [-1, 1]) {
              const x = G.w / 2 + dir * (102 + c * 14 * spread()) - 4;
              for (let y = 0; y < h; y += 7) g.fillRect(x, 90 - y / 2 - 2.5, 8, 4.5);
              for (let y = 7; y < h; y += 7) g.fillRect(x, 90 + y / 2 - 2.5, 8, 4.5);
            }
          }
          g.fillStyle = 'rgba(200,255,240,0.95)';
          g.beginPath();
          g.arc(G.w / 2, 90, 6 + f.activity * 12, 0, Math.PI * 2);
          g.fill();
        }
        if (pattern === 'DEPTH') {
          let lo = 0;
          let hi = 0;
          const third = Math.max(3, Math.round(n * 0.28));
          for (let i = 0; i < third; i++) {
            lo += model.bars[i];
            hi += model.bars[n - 1 - i];
          }
          fan(g, false, (lo / third) * 1.25, colorAt(col, 0, 0), false);
          fan(g, true, (hi / third) * 1.35, colorAt(col, 1, 0), false);
          dotText(g, 'LOW', 30, 137, 2.6, rgba(colorAt(col, 0, 0), 0.95));
          dotText(g, 'HIGH', G.w - 30 - dotWidth('HIGH', 2.6), 137, 2.6, rgba(colorAt(col, 1, 0), 0.95));
        }
      }

      // frequency marks and the centre read-out
      if (vintage() && L && ['BLUE', 'FALL', 'ECHO', 'DIGI', 'ICE'].includes(pattern)) {
        g.globalCompositeOperation = 'destination-out';
        g.fillStyle = 'rgba(0,0,0,0.92)';
        for (let c = 0; c < N; c++) {
          const p = L.cell(c, 0);
          g.fillRect((p[0] + p[2]) / 2 - 0.9, 0, 1.8, BASE + 6);
        }
        g.globalCompositeOperation = 'source-over';
      }
      if (vintage()) {
        const barred = pattern === 'BLUE' || pattern === 'FALL' || pattern === 'ECHO' || pattern === 'DIGI' || pattern === 'ICE' || pattern === 'TRI';
        if (barred) {
          // silk-screened on the window: a figure under every bar and a level scale at both ends
          const rub = noise(555);
          const ink = (str, x, y) => {
            const a = 0.55 + rub() * 0.25;
            text(main.print, str, x + 0.7, y + 0.4, 9.5, 'rgba(190,200,180,' + a * 0.45 + ')', { weight: 700 });
            text(main.print, str, x, y, 9.5, 'rgba(196,200,178,' + a + ')', { weight: 700 });
          };
          main.print.setTransform(main.s, 0, 0, main.s, 0, 0);
          (f.labels || []).forEach((l, c) => {
            const p = L.cell(c, 0);
            ink(l, pattern === 'TRI' ? 58 + (c + 0.5) * 31 * spread() : (p[0] + p[2]) / 2, pattern === 'ICE' ? 177 : 175);
          });
          ink('Hz', 46, 175);
          ['+6', '0', '-6', '-12', '-20', 'dB'].forEach((t, i) => {
            const y = i < 5 ? [18, 42, 74, 110, 150][i] : 175;
            if (i < 5) {
              ink(t, 40, y);
              ink(t, G.w - 40, y);
            }
          });
        }
        dotCenter(g, f.center.slice(0, 20), G.w / 2, 190, 3.3, rgba(colorAt(col === 'MULTI' ? 'BLUE' : col, 0.5, 0), 1), { ghost: 'rgba(150,200,185,0.09)' });
      } else for (const m of FREQ_MARKS) dotCenter(g, m[0], m[1] - G.x, 190, 2.9, 'rgba(150,196,255,0.82)', { ghost: 'rgba(150,196,255,0.06)' });
      if (!vintage()) dotCenter(g, f.center.slice(0, 12), 696 - G.x, 187, 3.8, '#d4fff4', { ghost: 'rgba(160,255,230,0.06)' });
      main.composite(f.gain * (vintage() ? 0.95 + Math.random() * 0.05 : 1));
    }

    // ---- receiver ----
    let subKey = '';
    let scroll = { text: '', start: 0 };
    // segment positions of the two level bars (design units); the left one runs right to left
    const segX = (ch, i) => (ch ? 723 + i * 25.1 : 617.5 - 25.1 - i * 25.1);
    const SEG = (i) => (i < 7 ? [105, 255, 135] : i < 10 ? [255, 190, 60] : [255, 80, 70]);

    function paintSubBase(lit, source) {
      const k = lit + '|' + source;
      if (k === subKey) return;
      subKey = k;
      const g = sub.bg;
      g.setTransform(sub.s, 0, 0, sub.s, 0, 0);
      g.clearRect(0, 0, R.w, R.h);
      g.translate(-R.x, -R.y);
      for (let ch = 0; ch < 2; ch++) {
        for (let i = 0; i < 12; i++) {
          g.fillStyle = rgba(SEG(i), i < 7 ? 0.17 : 0.2);
          g.fillRect(segX(ch, i), 441, 23, 13);
          text(g, (VU[i] > 0 ? '+' : '') + VU[i], segX(ch, i) + 11.5, 466, 10.5, lit ? '#e2d6b4' : '#8d8570');
        }
      }
      const source2 = source || 'OFF';
      text(g, source2, 339, 431, 11.5, '#e8dcb6');
      text(g, source2, 1000, 431, 11.5, '#e8dcb6');
      text(g, 'dB', 670, 448, 16, '#e8dcb6');
      text(g, 'LEVEL INDICATOR', 670, 486, 15.5, '#e8dcb6');
      text(g, 'TYPE-I   /   PEAK', 670, 500, 9.5, '#c9bf9f');
      g.fillStyle = 'rgba(190,175,135,0.4)';
      g.fillRect(316, 487, 236, 1.2);
      g.fillRect(786, 487, 238, 1.2);
      g.fillStyle = '#b9ad8a';
      for (let i = 0; i < 3; i++) {
        g.fillRect(559 + i * 4.5, 484, 2, 7);
        g.fillRect(771 + i * 4.5, 484, 2, 7);
      }
    }

    function drawReceiver(f) {
      paintSubBase(f.lit, f.source);
      sub.aged = vintage();
      const g = sub.begin();
      g.translate(-R.x, -R.y);
      for (let ch = 0; ch < 2; ch++) {
        const n = f.power ? Math.floor(f.vu[ch] + 0.001) : 0;
        const pk = state.peak && f.power ? Math.ceil(f.vuPeak[ch] - 0.001) - 1 : -1;
        for (let i = 0; i < 12; i++) {
          if (!(f.allOn || i < n || i === pk)) continue;
          g.fillStyle = rgba(SEG(i), 1);
          g.fillRect(segX(ch, i), 441, 23, 13);
          g.fillStyle = 'rgba(255,255,255,0.42)';
          g.fillRect(segX(ch, i) + 2, 443, 19, 7);
        }
      }
      // fixed indicators: always there on the glass, lit when they mean something
      const ICE = f.lit ? '#bff7ee' : 'rgba(160,215,210,0.55)';
      const AMBER = f.lit ? '#ffbe6e' : 'rgba(225,170,110,0.55)';
      const marks = [
        ['PLAY', f.playing, ICE], ['STEREO', f.source === 'DEMO' || f.source === 'FILE' || f.source === 'SYS' || f.source === 'TAB', ICE],
        ['REPEAT', f.source === 'FILE', ICE], ['A.G.C', f.power && f.agc, ICE], ['SURROUND', f.power && f.dsp, AMBER],
        ['PEAK HOLD', f.power && state.peak, ICE], ['SLEEP', f.power && f.sleep, AMBER], ['NIGHT', f.power && f.dim, AMBER],
      ];
      let mx = 358;
      g.font = '800 10px ' + FONT_UI;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      for (const m of marks) {
        g.fillStyle = f.allOn || m[1] ? m[2] : 'rgba(130,165,165,0.17)';
        g.fillText(m[0], mx, 556);
        mx += g.measureText(m[0]).width + 27;
      }
      // the disc icon turns while something is playing
      const turn = f.playing ? f.now / 260 : 0;
      for (let k = 0; k < 8; k++) {
        const a0 = turn + (k * Math.PI) / 4;
        g.strokeStyle = f.playing && k % 4 < 2 ? ICE : f.playing ? 'rgba(130,215,210,0.45)' : 'rgba(130,165,165,0.17)';
        g.lineWidth = 4.5;
        g.beginPath();
        g.arc(322, 556, 7.5, a0, a0 + 0.6);
        g.stroke();
      }
      // date: month/day, then the seven weekdays with today lit - shown even in standby, like a clock
      const d = f.date;
      const ghost = 'rgba(130,200,195,0.085)';
      segText(g, String(d.getMonth() + 1).padStart(2, ' ') + '/' + pad2(d.getDate()), 300, 569, 17, 29, ICE, ghost);
      g.font = '800 11px ' + FONT_UI;
      ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].forEach((w, k) => {
        const on = f.allOn || d.getDay() === k;
        g.fillStyle = on ? (k === 0 ? '#ff7a66' : AMBER) : 'rgba(130,165,165,0.17)';
        g.fillText(w, 458 + k * 37, 584);
        if (on) g.fillRect(458 + k * 37, 593, g.measureText(w).width, 2);
      });
      // clock (AM / PM), or the elapsed time of the timer / track
      g.font = '800 10px ' + FONT_UI;
      const tags = [['CLOCK', f.timeKind === 'clock'], ['TIMER', f.timeKind === 'timer'], ['TRACK', f.timeKind === 'track']];
      tags.forEach((t, k) => {
        g.fillStyle = f.allOn || t[1] ? ICE : 'rgba(130,165,165,0.17)';
        g.fillText(t[0], 746, 570 + k * 12);
      });
      [['AM', f.ampm === 'AM'], ['PM', f.ampm === 'PM']].forEach((t, k) => {
        g.fillStyle = f.allOn || t[1] ? AMBER : 'rgba(225,170,110,0.15)';
        g.fillText(t[0], 798, 576 + k * 15);
      });
      const clock = f.allOn ? '88:88:88' : f.time;
      segText(g, clock, clock.length > 5 ? 826 : 856, 569, clock.length > 5 ? 17 : 22, clock.length > 5 ? 29 : 31, ICE, ghost);
      // master level ruler
      const ruler = f.power ? clamp01((f.vu[0] + f.vu[1]) / 24) : 0;
      const head = Math.round(ruler * 110);
      for (let i = 0; i < 111; i++) {
        const near = head - i;
        g.fillStyle = f.lit && i <= head ? 'rgba(110,215,205,' + (near < 8 ? 1 - near * 0.08 : 0.42) + ')' : 'rgba(80,150,160,0.2)';
        g.fillRect(282 + i * 7, 607, 4, near === 0 && f.power ? 9 : 3);
      }
      sub.composite(Math.max(0.55, f.gain));
    }

    // ---- title display (now playing): the window in the header, sixteen rows of dots ----
    const title = canvas('dk-title', unit);
    Object.assign(title.style, { left: TITLE.x + 'px', top: TITLE.y + 'px', width: TITLE.w + 'px', height: TITLE.h + 'px' });
    const DOT = 2.5; // pitch of the dot grid
    const COLS = Math.floor((TITLE.w - 8) / DOT);
    const ghostDots = canvas();
    let titleKey = '';
    function drawTitle(f) {
      const t = f.title || (f.power ? (f.opening ? '** WELCOME TO DIGITAL SOUND **' : 'HI-FI STEREO SYSTEM') : '');
      if (t !== scroll.text) scroll = { text: t, start: f.now };
      // plain English is set in the 5x7 face at double size; anything else (Japanese) uses the 16-row bitmaps
      const upper = t.toUpperCase().slice(0, 100);
      const plain = Array.from(upper).every((ch) => VFD.FONT[ch]);
      const glyphs = plain ? [] : Array.from(t).slice(0, 100).map(VFD.glyphBitmap);
      const cols = plain ? upper.length * 12 - 2 : glyphs.reduce((a, gl) => a + gl.w + 1, 0);
      const off = cols > COLS ? Math.floor(Math.max(0, f.now - scroll.start - 1800) / 45) % (cols + 40) : 0;
      const w = Math.round(TITLE.w * px);
      const h = Math.round(TITLE.h * px);
      const k = t + '|' + off + '|' + f.lit + '|' + w + '|' + f.dim + '|' + state.finish;
      if (k === titleKey) return;
      titleKey = k;
      if (title.width !== w || title.height !== h) {
        title.width = ghostDots.width = w;
        title.height = ghostDots.height = h;
        const gg = ghostDots.getContext('2d');
        gg.setTransform(px, 0, 0, px, 0, 0);
        gg.fillStyle = 'rgba(170,196,176,0.13)';
        for (let c = 0; c < COLS; c++) for (let r = 0; r < 16; r++) gg.fillRect(4 + c * DOT, 0.8 + r * DOT, DOT * 0.74, DOT * 0.74);
      }
      const g = title.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, w, h);
      g.drawImage(ghostDots, 0, 0);
      const wires = () => {
        if (!vintage()) return;
        g.setTransform(px, 0, 0, px, 0, 0);
        for (const y of [11, 22, 33]) {
          g.fillStyle = 'rgba(0,0,0,0.35)';
          g.fillRect(0, y + 1, TITLE.w, 0.9);
          g.fillStyle = 'rgba(255,165,120,0.34)';
          g.fillRect(0, y, TITLE.w, 0.8);
        }
        g.strokeStyle = 'rgba(188,214,220,0.34)';
        g.lineWidth = 1.6;
        g.beginPath();
        g.roundRect(0.8, 0.8, TITLE.w - 1.6, TITLE.h - 1.6, 7);
        g.stroke();
      };
      if (!f.lit || !t) return wires();
      g.setTransform(px, 0, 0, px, 0, 0);
      // every lit dot twice: a soft halo, then the dot itself
      const lamp = (col, row, size) => {
        if (col + size <= 0 || col >= COLS) return;
        for (let dx = 0; dx < size; dx++) {
          for (let dy = 0; dy < size; dy++) {
            if (col + dx < 0 || col + dx >= COLS) continue;
            const x = 4 + (col + dx) * DOT;
            const y = 0.8 + (row + dy) * DOT;
            g.fillStyle = 'rgba(80,255,215,0.17)';
            g.fillRect(x - 0.9, y - 0.9, DOT * 0.74 + 1.8, DOT * 0.74 + 1.8);
            g.fillStyle = f.dim ? 'rgba(130,220,200,0.85)' : '#b8ffee';
            g.fillRect(x, y, DOT * 0.82, DOT * 0.82);
          }
        }
      };
      const draw = (x0) => {
        if (plain) {
          for (let i = 0; i < upper.length; i++) {
            const gl = VFD.FONT[upper[i]];
            for (let c = 0; c < 5; c++) for (let r = 0; r < 7; r++) if (gl[c] & (1 << r)) lamp(x0 + i * 12 + c * 2, 1 + r * 2, 2);
          }
          return;
        }
        let col = x0;
        for (const gl of glyphs) {
          for (let y = 0; y < 16; y++) for (let x = 0; x < gl.w; x++) if (gl.rows[y] & (1 << x)) lamp(col + x, y, 1);
          col += gl.w + 1;
        }
      };
      if (cols <= COLS) draw(Math.floor((COLS - cols) / 2));
      else {
        draw(-off);
        draw(cols + 40 - off);
      }
      wires();
    }

    // ---- per frame ----
    let lastKeys = '';
    function syncKeys(f) {
      const k = [f.power, f.source, f.playing, f.dim, state.pattern, state.color, state.peak, state.level, state.illum, state.knob, Math.round(api.knob(state.knob) * 100), f.disc].join('|');
      if (k === lastKeys) return;
      lastKeys = k;
      unit.classList.toggle('off', !f.power);
      unit.classList.toggle('night', f.dim);
      micKey.classList.toggle('on', f.source === 'MIC');
      sysKey.classList.toggle('on', f.source === 'SYS' || f.source === 'TAB');
      demo.classList.toggle('on', f.source === 'DEMO');
      playKey.classList.toggle('on', f.playing);
      nightKey.classList.toggle('on', f.dim);
      colorKeys.forEach((c) => c.b.classList.toggle('on', f.power && colorId() === c.id));
      colorKey.classList.toggle('on', f.power);
      memoryKeys.forEach((b, i) => b.classList.toggle('on', f.power && state.memory[i][0] === state.pattern && state.memory[i][1] === state.color));
      slotLamp.classList.toggle('on', f.disc);
      peakVal.textContent = state.peak ? 'ON' : 'OFF';
      levelVal.textContent = LEVELS[state.level].id;
      illumVal.textContent = ILLUMS[state.illum].id;
      const v = Math.round(api.knob(state.knob) * 100);
      knob.style.setProperty('--a', -135 + 270 * api.knob(state.knob) + 'deg');
      knob.setAttribute('aria-valuenow', String(v));
      knobLabel.textContent = (state.knob === 'gain' ? 'GAIN ' : 'VOL ') + v;
    }

    function render(frame) {
      const theaterNow = document.body.classList.contains('theater');
      if (theaterNow !== theater) {
        theater = theaterNow;
        resize();
      }
      if (!chromeKey) resize();
      if (!chrome.width) return;
      if (N !== bandCount()) {
        LAYOUTS = buildLayouts(bandCount());
        baseKey = '';
        history = [];
      }
      const ck = px.toFixed(3) + '|' + frame.power + '|' + state.finish;
      if (ck !== chromeKey) {
        chromeKey = ck;
        const g = chrome.getContext('2d');
        g.setTransform(px, 0, 0, px, 0, 0);
        silver = vintage();
        paintChrome(g, Object.assign({ bands: bandCount() }, frame));
        if (vintage()) paintWear(g);
        unit.classList.toggle('vintage', vintage());
        host.classList.toggle('vintage', vintage());
      }
      const vu = [0, 0];
      const vuPeak = [0, 0];
      for (let ch = 0; ch < 2; ch++) {
        vu[ch] = toSegments(frame.meter.bars[ch]);
        vuPeak[ch] = toSegments(frame.meter.peaks[ch]);
      }
      const f = Object.assign({ vu, vuPeak }, frame);
      paintList(f.lit);
      drawAnalyzer(f);
      drawReceiver(f);
      drawTitle(f);
      syncKeys(f);
    }
    // meter value (0..1 over -60..0 dBFS) -> number of lit VU segments (0..12, fractional)
    function toSegments(v) {
      const vuDb = v * 60 - 60 - VU_ZERO_DBFS;
      if (vuDb < -26) return 0;
      if (vuDb < VU[0]) return (vuDb + 26) / 6;
      for (let i = 1; i < VU.length; i++) if (vuDb < VU[i]) return i + (vuDb - VU[i - 1]) / (VU[i] - VU[i - 1]);
      return 12;
    }

    applyIllum();

    return {
      render,
      resize,
      cyclePattern,
      cycleColor,
      cycleIllum,
      setPattern,
      patterns: PATTERNS,
      pattern: () => state.pattern,
      bandCount,
      finish: () => state.finish,
      setFinish(v) {
        state.finish = v === 'new' ? 'new' : 'vintage';
        chromeKey = '';
        baseKey = '';
        save();
      },
      prefs: () => JSON.parse(JSON.stringify(state)),
      load(p) {
        if (!p || typeof p !== 'object') return;
        if (p.finish === 'new' || p.finish === 'vintage') state.finish = p.finish;
        if (PATTERNS.includes(p.pattern)) state.pattern = p.pattern;
        if (p.color === '' || COLORS.includes(p.color)) state.color = p.color;
        if (Number.isInteger(p.illum) && ILLUMS[p.illum]) state.illum = p.illum;
        if (typeof p.peak === 'boolean') state.peak = p.peak;
        if (Number.isInteger(p.level) && LEVELS[p.level]) state.level = p.level;
        if (p.knob === 'gain' || p.knob === 'vol') state.knob = p.knob;
        if (Array.isArray(p.memory)) {
          p.memory.slice(0, 6).forEach((m, i) => {
            if (Array.isArray(m) && PATTERNS.includes(m[0]) && (m[1] === '' || COLORS.includes(m[1]))) state.memory[i] = [m[0], m[1]];
          });
        }
        applyIllum();
      },
      reset() {
        Object.assign(state, { finish: 'vintage', pattern: 'BLUE', color: '', illum: 0, peak: true, level: 1, knob: 'gain', memory: DEFAULT_MEMORY.map((m) => m.slice()) });
        applyIllum();
      },
    };
  };
})(window);
