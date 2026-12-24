// Lecture des exports EDF / Enedis et calculs. Aucune dépendance au navigateur : testé avec Node.
(function (root) {
  'use strict';
  const DAY = 86400000;
  const toNum = iso => Math.round(Date.parse(iso + 'T00:00:00Z') / DAY);   // date ISO -> n° de jour
  const toIso = n => new Date(n * DAY).toISOString().slice(0, 10);
  const isoWeekday = n => (new Date(n * DAY).getUTCDay() + 6) % 7;         // 0 = lundi
  const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const pad = n => String(n).padStart(2, '0');

  // ---------- Lecture ----------
  function decode(buffer) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch { return new TextDecoder('windows-1252').decode(buffer); }
  }
  function frDate(s) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s || '');
    if (m) return valid(`${m[3]}-${pad(m[2])}-${pad(m[1])}`);
    const i = /^(\d{4}-\d{2}-\d{2})/.exec(s || '');
    return i ? valid(i[1]) : null;
  }
  function valid(iso) { const t = Date.parse(iso + 'T00:00:00Z'); return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null; }
  const num = s => {
    if (s == null || s.trim() === '') return NaN;
    return Number(s.replace(/[\s  ]/g, '').replace(',', '.'));
  };
  const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  function parse(text) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/);
    for (let i = 0; i < Math.min(lines.length, 25); i++) {
      const n = norm(lines[i]);
      const sep = [';', '\t', ','].find(s => lines[i].includes(s));
      if (!sep) continue;
      const split = l => l.split(sep).map(c => c.trim().replace(/^"|"$/g, ''));
      const head = split(n), rows = lines.slice(i + 1).filter(l => l.trim()).map(split);
      if (head.some(h => /index.*\(kwh\)/.test(h))) return parseIndex(head, rows);
      if (head.some(h => /puissance atteinte/.test(h))) return parseEdfLoad(head, rows);
      if (head.includes('horodate') && head.includes('valeur')) return parseEnedis(head, rows, lines.slice(0, i), split);
      if (/date/.test(head[0]) && head.some(h => /consommation.*kwh/.test(h))) return parseDaily(head, rows);
      if (head.some(h => /^date\b/.test(h)) && head.some(h => /^valeur/.test(h))) return parseEnedis(head, rows, lines.slice(0, i), split);   // export XLSX Enedis
    }
    throw new Error('format non reconnu. Attendu : un export EDF (index, conso quotidienne, puissances 30 min) ou Enedis (CSV Horodate;Valeur, XLSX Date;Valeur).');
  }
  const ensure = (list, what) => { if (!list.length) throw new Error(`aucun${what} exploitable trouvé${what.endsWith('e') ? 'e' : ''} dans ce fichier.`); };

  // ---------- XLSX (exports Enedis) ----------
  // Un .xlsx est un zip de fichiers XML : on lit le répertoire central, on décompresse avec DecompressionStream
  // et chaque feuille est convertie en lignes « a;b;c » pour passer par parse().
  async function unzip(buf) {
    const b = new Uint8Array(buf), v = new DataView(b.buffer, b.byteOffset, b.byteLength), out = {};
    let e = b.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('fichier XLSX illisible.');
    let p = v.getUint32(e + 16, true);
    for (let k = v.getUint16(e + 10, true); k > 0; k--) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true);
      const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)), lh = v.getUint32(p + 42, true);
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
      if (!/\.xml$/.test(name)) continue;
      const start = lh + 30 + v.getUint16(lh + 26, true) + v.getUint16(lh + 28, true), data = b.subarray(start, start + size);
      out[name] = method === 0 ? data : new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }
    return name => out[name] && new TextDecoder().decode(out[name]);
  }
  const unxml = s => s.replace(/&(lt|gt|quot|apos|amp|#x?[0-9a-f]+);/gi, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e] ?? String.fromCodePoint(+('0' + e.slice(1))));
  const texts = x => unxml((x.match(/<t\b[^>]*>[^<]*<\/t>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join(''));
  async function xlsxToCsv(buf) {
    const file = await unzip(buf);
    const strings = (file('xl/sharedStrings.xml') || '').match(/<si>[\s\S]*?<\/si>/g)?.map(texts) || [];
    // Styles de date : formats 14-22 intégrés ou formats personnalisés contenant j/m/a.
    const st = file('xl/styles.xml') || '', custom = {};
    for (const m of st.matchAll(/<numFmt [^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) custom[m[1]] = /[dy]/i.test(m[2].replace(/\[[^\]]*\]|"[^"]*"/g, ''));
    const xfs = (/<cellXfs[\s\S]*?<\/cellXfs>/.exec(st) || [''])[0].match(/<xf\b[^>]*>/g) || [];
    const isDate = xfs.map(x => { const id = +(/numFmtId="(\d+)"/.exec(x) || [0, 0])[1]; return (id >= 14 && id <= 22) || !!custom[id]; });
    const col = r => [...r.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
    const csvs = [];
    for (let i = 1; file(`xl/worksheets/sheet${i}.xml`); i++) {
      const lines = [];
      for (const [, row] of file(`xl/worksheets/sheet${i}.xml`).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
        const cells = [];
        for (const [, attrs, body] of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const a = n => (new RegExp(`\\b${n}="([^"]*)"`).exec(attrs) || [])[1];
          const v = /<v>([^<]*)<\/v>/.exec(body || ''); let x = '';
          if (a('t') === 's' && v) x = strings[+v[1]] ?? '';
          else if (a('t') === 'inlineStr') x = texts(body || '');
          else if (v) {
            x = unxml(v[1]);
            if (!a('t') && isDate[+a('s') || 0]) {   // n° de série Excel -> date ISO (heure si non nulle)
              const t = new Date(Math.round((+x - 25569) * 1440) * 60000).toISOString();
              x = t.endsWith('T00:00:00.000Z') ? t.slice(0, 10) : t.slice(0, 10) + ' ' + t.slice(11, 16);
            }
          }
          if (x !== '') cells[col(a('r') || 'A')] = x.replace(/[;\r\n]+/g, ' ');
        }
        if (cells.length) lines.push(Array.from(cells, c => c ?? '').join(';'));
      }
      csvs.push(lines.join('\n'));
    }
    if (!csvs.length) throw new Error('aucune feuille trouvée dans ce fichier XLSX.');
    return csvs;
  }
  // Lit un fichier (CSV ou XLSX) : renvoie le résultat de parse() de la première feuille reconnue.
  async function parseFile(buf) {
    const b = new Uint8Array(buf);
    if (b[0] !== 0x50 || b[1] !== 0x4b) return parse(decode(buf));   // pas « PK » : texte
    let err;
    for (const csv of await xlsxToCsv(buf)) { try { return parse(csv); } catch (e) { if (!err || /format non reconnu/.test(err.message)) err = e; } }
    throw /format non reconnu/.test(err.message) ? new Error('format non reconnu. Attendu : un export XLSX Enedis (colonnes Date et Valeur).') : err;
  }

  function parseIndex(head, rows) {
    const cols = head.map((h, i) => /index.*\(kwh\)/.test(h) ? [i, /pleine/.test(h) ? 'hp' : /creuse/.test(h) ? 'hc' : 'base'] : null).filter(Boolean);
    const colour = head.map(h => (/bleu|blanc|rouge/.exec(h) || [])[0]);   // Tempo
    // Un fichier peut contenir les colonnes de plusieurs contrats, vides quand le contrat n'est pas en service :
    // on ne garde que les contrats dont toutes les colonnes sont remplies.
    const contracts = [cols.filter(([i]) => colour[i]), cols.filter(([i, k]) => !colour[i] && k !== 'base'), cols.filter(([i, k]) => !colour[i] && k === 'base')].filter(c => c.length);
    const readings = [];
    for (const r of rows) {
      const date = frDate(r[0]); if (!date) continue;
      const v = {}; let ok = false;
      for (const c of contracts) {
        if (c.some(([i]) => isNaN(num(r[i])))) continue;
        ok = true;
        for (const [i, k] of c) { const x = num(r[i]); v[k] = (v[k] || 0) + x; if (colour[i]) (v.reg = v.reg || {})[colour[i] + '_' + k] = x; }
      }
      if (ok) readings.push({ date, ...v });
    }
    ensure(readings, ' relevé');
    return { kind: 'index', readings };
  }
  function parseDaily(head, rows) {
    const c = head.findIndex(h => /consommation.*kwh/.test(h));
    const days = [];
    for (const r of rows) { const d = frDate(r[0]), v = num(r[c]); if (d && v >= 0) days.push([d, v]); }
    ensure(days, ' jour');
    return { kind: 'daily', days };
  }
  // Unité donnée par l'en-tête de colonne, sinon par le préambule du fichier.
  function unitOf(header, meta = [], split) {
    const m = /\b(kwh|wh|kw|w)\b/.exec(header); if (m) return m[1];
    for (const l of meta) { const c = split(norm(l)).find(x => /^(kwh|wh|kw|w)$/.test(x)); if (c) return c; }
    return null;
  }
  function parseEdfLoad(head, rows) {
    const c = head.findIndex(h => /puissance atteinte/.test(h));
    const pts = []; let cur = null;
    for (const r of rows) {
      const d = frDate(r[0]); if (d) { cur = d; if (!r[c]) continue; }
      const t = /(\d{1,2}):(\d{2})/.exec(r[0]); const w = num(r[c]);
      if (cur && t && !isNaN(w)) pts.push([cur, (+t[1] * 60 + +t[2]) || 1440, w]);   // fin d'intervalle ; 00:00 = fin de la journée
    }
    return loadFromPoints(pts, unitOf(head[c]));
  }
  function parseEnedis(head, rows, meta, split) {
    const h = head.findIndex(x => /^(horo)?date\b/.test(x)), c = head.findIndex(x => /^valeur/.test(x));
    const pts = [];
    for (const r of rows) {
      const d = frDate(r[h]); const t = /[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:([+-])(\d{2}):?(\d{2}))?/.exec(r[h]); const v = num(r[c]);
      if (d && !isNaN(v)) pts.push([d, t ? +t[1] * 60 + +t[2] : 0, v, t && t[3] ? (t[3] + 1) * (+t[4] * 60 + +t[5]) : undefined]);
    }
    ensure(pts, 'e mesure');
    const nDays = new Set(pts.map(p => p[0])).size, unit = unitOf(head[c], meta, split);
    if (pts.length < nDays * 2) {                       // une valeur par jour : énergie en Wh
      return { kind: 'daily', days: pts.map(p => [p[0], unit === 'kwh' ? p[2] : p[2] / 1000]) };
    }
    return loadFromPoints(pts, unit);                   // horodate Enedis = fin de l'intervalle
  }
  // L'heure de 2 h à 3 h existe deux fois le dernier dimanche d'octobre.
  const isFallBack = n => { const t = new Date(n * DAY); return t.getUTCMonth() === 9 && t.getUTCDate() > 24 && t.getUTCDay() === 0; };
  // pts : [date, minute de fin d'intervalle, valeur, décalage UTC en minutes s'il est connu]
  // -> days : [[date, kWh]], slots : [[date, [kWh de chacune des 48 demi-heures]]]. Seuls les jours complets sont gardés.
  function loadFromPoints(pts, unit) {
    const seen = new Map();                             // les mesures en double sont ignorées, sauf au passage à l'heure d'hiver
    for (const [d, m, v, off] of pts) {
      const local = toNum(d) * 1440 + m, p = { local, at: local - (off || 0), v };
      const twice = off === undefined && m >= 120 && m <= 180 && seen.has(p.at) && isFallBack(toNum(d));
      seen.set(twice ? p.at + 'b' : p.at, p);
    }
    // Le pas peut changer en cours de fichier (60 puis 30 min) : c'est l'écart avec la mesure la plus proche.
    const list = [...seen.values()].sort((a, b) => a.at - b.at), at = [...new Set(list.map(p => p.at))];
    const gaps = at.slice(1).map((t, i) => t - at[i]), near = new Map(at.map((t, i) => [t, Math.min(gaps[i - 1] ?? Infinity, gaps[i] ?? Infinity)]));
    const usual = [...gaps].sort((a, b) => a - b)[gaps.length >> 1] || 30;
    const kwh = { kwh: v => v, wh: v => v / 1000, kw: (v, step) => v * step / 60 }[unit] || ((v, step) => v * step / 60000);
    const byDay = new Map();
    for (const p of list) {
      const step = near.get(p.at) <= 60 ? near.get(p.at) : usual, k = kwh(p.v, step);
      for (let t = p.local - step; t < p.local;) {
        const n = Math.floor(t / 1440), len = Math.min(p.local - t, 30 - t % 30), i = Math.floor((t - n * 1440) / 30);
        if (!byDay.has(n)) byDay.set(n, { k: 0, min: 0, slots: Array(48).fill(null) });
        const e = byDay.get(n); e.k += k * len / step; e.min += len; e.slots[i] = (e.slots[i] || 0) + k * len / step;
        t += len;
      }
    }
    const full = [...byDay].filter(([, e]) => e.min >= 1440 * 0.95).sort((a, b) => a[0] - b[0]);
    ensure(full, ' jour complet');
    return { kind: 'load', days: full.map(([n, e]) => [toIso(n), e.k]), slots: full.map(([n, e]) => [toIso(n), e.slots.map(k => k === null ? null : Math.round(k * 1e4) / 1e4)]) };
  }

  // ---------- Série journalière ----------
  // Map n° de jour -> { kwh, hp, hc, gap, option }. gap = nb de jours entre les deux relevés ayant servi au calcul (1 = mesuré).
  // option = contrat d'après les colonnes de l'index (absent sans index). slots = Map n° de jour -> 48 demi-heures.
  function buildDaily(files) {
    const days = new Map(), warnings = [], slots = new Map();
    // Fichiers mémorisés par une ancienne version : une valeur par heure, partagée entre ses deux demi-heures.
    for (const f of files) if (f.hourly) for (const [d, h, k] of f.hourly) { const n = toNum(d); if (!slots.has(n)) slots.set(n, Array(48).fill(null)); const v = slots.get(n); v[2 * h] = v[2 * h + 1] = k / 2; }
    for (const f of files) {
      if (f.days) for (const [d, k] of f.days) days.set(toNum(d), { kwh: k, gap: 1 });
      if (f.slots) for (const [d, v] of f.slots) slots.set(toNum(d), v);
    }
    const tot = r => (r.hp || 0) + (r.hc || 0) + (r.base || 0);
    const regs = r => ['hp', 'hc', 'base'].filter(k => r[k] !== undefined);
    const contract = r => [...regs(r), ...Object.keys(r.reg || {}).sort()].join();
    const byDate = new Map();
    for (const f of files) if (f.kind === 'index') for (const r of f.readings) (byDate.get(r.date) || byDate.set(r.date, []).get(r.date)).push(r);
    const list = [];
    for (const d of [...byDate.keys()].sort()) {
      const rs = byDate.get(d).sort((a, b) => tot(b) - tot(a)), prev = list[list.length - 1];
      const now = prev && rs.find(r => contract(r) === contract(prev)), next = now && rs.find(r => contract(r) !== contract(prev));
      if (next) { list.push(now, next); continue; }      // changement de contrat le même jour : anciennes colonnes puis nouvelles
      list.push(rs[0]);                                  // changement de compteur le même jour : ancien index puis nouveau
      const low = rs[rs.length - 1];
      if (tot(rs[0]) - tot(low) > 200) list.push(low);
    }
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], rs = regs(a);
      if (contract(a) !== contract(b) || rs.some(k => b[k] < a[k]) || Object.keys(a.reg || {}).some(k => b.reg[k] < a.reg[k])) {
        warnings.push(`Changement de compteur ou de contrat détecté le ${b.date.split('-').reverse().join('/')}.`
          + (a.date === b.date ? '' : ` La consommation depuis le ${a.date.split('-').reverse().join('/')} est inconnue.`));
        continue;
      }
      const from = toNum(a.date), to = toNum(b.date), n = to - from;
      if (n <= 0) continue;
      const dreg = a.reg && Object.fromEntries(Object.keys(a.reg).map(k => [k, b.reg[k] - a.reg[k]]));
      const option = a.reg ? 'tempo' : a.hp !== undefined && a.hc !== undefined ? 'hphc' : 'base';
      if (n === 1) {
        const o = { kwh: tot(b) - tot(a), gap: 1, option };
        if (a.hp !== undefined && a.hc !== undefined) { o.hp = b.hp - a.hp; o.hc = b.hc - a.hc; }
        if (dreg) o.reg = dreg;
        days.set(from, o); continue;
      }
      // Relevés espacés : on répartit ce qui n'est pas déjà mesuré par un autre fichier.
      let known = 0, unknown = [];
      for (let d = from; d < to; d++) { const e = days.get(d); if (e && e.gap === 1) known += e.kwh; else unknown.push(d); }
      const total = tot(b) - tot(a), rest = Math.max(0, total - known) / (unknown.length || 1);
      const share = a.hp !== undefined && a.hc !== undefined && total > 0 ? (b.hc - a.hc) / total : null;
      for (const d of unknown) days.set(d, { kwh: rest, gap: n, option, ...(share === null ? {} : { hp: rest * (1 - share), hc: rest * share }),
        ...(dreg && total > 0 ? { reg: Object.fromEntries(Object.entries(dreg).map(([k, v]) => [k, rest * v / total])) } : {}) });
    }
    if (!days.size) throw new Error('il faut au moins deux relevés à des dates différentes.');
    const keys = [...days.keys()].sort((a, b) => a - b), filled = [];
    // Trous de 1 à 3 jours (courant dans les exports EDF) : moyenne des deux jours voisins.
    for (let i = 1; i < keys.length; i++) {
      const n = keys[i] - keys[i - 1] - 1; if (n < 1 || n > 3) continue;
      const k = (days.get(keys[i]).kwh + days.get(keys[i - 1]).kwh) / 2;
      for (let d = keys[i - 1] + 1; d < keys[i]; d++) { days.set(d, { kwh: k, gap: n + 1 }); filled.push(d); }
    }
    const fr = d => toIso(d).split('-').reverse().join('/');
    if (filled.length > 5) warnings.push(`${filled.length} jours absents du fichier entre le ${fr(filled[0])} et le ${fr(filled[filled.length - 1])}, estimés d’après leurs voisins.`);
    else if (filled.length) warnings.push('Jours absents du fichier, estimés d’après leurs voisins : ' + filled.map(fr).join(', ') + '.');
    const hourly = [];                                  // [date, heure, kWh] pour les graphiques
    for (const [n, v] of [...slots].sort((a, b) => a[0] - b[0])) for (let h = 0; h < 24; h++) if (v[2 * h] !== null || v[2 * h + 1] !== null) hourly.push([toIso(n), h, (v[2 * h] || 0) + (v[2 * h + 1] || 0)]);
    return { days, first: keys[0], last: keys[keys.length - 1], warnings, slots, hourly };
  }

  // "22h30-6h30", "1h-7h, 12h-14h", "HC (22H00-6H00)"... -> part en heures creuses (0 à 1) de chacune des 48 demi-heures, ou null
  function parseHours(txt) {
    const parts = String(txt).replace(/(heures? creuses?|\bhc\b)\s*:?|[()]/gi, ' ').split(/[,;/+]|\bet\b/i).map(s => s.trim()).filter(Boolean);
    if (!parts.length) return null;
    const min = new Uint8Array(1440), T = '(\\d{1,2})(?:\\s*[h:]\\s*(\\d{2})?)?', re = new RegExp(`^(?:de\\s+)?${T}\\s*(?:[-–—à]|a)\\s*${T}$`, 'i');
    for (const p of parts) {
      const m = re.exec(p); if (!m) return null;
      const [h1, m1, h2, m2] = [m[1], m[2], m[3], m[4]].map(x => +(x || 0)), from = h1 * 60 + m1, to = h2 * 60 + m2;
      if (m1 > 59 || m2 > 59 || from > 1440 || to > 1440 || from % 1440 === to % 1440) return null;
      for (let t = from % 1440; t !== to % 1440; t = (t + 1) % 1440) min[t] = 1;
    }
    return Array.from({ length: 48 }, (_, i) => min.subarray(i * 30, i * 30 + 30).reduce((a, b) => a + b, 0) / 30);
  }
  // Déduit heures pleines/creuses et couleurs Tempo des mesures à la demi-heure, pour les jours où l'index ne les donne pas.
  // Un jour Tempo va de 6 h à 6 h : avant 6 h, c'est la couleur de la veille. HC Tempo : 22 h - 6 h.
  function enrichFromHourly(s, hcHours, colours) {
    if (!s.slots.size) return s;
    const days = new Map(s.days); let hp = 0, tempo = 0;
    for (const [d, slots] of s.slots) {
      const e = days.get(d); if (!e) continue;
      const sum = slots.reduce((a, b) => a + b, 0); if (!sum) continue;
      const scale = e.kwh / sum, o = { ...e };
      if (o.hp === undefined && hcHours) { o.hc = slots.reduce((a, k, i) => a + k * hcHours[i], 0) * scale; o.hp = e.kwh - o.hc; o.hpFromHours = true; hp++; }
      if (!o.reg && colours) {
        const reg = {}; let ok = true;
        slots.forEach((k, i) => { const c = colours[toIso(i < 12 ? d - 1 : d)]; if (!c) ok = false; else { const key = c + '_' + (i >= 44 || i < 12 ? 'hc' : 'hp'); reg[key] = (reg[key] || 0) + k * scale; } });
        if (ok) { o.reg = reg; o.regFromHours = true; tempo++; }
      }
      days.set(d, o);
    }
    return { ...s, days, hpFromHours: hp, tempoFromHours: tempo };
  }

  // ---------- Agrégats ----------
  const YEAR_GAP = 62, MONTH_GAP = 31, MEASURED_GAP = 3;
  // hcCover / regCover : part de la consommation située dans des tranches de 30 jours où au moins un jour sur deux a ses heures
  // creuses / ses couleurs Tempo. Des trous dispersés ne gênent pas, une saison entière absente si.
  // option = dernier contrat connu par l'index.
  function range(s, a, b) {
    const o = { kwh: 0, hp: 0, hc: 0, split: 0, n: 0, nSplit: 0, missing: 0, maxGap: 0, option: null, from: a, to: b }, parts = [];
    for (let d = a; d <= b; d++) {
      const e = s.days.get(d); if (!e) { o.missing++; continue; }
      const i = Math.floor((d - a) / 30), p = parts[i] || (parts[i] = { kwh: 0, n: 0, hc: 0, reg: 0 });
      p.n++; p.kwh += e.kwh;
      o.n++; o.kwh += e.kwh; o.maxGap = Math.max(o.maxGap, e.gap);
      if (e.hp !== undefined) { o.hp += e.hp; o.hc += e.hc; o.split += e.kwh; o.nSplit++; p.hc++; }
      if (e.option) o.option = e.option;
      if (e.reg) { p.reg++; o.reg = o.reg || {}; for (const k in e.reg) o.reg[k] = (o.reg[k] || 0) + e.reg[k]; }
    }
    const cover = k => o.kwh > 0 ? parts.reduce((t, p) => t + (p[k] * 2 >= p.n ? p.kwh : 0), 0) / o.kwh : 0;
    o.hcShare = o.split > 0 ? o.hc / o.split : null; o.hcCover = cover('hc'); o.regCover = cover('reg');
    return o;
  }
  function months(s) {
    const out = [], a = toIso(s.first), b = toIso(s.last);
    let y = +a.slice(0, 4), m = +a.slice(5, 7);
    const ey = +b.slice(0, 4), em = +b.slice(5, 7);
    while (y < ey || (y === ey && m <= em)) {
      const f = toNum(`${y}-${pad(m)}-01`), r = range(s, f, f + daysInMonth(y, m) - 1);
      r.y = y; r.m = m;
      r.status = r.missing ? 'partial' : r.maxGap > MONTH_GAP ? 'unknown' : r.maxGap > MEASURED_GAP ? 'estimated' : 'ok';
      out.push(r);
      if (++m > 12) { m = 1; y++; }
    }
    return out;
  }
  // Un total annuel n'a besoin que de ses deux bornes : un long trou au milieu ne le fausse pas.
  function window365(s, end) {
    const start = end - 364, a = s.days.get(start), b = s.days.get(end);
    if (!a || !b || a.gap > YEAR_GAP || b.gap > YEAR_GAP) return null;
    const r = range(s, start, end);
    if (r.missing) return null;
    r.estimated = a.gap > MEASURED_GAP || b.gap > MEASURED_GAP;
    return r;
  }
  function years(s) {
    const out = [];
    for (let end = s.last, i = 0; i < 12 && end - 364 >= s.first; i++, end -= 365) { const w = window365(s, end); if (w) out.unshift(w); }
    return out;
  }
  function rolling(s) {
    const out = [];
    for (let d = s.first + 364; d <= s.last; d++) { const w = window365(s, d); if (w) out.push({ d, kwh: w.kwh, estimated: w.estimated }); }
    return out;
  }
  function weekdays(s, from, to) {
    const a = Array.from({ length: 7 }, () => ({ k: 0, n: 0 }));
    for (let d = from; d <= to; d++) { const e = s.days.get(d); if (e && e.gap === 1) { const w = a[isoWeekday(d)]; w.k += e.kwh; w.n++; } }
    return a.map(x => x.n ? x.k / x.n : null);
  }
  const quantile = (arr, q) => { if (!arr.length) return NaN; const a = [...arr].sort((x, y) => x - y), p = (a.length - 1) * q, i = Math.floor(p); return a[i] + ((a[i + 1] ?? a[i]) - a[i]) * (p - i); };
  function measured(s, from, to) { const o = []; for (let d = from; d <= to; d++) { const e = s.days.get(d); if (e && e.gap === 1) o.push({ d, kwh: e.kwh }); } return o; }

  // Coût de chaque option possible avec les données ; `want` force l'option si elle est calculable.
  // Une option n'est calculable que si les heures creuses (et les couleurs) couvrent presque toute la période, ou si l'index prouve
  // que c'est l'option souscrite ; dans ce dernier cas la répartition connue est étendue au reste (`extrapolated`).
  const MIN_COVER = 0.9;
  function cost(r, p, want) {
    const share = r.hcShare, hcOk = (r.hcCover ?? 1) >= MIN_COVER, regOk = hcOk && (r.regCover ?? 1) >= MIN_COVER;
    const sold = k => !p.sold || p.sold.includes(k) || r.option === k;
    const split = share !== null && (hcOk || r.option === 'hphc' || r.option === 'tempo');
    const o = { base: r.kwh * p.base, split, avail: { base: true, hphc: split && sold('hphc'), tempo: false } };
    if (split) {
      o.hphc = r.kwh * (1 - share) * p.hp + r.kwh * share * p.hc;
      o.by = { hphc: [r.kwh * (1 - share) * p.hp, r.kwh * share * p.hc], base: [r.kwh * (1 - share) * p.base, r.kwh * share * p.base] };
    }
    if (split && r.reg && p.tempo && (regOk || r.option === 'tempo') && sold('tempo')) {
      const colours = {}; let t = { hp: 0, hc: 0 }, sum = 0;
      for (const k in r.reg) sum += r.reg[k];
      const scale = sum > 0 ? r.kwh / sum : 0;            // jours sans index : même répartition que les autres
      for (const k in r.reg) {
        const [col, per] = k.split('_'), kwh = r.reg[k] * scale, e = kwh * p.tempo[col][per];
        const c = colours[col] = colours[col] || { kwh: 0, eur: 0 }; c.kwh += kwh; c.eur += e; t[per] += e;
      }
      o.tempo = t.hp + t.hc; o.colours = colours; o.by.tempo = [t.hp, t.hc]; o.avail.tempo = true;
    }
    // Seul l'index dit quelle option est souscrite ; à défaut, on suppose les heures creuses quand on peut les calculer.
    o.detected = r.option && o.avail[r.option] ? r.option : o.avail.hphc ? 'hphc' : 'base';
    o.sure = r.option === o.detected;
    o.kind = want && o.avail[want] ? want : o.detected;
    o.solid = { base: true, hphc: hcOk, tempo: regOk }; o.extrapolated = !o.solid[o.kind];
    o.total = o[o.kind];
    [o.hp, o.hc] = o.by ? o.by[o.kind] : [0, 0];
    return o;
  }
  // Prix d'une puissance donnée, à partir de la réponse de l'API open-dpe.fr. sold = options vendues à cette puissance.
  function tariff(api, kva) {
    const b = api.options.base, hc = api.options.heures_creuses;
    const p = { hp: hc.prix_kWh.HP, hc: hc.prix_kWh.HC, base: (b.prix_kWh_par_puissance || {})[kva] ?? b.prix_kWh,
      subHc: hc.abonnement.puissance_kVA[kva], subBase: b.abonnement.puissance_kVA[kva] };
    const t = api.options.tempo;
    if (t) {
      p.subTempo = t.abonnement.puissance_kVA[kva];
      p.tempo = Object.fromEntries(['bleu', 'blanc', 'rouge'].map(c => [c, { hp: t.prix_kWh[c].HP, hc: t.prix_kWh[c].HC }]));
    }
    p.sold = [['base', p.subBase], ['hphc', p.subHc], ['tempo', p.subTempo]].filter(x => x[1] > 0).map(x => x[0]);
    if (!['hp', 'hc', 'base'].every(k => p[k] > 0)) throw new Error('tarifs illisibles');
    return p;
  }
  const breakEven = p => (p.hp - p.base) / (p.hp - p.hc);

  // Conso = socle + pente * max(0, seuil - T)
  function fitHeating(pts) {
    if (pts.length < 60) return null;
    let best = null; const n = pts.length, my = pts.reduce((a, p) => a + p.kwh, 0) / n;
    const sst = pts.reduce((a, p) => a + (p.kwh - my) ** 2, 0);
    for (let t0 = 8; t0 <= 22; t0 += 0.5) {
      const x = pts.map(p => Math.max(0, t0 - p.t)), mx = x.reduce((a, b) => a + b, 0) / n;
      let sxx = 0, sxy = 0; x.forEach((v, i) => { sxx += (v - mx) ** 2; sxy += (v - mx) * (pts[i].kwh - my); });
      if (!sxx) continue;
      const slope = sxy / sxx, base = my - slope * mx;
      const sse = pts.reduce((a, p, i) => a + (p.kwh - base - slope * x[i]) ** 2, 0);
      if (slope > 0 && (!best || sse < best.sse)) best = { t0, slope, base, sse };
    }
    if (!best || !sst) return null;
    best.r2 = 1 - best.sse / sst;
    best.predict = t => best.base + best.slope * Math.max(0, best.t0 - t);
    best.heatShare = pts.reduce((a, p) => a + best.slope * Math.max(0, best.t0 - p.t), 0) / pts.reduce((a, p) => a + p.kwh, 0);
    return best;
  }

  // ---------- Exemple fictif ----------
  function demo(endIso) {
    let seed = 42; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const gauss = () => rnd() + rnd() + rnd() + rnd() - 2;
    const end = toNum(endIso), start = end - 1300, temps = {}; let hp = 18000, hc = 12000, noise = 0;
    const rows = [];
    for (let d = start; d <= end; d++) {
      const iso = toIso(d); rows.push([iso.split('-').reverse().join('/'), 'Exemple fictif', Math.floor(hp), Math.floor(hc)]);
      const doy = (d - toNum(iso.slice(0, 4) + '-01-01'));
      noise = noise * 0.75 + gauss() * 2.2;
      const t = 12.2 - 8.2 * Math.cos((doy - 18) / 365 * 2 * Math.PI) + noise;
      temps[iso] = Math.round(t * 10) / 10;
      const saving = d > end - 420 ? 0.85 : 1;
      let k = 8.5 + Math.max(0, 15 - t) * 2.7 * saving + (isoWeekday(d) > 4 ? 2 : 0) + gauss() * 2;
      if (doy > 212 && doy < 227) k = 3.5 + rnd();
      k = Math.max(2.5, k);
      hp += k * 0.6; hc += k * 0.4;
    }
    const csv = "Date de relevé de l'index,Type d'index,Index Heures pleines (kWh),Index Heures creuses (kWh)\n" + rows.reverse().map(r => r.join(',')).join('\n');
    return { csv, temps };
  }

  root.Linky = { parseHours, enrichFromHourly, toNum, toIso, isoWeekday, decode, parse, parseFile, xlsxToCsv, buildDaily, range, months, window365, years, rolling, weekdays, quantile, measured, cost, tariff, breakEven, fitHeating, demo };
})(globalThis);
