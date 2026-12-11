// Petits graphiques SVG, sans dépendance.
(function (root) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const fmt = (v, d = 0) => (v || 0).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
  function el(tag, attrs = {}, parent, text) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function h(tag, cls, text, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  // ----- infobulle -----
  let tipEl;
  function showTip(x, y, title, rows) {
    if (!tipEl) tipEl = h('div', 'tip', undefined, document.body);
    tipEl.replaceChildren();
    h('div', 'tip-title', title, tipEl);
    for (const [label, value, key] of rows) {
      const r = h('div', 'tip-row', undefined, tipEl);
      if (key) h('i', 'key ' + key, undefined, r);
      h('b', '', value, r); h('span', '', label, r);
    }
    tipEl.style.display = 'block';
    const w = tipEl.offsetWidth, ht = tipEl.offsetHeight;
    tipEl.style.left = Math.max(6, Math.min(innerWidth - w - 6, x + 14 + w > innerWidth ? x - w - 14 : x + 14)) + 'px';
    tipEl.style.top = Math.max(6, y - ht - 12) + 'px';
  }
  const hideTip = () => { if (tipEl) tipEl.style.display = 'none'; };
  function hover(target, title, rows, focusable, lift = target) {
    target.addEventListener('pointermove', e => { lift.classList.add('lift'); showTip(e.clientX, e.clientY, title, rows); });
    target.addEventListener('pointerleave', () => { lift.classList.remove('lift'); hideTip(); });
    if (focusable) {
      target.setAttribute('tabindex', '0'); target.setAttribute('role', 'img');
      target.setAttribute('aria-label', title + ' : ' + rows.map(r => `${r[0]} ${r[1]}`).join(', '));
      target.addEventListener('focus', () => { const b = target.getBoundingClientRect(); showTip(b.left + b.width / 2, b.top, title, rows); });
      target.addEventListener('blur', hideTip);
    }
  }
  addEventListener('scroll', hideTip, { passive: true });

  function svg(box, height, label) {
    const w = Math.max(280, box.clientWidth);
    const s = el('svg', { width: w, height, viewBox: `0 0 ${w} ${height}`, role: 'group', 'aria-label': label }, box);
    return { s, w };
  }
  function ticks(min, max, n = 5) {
    const raw = (max - min) / n || 1, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find(m => m * p >= raw) * p;
    const out = []; for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(v || 0);
    return out;
  }
  const colPath = (x, y, w, ht, round = true) => {
    const r = round ? Math.min(4, w / 2, ht) : 0;
    return `M${x},${y + ht}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + ht}Z`;
  };
  function yAxis(s, tks, y, x0, x1) {
    for (const t of tks) {
      el('line', { x1: x0, x2: x1, y1: y(t), y2: y(t), class: t === 0 ? 'base' : 'grid' }, s);
      el('text', { x: x0 - 6, y: y(t) + 4, class: 'ax', 'text-anchor': 'end' }, s, fmt(t, t % 1 ? (Math.round(t * 100) % 10 ? 2 : 1) : 0));
    }
  }

  // Colonnes groupées ou empilées. groups: [{label, full, bars:[{v, cls, name, est}]}]
  function columns(box, { groups, stacked, height = 280, unit = 'kWh', label, labels, digits = 0, cap = 24 }) {
    const { s, w } = svg(box, height, label), L = 48, B = 26, T = 22;
    const top = Math.max(0.1, ...groups.map(g => stacked ? g.bars.reduce((a, b) => a + (b.v || 0), 0) : Math.max(0, ...g.bars.map(b => b.v || 0))));
    const tk = ticks(0, top * 1.02), max = Math.max(top, tk[tk.length - 1]);
    const y = v => T + (height - T - B) * (1 - v / max), band = (w - L - 4) / groups.length;
    yAxis(s, tk, y, L, w);
    groups.forEach((g, gi) => {
      const x0 = L + band * gi, n = stacked ? 1 : g.bars.length;
      const bw = Math.max(2, Math.min(cap, (band * 0.82 - 2 * (n - 1)) / n)), gx = x0 + (band - (bw * n + 2 * (n - 1))) / 2;
      const short = band < 34 && g.label.length > 3;
      if (band > 17 || gi % Math.ceil(17 / band) === 0) el('text', { x: x0 + band / 2, y: height - 8, class: 'ax', 'text-anchor': 'middle' }, s, short ? g.label.slice(0, 1) : g.label);
      const rows = g.bars.filter(b => b.v != null).map(b => [b.name + (b.est ? ' (estimé)' : ''), fmt(b.v, digits) + ' ' + unit, b.cls]);
      if (stacked && rows.length > 1) rows.push(['total', fmt(g.bars.reduce((a, b) => a + (b.v || 0), 0), digits) + ' ' + unit]);
      if (!rows.length) return;
      const G = el('g', {}, s);
      let acc = 0;
      g.bars.forEach((b, i) => {
        if (b.v == null) return;
        const x = stacked ? gx : gx + i * (bw + 2);
        const y1 = y(acc + b.v), y0 = y(acc), gap = stacked && acc > 0 ? 2 : 0;
        el('path', { d: colPath(x, y1, bw, Math.max(0, y0 - y1 - gap), !stacked || i === g.bars.length - 1), class: 'mark ' + b.cls + (b.est ? ' est' : '') }, G);
        if (stacked) acc += b.v;
        if (labels && bw >= fmt(b.v, digits).length * 5.6) el('text', { x: x + bw / 2, y: y1 - 5, class: 'val', 'text-anchor': 'middle' }, G, fmt(b.v, digits));
      });
      const hit = el('rect', { x: x0, y: T, width: band, height: height - T - B, class: 'hit' }, s);
      hover(hit, g.full || g.label, rows, true, G);
    });
  }

  function hbars(box, { items, label, unit = 'kWh' }) {
    const row = 40, { s, w } = svg(box, items.length * row + 6, label), L = 158, R = 78;
    const max = Math.max(...items.map(i => i.v));
    el('line', { x1: L, x2: L, y1: 0, y2: items.length * row, class: 'base' }, s);
    items.forEach((it, i) => {
      const bw = (w - L - R) * it.v / max, y = i * row + 8, G = el('g', {}, s);
      el('text', { x: L - 8, y: y + 16, class: 'lbl', 'text-anchor': 'end' }, G, it.label);
      el('path', { d: `M${L},${y}H${L + bw - 4}q4,0 4,4v16q0,4 -4,4H${L}Z`, class: 'mark s1' + (it.est ? ' est' : '') }, G);
      el('text', { x: L + bw + 8, y: y + 17, class: 'val strong' }, G, fmt(it.v));
      hover(el('rect', { x: 0, y: i * row, width: w, height: row, class: 'hit' }, s), it.label, [[it.est ? 'bornes estimées' : 'sur 12 mois', fmt(it.v) + ' ' + unit]], true, G);
    });
  }

  // Courbe temporelle ; coupe la ligne quand des jours manquent.
  function line(box, { pts, label, height = 270, fmtX, tickX }) {
    const { s, w } = svg(box, height, label), L = 54, R = 64, T = 24, B = 30;
    const xs = pts.map(p => p.d), x0 = Math.min(...xs), x1 = Math.max(...xs), vs = pts.map(p => p.kwh);
    const lo = Math.min(...vs), hi = Math.max(...vs), m = Math.max(50, (hi - lo) * 0.1), tk = ticks(Math.max(0, lo - m), hi + m);
    const min = Math.min(lo - m, tk[0]), max = Math.max(hi + m, tk[tk.length - 1]);
    const x = d => L + (w - L - R) * (d - x0) / Math.max(1, x1 - x0), y = v => T + (height - T - B) * (1 - (v - min) / (max - min));
    yAxis(s, tk, y, L, w - R);
    let last = -99;
    for (const [d, t] of tickX(x0, x1)) if (x(d) - last > 62) { last = x(d); el('text', { x: x(d), y: height - 8, class: 'ax', 'text-anchor': 'middle' }, s, t); }
    let path = ''; pts.forEach((p, i) => { path += (i && p.d - pts[i - 1].d === 1 ? 'L' : 'M') + x(p.d).toFixed(1) + ',' + y(p.kwh).toFixed(1); });
    el('path', { d: path, class: 'ln s1l' }, s);
    const pm = pts.reduce((a, b) => b.kwh > a.kwh ? b : a), pl = pts[pts.length - 1];
    const dot = (p, dx, dy, anchor) => { el('circle', { cx: x(p.d), cy: y(p.kwh), r: 5, class: 's1 ring' }, s); el('text', { x: x(p.d) + dx, y: y(p.kwh) + dy, class: 'val strong', 'text-anchor': anchor }, s, fmt(p.kwh)); };
    dot(pl, 10, 5, 'start'); if (pl.d - pm.d > (x1 - x0) * 0.08) dot(pm, 0, -10, pm.d - x0 < (x1 - x0) * 0.05 ? 'start' : 'middle');
    const ch = el('line', { y1: T, y2: height - B, class: 'cross' }, s), cd = el('circle', { r: 5, class: 's1 ring' }, s);
    ch.style.display = cd.style.display = 'none';
    const hit = el('rect', { x: L, y: 0, width: w - L, height, class: 'hit' }, s);
    hit.addEventListener('pointermove', e => {
      const d = x0 + (e.clientX - s.getBoundingClientRect().left - L) / (w - L - R) * (x1 - x0);
      const p = pts.reduce((a, b) => Math.abs(b.d - d) < Math.abs(a.d - d) ? b : a);
      ch.style.display = cd.style.display = '';
      ch.setAttribute('x1', x(p.d)); ch.setAttribute('x2', x(p.d)); cd.setAttribute('cx', x(p.d)); cd.setAttribute('cy', y(p.kwh));
      showTip(e.clientX, e.clientY, fmtX(p.d), [['sur 365 jours' + (p.estimated ? ' (estimé)' : ''), fmt(p.kwh) + ' kWh', 's1']]);
    });
    hit.addEventListener('pointerleave', () => { ch.style.display = cd.style.display = 'none'; hideTip(); });
  }

  function scatter(box, { sets, lines, label, height = 360 }) {
    const { s, w } = svg(box, height, label), L = 44, T = 12, B = 42, R = 8;
    const all = sets.flatMap(g => g.pts), xs = all.map(p => p.t), x0 = Math.floor(Math.min(...xs)) - 1, x1 = Math.ceil(Math.max(...xs)) + 1;
    const top = Math.max(...all.map(p => p.kwh)) * 1.05, tk = ticks(0, top), max = Math.max(top, tk[tk.length - 1]);
    const x = t => L + (w - L - R) * (t - x0) / (x1 - x0), y = v => T + (height - T - B) * (1 - v / max);
    yAxis(s, tk, y, L, w - R);
    for (const t of ticks(x0, x1, 7)) el('text', { x: x(t), y: height - 24, class: 'ax', 'text-anchor': 'middle' }, s, fmt(t));
    el('text', { x: (L + w) / 2, y: height - 5, class: 'ax', 'text-anchor': 'middle' }, s, 'Température moyenne du jour (°C)');
    for (const g of sets) for (const p of g.pts) el('circle', { cx: x(p.t).toFixed(1), cy: y(p.kwh).toFixed(1), r: 4, class: 'pt ' + g.cls }, s);
    for (const l of lines) {
      const d = l.fit.predict ? [x0, Math.min(x1, l.fit.t0), x1].map((t, i) => (i ? 'L' : 'M') + x(t) + ',' + y(Math.max(0, l.fit.predict(t)))).join('') : '';
      el('path', { d, class: 'ln halo' }, s); el('path', { d, class: 'ln ' + l.cls }, s);
    }
    const ring = el('circle', { r: 6, class: 'ringsel' }, s); ring.style.display = 'none';
    const hit = el('rect', { x: L, y: 0, width: w - L, height: height - B, class: 'hit' }, s);
    hit.addEventListener('pointermove', e => {
      const b = s.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top;
      let best = null, bd = 400;
      for (const g of sets) for (const p of g.pts) { const q = (x(p.t) - mx) ** 2 + (y(p.kwh) - my) ** 2; if (q < bd) { bd = q; best = p; } }
      ring.style.display = best ? '' : 'none';
      if (!best) return hideTip();
      ring.setAttribute('cx', x(best.t)); ring.setAttribute('cy', y(best.kwh));
      showTip(e.clientX, e.clientY, best.label, [['consommés', fmt(best.kwh, best.kwh % 1 ? 1 : 0) + ' kWh'], ['en moyenne', fmt(best.t, 1) + ' °C']]);
    });
    hit.addEventListener('pointerleave', () => { ring.style.display = 'none'; hideTip(); });
  }

  // Heatmap horaire sur canvas (jusqu'à 366 x 24 cases). cols: [{tick, title, v: [24 valeurs]}]
  function hourMap(box, { cols, max, gap, label }) {
    const LFT = 40, TOP = 20, rowH = 14, sc = h('div', 'scroll', undefined, box), wrap = h('div', 'hmap', undefined, sc);
    const cw = Math.max(gap ? 22 : 2, Math.floor((box.clientWidth - LFT) / cols.length * (gap ? 1 : 100)) / (gap ? 1 : 100)), W = Math.ceil(LFT + cw * cols.length), H = TOP + 24 * rowH;
    const cv = h('canvas', '', undefined, wrap), dpr = devicePixelRatio || 1, g = cv.getContext('2d');
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', label);
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const draw = () => {
      const css = getComputedStyle(document.documentElement), col = n => css.getPropertyValue(n).trim();
      const ramp = [0, 1, 2, 3, 4, 5, 6].map(i => col('--q' + i)), none = col('--grid');
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      cols.forEach((c, i) => {
        // bords arrondis au pixel pour éviter les liserés entre colonnes fines
        const x0 = Math.round((LFT + i * cw) * dpr) / dpr, x1 = Math.round((LFT + (i + 1) * cw) * dpr) / dpr;
        for (let r = 0; r < 24; r++) { const v = c.v[r]; g.fillStyle = v === undefined ? none : ramp[Math.max(0, Math.min(6, Math.floor(v / max * 7)))]; g.fillRect(x0, TOP + r * rowH, x1 - x0 - gap, rowH - (gap || 1)); }
      });
      g.fillStyle = col('--ink2'); g.font = '12px system-ui, sans-serif'; g.textAlign = 'right';
      for (let r = 0; r < 24; r += 3) g.fillText(r + ' h', LFT - 6, TOP + r * rowH + 11);
      g.textAlign = gap ? 'center' : 'left'; let end = -99;
      cols.forEach((c, i) => { if (!c.tick) return; const tw = g.measureText(c.tick).width, x = LFT + i * cw + (gap ? (cw - gap) / 2 : 0), l = gap ? x - tw / 2 : x; if (l > end + 8 && l + tw <= W) { g.fillText(c.tick, x, 13); end = l + tw; } });
    };
    draw();
    const onTheme = () => { if (cv.isConnected) draw(); else mq.removeEventListener('change', onTheme); };
    mq.addEventListener('change', onTheme);
    const sel = h('div', 'hsel', undefined, wrap); sel.hidden = true;
    cv.addEventListener('pointermove', e => {
      const b = cv.getBoundingClientRect(), i = Math.floor((e.clientX - b.left - LFT) / cw), r = Math.floor((e.clientY - b.top - TOP) / rowH), v = cols[i] && cols[i].v[r];
      if (v === undefined) { sel.hidden = true; return hideTip(); }
      sel.hidden = false; Object.assign(sel.style, { left: LFT + i * cw + 'px', top: TOP + r * rowH + 'px', width: Math.max(3, cw - gap) + 'px', height: rowH - 1 + 'px' });
      showTip(e.clientX, e.clientY, cols[i].title, [[`de ${r} h à ${r + 1} h`, fmt(v, 2) + ' kWh']]);
    });
    cv.addEventListener('pointerleave', () => { sel.hidden = true; hideTip(); });
  }

  // Barre segmentée. parts: [{name, v, cls}]
  function segmented(box, parts, unit) {
    const tot = parts.reduce((a, p) => a + p.v, 0), bar = h('div', 'seg', undefined, box);
    for (const p of parts) {
      const pc = p.v / tot, b = h('div', 'mark ' + p.cls, pc > 0.12 ? fmt(pc * 100) + ' %' : '', bar);
      b.style.flexGrow = p.v;
      hover(b, p.name, [[fmt(pc * 100, 1) + ' %', fmt(p.v) + ' ' + unit, p.cls]], true);
    }
  }
  function legend(box, items) {
    const l = h('div', 'legend', undefined, box);
    for (const [cls, name, kind] of items) { const i = h('span', '', undefined, l); h('i', (kind || 'sw') + ' ' + cls, undefined, i); i.append(name); }
  }
  root.Charts = { fmt, el, h, hover, svg, columns, hbars, line, scatter, hourMap, segmented, legend, hideTip };
})(globalThis);
