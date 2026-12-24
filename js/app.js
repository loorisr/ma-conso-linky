(function () {
  'use strict';
  const L = Linky, C = Charts, { h, fmt } = C, $ = id => document.getElementById(id);
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const MC = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  const cap = s => s[0].toUpperCase() + s.slice(1);
  const dateFr = n => L.toIso(n).split('-').reverse().join('/');
  const dateLong = n => { const [y, m, d] = L.toIso(n).split('-').map(Number); return `${d === 1 ? '1er' : d} ${MOIS[m - 1]} ${y}`; };
  const OFFRES = { base: { name: 'Base', sub: p => p.subBase }, hphc: { name: 'Heures creuses', sub: p => p.subHc }, tempo: { name: 'Tempo', sub: p => p.subTempo } };
  const eur = v => fmt(v) + ' €';
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem('linky.' + k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('linky.' + k, JSON.stringify(v)); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem('linky.' + k); } catch { /* stockage indisponible */ } }
  };
  const FILES = 'files.v2', HC_DEFAUT = '22h-6h';
  const TEMPO = ['bleu', 'blanc', 'rouge'].flatMap(c => ['hp', 'hc'].map(per => [`${c}_${per}`, c, per]));
  const S = { files: [], series: null, tarif: globalThis.TARIF_EDF, kva: store.get('kva', 6), hcText: store.get('hc', HC_DEFAUT), tempoDays: null, raw: null, option: store.get('option', ''), custom: store.get('prices', {}), prices: null, city: store.get('city', null), temps: null, demo: false, calYear: null, hourView: null };

  // ---------- Prix ----------
  // Tarif EDF selon la puissance, puis valeurs saisies à la main par-dessus.
  function applyPrices() {
    const p = L.tariff(S.tarif, S.kva);
    for (const k of ['hp', 'hc', 'base']) { if (S.custom[k]) p[k] = S.custom[k]; $('p_' + k).value = p[k]; }
    if (p.tempo) for (const [k, c, per] of TEMPO) { if (S.custom[k]) p.tempo[c][per] = S.custom[k]; $('p_' + k).value = p.tempo[c][per]; }
    S.prices = p;
    const custom = Object.keys(S.custom).length > 0;
    $('tarifInfo').textContent = custom ? 'Prix modifiés à la main.' : `Tarif Bleu EDF du ${S.tarif.date_tarif}, options Base, Heures creuses et Tempo.`;
    $('tarifReset').hidden = !custom;
  }
  async function refreshTarif() {
    try {
      const t = await getJson('https://open-dpe.fr/api/v1/electricity.php?tarif=EDF_bleu');
      L.tariff(t, 6); S.tarif = t; applyPrices(); render();
    } catch { /* API injoignable : on garde la copie de js/tarifs.js */ }
  }

  // ---------- Chargement ----------
  async function loadFiles(list) {
    const errors = [], added = [];
    for (const f of list) {
      try { added.push({ name: f.name, ...await L.parseFile(await f.arrayBuffer()) }); }
      catch (e) { errors.push(`${f.name} : ${e.message}`); }
    }
    if (added.length) {
      // Un nouvel export complète les précédents (les relevés en double sont ignorés).
      const key = f => JSON.stringify([f.kind, f.readings || f.days.map(d => d[0]).sort()]);   // mêmes jours : le dernier déposé l'emporte de toute façon
      const fresh = new Map(added.map(f => [key(f), f])), files = S.demo ? [] : S.files;
      const next = [...files.filter(f => !fresh.has(key(f))), ...fresh.values()];   // la nouvelle lecture d'un même fichier remplace l'ancienne
      try {
        setData(next, false);
        if (!store.set(FILES, next)) errors.push('Les fichiers sont analysés mais trop gros pour être mémorisés : il faudra les redéposer à la prochaine visite.');
      } catch (e) { errors.push(added.map(f => f.name).join(', ') + ' : ' + e.message); }
    }
    showErrors(errors);
  }
  function setData(files, demo, temps) {
    S.raw = L.buildDaily(files); enrich();
    S.files = files; S.demo = demo; S.temps = temps || null; S.calYear = null;
    $('home').hidden = true; $('dash').hidden = false;
    render();
    if (!demo && S.city) loadTemps();
    if (!demo && S.raw.hourly.length) loadTempo();
  }
  function enrich() { S.series = L.enrichFromHourly(S.raw, L.parseHours(S.hcText), S.tempoDays); }
  // Couleurs Tempo passées (api-couleur-tempo.fr), mémorisées : elles ne changent plus.
  async function loadTempo() {
    const raw = S.raw, known = store.get('tempo', {}), today = Math.floor(Date.now() / 86400000);
    let missing = false; for (let d = raw.first - 1; d <= Math.min(raw.last, today - 1); d++) if (!known[L.toIso(d)]) { missing = true; break; }
    if (missing) {
      const seasons = new Set();
      for (let d = raw.first - 1; d <= raw.last; d += 28) { const [y, m] = L.toIso(d).split('-').map(Number); seasons.add(m >= 9 ? `${y}-${y + 1}` : `${y - 1}-${y}`); }
      const [y, m] = L.toIso(raw.last).split('-').map(Number); seasons.add(m >= 9 ? `${y}-${y + 1}` : `${y - 1}-${y}`);
      try {
        const r = await getJson('https://www.api-couleur-tempo.fr/api/joursTempo?' + [...seasons].map(x => 'periode%5B%5D=' + x).join('&'));
        for (const j of r) { const c = { 1: 'bleu', 2: 'blanc', 3: 'rouge' }[j.codeJour]; if (c) known[j.dateJour] = c; }
        store.set('tempo', known);
      } catch { if (!Object.keys(known).length) return; }
    }
    if (S.raw !== raw) return;
    S.tempoDays = known; enrich(); render();
  }
  function showErrors(list) {
    const b = $('errors'); b.replaceChildren(); b.hidden = !list.length;
    for (const e of list) h('p', '', '⚠ ' + e, b);
  }
  function loadDemo() {
    const today = L.toIso(Math.floor(Date.now() / 86400000) - 1), d = L.demo(today);
    showErrors([]); setData([{ name: 'exemple', ...L.parse(d.csv) }], true, d.temps);
  }
  function reset() {
    if (!S.demo) { if (S.files.length && !confirm('Effacer de ce navigateur les relevés et la commune enregistrés ?')) return; store.del(FILES); store.del('city'); S.city = null; }
    Object.assign(S, { files: [], raw: null, series: null, temps: null, demo: false });
    showErrors([]);
    $('home').hidden = false; $('dash').hidden = true;
    const saved = store.get(FILES, null);
    if (saved && saved.length) start();
  }

  // ---------- Température (Open-Meteo) ----------
  async function getJson(url) { const r = await fetch(url, { referrerPolicy: 'no-referrer' }); if (!r.ok) throw new Error('réponse ' + r.status); return r.json(); }
  async function searchCity(q) {
    const r = await getJson('https://geocoding-api.open-meteo.com/v1/search?count=6&language=fr&countryCode=FR&name=' + encodeURIComponent(q));
    return (r.results || []).map(c => ({ name: c.name + (c.admin2 ? ` (${c.admin2})` : ''), lat: +c.latitude.toFixed(2), lon: +c.longitude.toFixed(2) }));
  }
  async function loadTemps() {
    const status = $('tempStatus'), raw = S.raw, series = S.series, city = S.city;
    status.textContent = 'Chargement des températures…';
    try {
      // On ne demande que la période réellement mesurée jour par jour.
      let a = series.last; for (const [d, e] of series.days) if (e.gap === 1 && d < a) a = d;
      const end = Math.min(series.last, Math.floor(Date.now() / 86400000) - 2);
      const r = await getJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${city.lat}&longitude=${city.lon}&start_date=${L.toIso(a)}&end_date=${L.toIso(end)}&daily=temperature_2m_mean&timezone=Europe%2FParis`);
      if (S.raw !== raw || S.city !== city) return;
      S.temps = {}; r.daily.time.forEach((t, i) => { if (r.daily.temperature_2m_mean[i] != null) S.temps[t] = r.daily.temperature_2m_mean[i]; });
      status.textContent = '';
      render();
    } catch (e) { if (S.raw === raw) status.textContent = 'Températures indisponibles (' + e.message + '). Réessayez plus tard.'; }
  }

  // ---------- Rendu ----------
  function card(id) { const b = $(id); b.replaceChildren(); return b; }
  const opened = new Set();                            // tableaux dépliés, à garder ouverts quand la page est redessinée
  function table(parent, title, head, rows) {
    const d = h('details', 'tbl', undefined, parent); h('summary', '', title, d);
    d.open = opened.has(title); d.addEventListener('toggle', () => { if (d.open) opened.add(title); else opened.delete(title); });
    const w = h('div', 'scroll', undefined, d), t = h('table', '', undefined, w), tr = h('tr', '', undefined, h('thead', '', undefined, t));
    head.forEach(c => h('th', '', c, tr));
    const tb = h('tbody', '', undefined, t);
    rows.forEach(r => { const x = h('tr', '', undefined, tb); r.forEach(c => h('td', '', c, x)); });
  }

  function render() {
    const s = S.series; if (!s) return;
    C.hideTip();
    const yearsList = L.years(s), full = L.window365(s, s.last);
    const recent = full || L.range(s, Math.max(s.first, s.last - 364), s.last);
    const prev = full ? L.window365(s, s.last - 365) : null, months = L.months(s), c = L.cost(recent, S.prices, S.option);
    const meas = L.measured(s, recent.from, recent.to);
    const heat = heating(s, recent);

    $('demoBanner').hidden = !S.demo;
    $('period').textContent = `${dateFr(s.first)} → ${dateFr(s.last)}`;
    const n = h('div'); s.warnings.forEach(w => h('p', '', 'ℹ ' + w, n));
    $('notes').replaceChildren(...n.childNodes);
    $('reset').textContent = S.demo ? 'Quitter l’exemple' : 'Effacer mes données';

    for (const op of $('option').options) if (op.value) { op.disabled = !c.avail[op.value]; op.textContent = OFFRES[op.value].name + (c.detected === op.value && c.sure ? ' (détectée)' : '') + (!op.disabled ? '' : S.prices.sold.includes(op.value) ? ' : données insuffisantes' : ` : non proposée en ${S.kva} kVA`); }
    $('option').options[0].textContent = (c.sure ? 'Automatique : ' : 'Par défaut : ') + OFFRES[c.detected].name;
    const fromH = s.hpFromHours > 0;
    $('hcWrap').hidden = !fromH;
    $('tempoWrap').hidden = c.kind !== 'tempo';
    $('hourNote').textContent = [fromH && `Heures creuses (${S.hcText}) déduites de l’heure des mesures sur ${fmt(s.hpFromHours)} jours.`, s.tempoFromHours && `Couleurs Tempo d’après le calendrier publié (api-couleur-tempo.fr) sur ${fmt(s.tempoFromHours)} jours.`,
      recent.nSplit && !c.split && `Heures creuses connues sur ${fmt(recent.nSplit)} jours seulement : c’est trop peu pour calculer le coût des options Heures creuses et Tempo sur la période.`,
      c.extrapolated && `La part des heures creuses${c.kind === 'tempo' ? ' et des couleurs Tempo' : ''} n’est connue que sur une partie de la période : la même est supposée le reste du temps, et les options ne sont pas comparées.`].filter(Boolean).join(' ');
    $('optionNote').hidden = !S.option || c.avail[S.option];
    if (!$('optionNote').hidden) $('optionNote').textContent = S.prices.sold.includes(S.option) ? 'Option choisie impossible à calculer avec ces fichiers : il faut l’export des index.' : `L’option choisie n’est pas proposée en ${S.kva} kVA.`;
    renderKpis(recent, prev, c, meas, !!full);
    renderInsights(recent, prev, c, meas, heat, !!full);
    renderMonths(months); renderHeat(months); renderYears(yearsList, L.rolling(s)); renderSplit(months, recent, c, !!full);
    renderCalendar(s); renderWeek(s, recent); renderTemp(heat);
    renderTable(months, c.kind);
  }

  function renderKpis(r, prev, c, meas, full) {
    const b = card('kpis');
    const tile = (label, value, sub, cls) => { const t = h('div', 'tile ' + (cls || ''), undefined, b); h('div', 't-l', label, t); h('div', 't-v', value, t); if (sub) h('div', 't-s', sub, t); };
    let sub = full ? `du ${dateFr(r.from)} au ${dateFr(r.to)}` : `depuis le ${dateFr(r.from)} (${r.n} jours connus)`;
    if (prev) { const d = (r.kwh / prev.kwh - 1) * 100; sub = `${d > 0 ? '▲ +' : '▼ '}${fmt(d, 1)} % par rapport aux 12 mois précédents${prev.estimated ? ' (estimés)' : ''}`; }
    tile(full ? '12 derniers mois' : 'Période analysée', fmt(r.kwh) + ' kWh', sub, 'hero');
    const sub12 = OFFRES[c.kind].sub(S.prices), en = c.total;
    tile('Coût de l’énergie', eur(en), full && sub12 ? `aux prix actuels, ${eur(en + sub12 * 12)} avec l’abonnement` : 'aux prix actuels, hors abonnement');
    tile('Moyenne par jour', fmt(r.kwh / r.n, 1) + ' kWh', `${fmt(c.total / r.n, 2)} € par jour`);
    if (c.split) tile('Part en heures creuses', fmt(r.hcShare * 100, 1) + ' %', `${fmt(r.kwh * r.hcShare)} kWh`);
    if (meas.length > 60) { const low = L.quantile(meas.map(m => m.kwh), 0.1); tile('Journée sobre', fmt(low, 1) + ' kWh', '10 % des jours sont en dessous'); }
  }

  // Coût de chaque option, abonnement compris si on a une année entière. Aucune comparaison si la répartition est extrapolée.
  // mine = option souscrite : lue dans l'index ou choisie dans la liste, jamais supposée.
  function offers(c, full) {
    if (c.extrapolated) return [];
    return ['tempo', 'hphc', 'base'].filter(k => c.avail[k] && c.solid[k]).map(k => {
      const energy = c[k], sub = OFFRES[k].sub(S.prices);
      return { name: OFFRES[k].name, mine: c.kind === k && (c.sure || S.option === k), energy, sub: sub ? sub * 12 : null, v: energy + (full && sub ? sub * 12 : 0) };
    });
  }

  function renderInsights(r, prev, c, meas, heat, full) {
    const b = card('insights'), ul = h('ul', '', undefined, b);
    const li = (strong, text) => { const x = h('li', '', undefined, ul); h('b', '', strong, x); x.append(' ' + text); };
    const o = offers(c, full), per = full ? 'par an' : 'sur la période';
    if (o.length > 1) {
      const me = o.find(x => x.mine), [best, second] = o.filter(x => !x.mine).sort((a, z) => a.v - z.v), d = me ? best.v - me.v : second.v - best.v;
      li(!me ? `L’option ${best.name} serait la moins chère : ${eur(d)} de moins ${per} que l’option ${second.name}.`
        : d >= 0 ? `Votre option ${me.name} est la moins chère : ${eur(d)} de moins ${per} que l’option ${best.name}.` : `L’option ${best.name} vous ferait économiser ${eur(-d)} ${per} par rapport à l’option ${me.name}.`,
        'Aux prix actuels, à consommation identique' + (full ? ', abonnement compris.' : '.') + (me ? '' : ' Vos fichiers ne disent pas quelle est votre option : choisissez-la plus haut.'));
    }
    if (c.kind === 'tempo') {
      const red = c.colours.rouge, days = [];
      for (let x = r.from; x <= r.to; x++) { const e = S.series.days.get(x); if (e && e.reg && e.gap === 1 && e.reg.rouge_hp > 0) days.push(x); }
      if (red) li(`Les jours rouges pèsent ${eur(red.eur)}, soit ${fmt(red.eur / c.total * 100)} % du coût de l’énergie.`, `${fmt(red.kwh)} kWh consommés en rouge (${fmt(red.kwh / r.kwh * 100)} % du total), ${days.length} jours avec des heures pleines rouges.`);
    } else if (c.split) {
      const p = S.prices, be = L.breakEven(p);
      if (c.avail.hphc) li(`L’option Heures creuses est rentable au-delà de ${fmt(be * 100)} % de consommation en heures creuses.`, `Vous êtes à ${fmt(r.hcShare * 100)} %.`);
      if (c.kind === 'hphc') li(`Déplacer 1 kWh par jour en heures creuses rapporte ${eur(365 * (p.hp - p.hc))} par an.`, 'Lave-vaisselle, lave-linge et ballon d’eau chaude sont les premiers candidats.');
    }
    if (heat && heat.fit) li(`Environ ${fmt(heat.fit.heatShare * 100)} % de la consommation dépend du froid.`, `Sous ${fmt(heat.fit.t0, 1)} °C dehors, chaque degré perdu ajoute ${fmt(heat.fit.slope, 1)} kWh par jour, soit ${fmt(heat.fit.slope * c.total / r.kwh, 2)} €.`);
    if (heat && heat.adj != null) li(`À météo égale, vous consommez ${fmt(Math.abs(heat.adj) * 100, 1)} % ${heat.adj < 0 ? 'de moins' : 'de plus'} qu’avant.`, 'La comparaison tient compte de la température de chaque jour.');
    if (meas.length) {
      const m = meas.reduce((a, x) => x.kwh > a.kwh ? x : a);
      li(`Jour record : ${dateLong(m.d)}, ${fmt(m.kwh, m.kwh % 1 ? 1 : 0)} kWh.`, `C’est ${fmt(m.kwh / (r.kwh / r.n), 1)} fois la moyenne.`);
      let w = 0, win = 0; for (const x of meas) { w += x.kwh; const mo = +L.toIso(x.d).slice(5, 7); if (mo <= 3 || mo >= 11) win += x.kwh; }
      if (full) li(`${fmt(win / w * 100)} % de l’électricité est consommée de novembre à mars.`, '');
    }
  }

  function renderMonths(months) {
    const b = card('months'), shown = months.filter(m => m.status !== 'unknown' && m.n && !(m.status === 'partial' && m.maxGap > 31));
    const ys = [...new Set(shown.map(m => m.y))].slice(-3);
    if (!ys.length) { h('p', 'muted', 'Pas encore de mois complet.', b); return; }
    const twice = shown.some(m => shown.some(o => o.m === m.m && o.y !== m.y));
    if (!twice) {                                      // moins d'un an et un jour : ordre chronologique
      C.columns(b, { label: 'Consommation par mois', labels: true, height: 310, cap: 30, groups: shown.map(m => ({ label: MC[m.m - 1], full: cap(MOIS[m.m - 1]) + ' ' + m.y, bars: [{ v: m.kwh, cls: 's1', name: 'consommés' + (m.status === 'partial' ? ` sur ${m.n} jours` : ''), est: m.status !== 'ok' }] })) });
      const a = shown[0], z = shown[shown.length - 1];
      h('p', 'muted', `De ${MOIS[a.m - 1]} ${a.y} à ${MOIS[z.m - 1]} ${z.y}.` + (shown.some(m => m.status !== 'ok') ? ' En transparence : mois incomplets ou estimés.' : ''), b);
      return;
    }
    const cls = ['y1', 'y2', 'y3'].slice(-ys.length);
    C.legend(b, ys.map((y, i) => [cls[i], String(y)]));
    const wide = b.clientWidth > 900;
    C.columns(b, {
      label: 'Consommation par mois', groups: MC.map((l, i) => ({
        label: l, full: cap(MOIS[i]), bars: ys.map((y, k) => { const m = shown.find(x => x.y === y && x.m === i + 1); return { v: m ? m.kwh : null, cls: cls[k], name: String(y) + (m && m.status === 'partial' ? `, ${m.n} jours seulement` : ''), est: m && m.status !== 'ok' }; })
      })), height: 310, cap: wide ? 30 : 24
    });
    const part = months.filter(m => ys.includes(m.y) && !shown.includes(m));
    const notes = [];
    if (part.length) notes.push('Non affichés car incomplets : ' + part.map(m => MC[m.m - 1] + ' ' + m.y).join(', ') + '.');
    if (shown.some(m => ys.includes(m.y) && m.status !== 'ok')) notes.push('En transparence : mois incomplets ou estimés.');
    if (notes.length) h('p', 'muted', notes.join(' '), b);
  }

  function renderHeat(months) {
    const b = card('heat'), ok = months.filter(m => m.status !== 'unknown' && m.n && !(m.status === 'partial' && m.maxGap > 31));
    $('heatCard').hidden = !ok.length; if (!ok.length) return;
    const max = Math.max(...ok.map(m => m.kwh)), ys = [...new Set(ok.map(m => m.y))];
    const w = h('div', 'scroll', undefined, b), t = h('table', 'heat', undefined, w), tr = h('tr', '', undefined, h('thead', '', undefined, t));
    h('th', '', '', tr); MC.forEach(m => h('th', '', m, tr));
    const tb = h('tbody', '', undefined, t);
    for (const y of ys) {
      const r = h('tr', '', undefined, tb); h('th', '', String(y), r);
      for (let m = 1; m <= 12; m++) {
        const x = ok.find(o => o.y === y && o.m === m), td = h('td', x ? 'q q' + Math.min(6, Math.floor(x.kwh / max * 7)) : '', x ? (x.status === 'estimated' ? '≈ ' : '') + fmt(x.kwh) + (x.status === 'partial' ? ` (${x.n} j)` : '') : '', r);
        if (x) C.hover(td, cap(MOIS[m - 1]) + ' ' + y, [[x.status === 'estimated' ? 'estimés' : 'consommés', fmt(x.kwh) + ' kWh'], ['par jour', fmt(x.kwh / x.n, 1) + ' kWh']]);
      }
    }
  }

  function renderYears(ys, roll) {
    const b = card('years'); $('yearsCard').hidden = !ys.length;
    if (ys.length) {
      C.hbars(b, { label: 'Consommation par année', items: ys.map(y => ({ label: `${L.toIso(y.from).slice(5, 7)}/${L.toIso(y.from).slice(0, 4)} → ${L.toIso(y.to).slice(5, 7)}/${L.toIso(y.to).slice(0, 4)}`, v: y.kwh, est: y.estimated })) });
      if (ys.some(y => y.estimated)) h('p', 'muted', 'En transparence : le relevé du premier ou du dernier jour est estimé.', b);
    }
    const r = card('rolling'), enough = roll.length >= 60 && roll.length > (roll[roll.length - 1].d - roll[0].d) * 0.6; $('rollingCard').hidden = !enough;
    if (enough) {
      C.line(r, {
        pts: roll, label: 'Consommation sur 12 mois glissants', fmtX: d => 'Au ' + dateLong(d), tickX: (a, z) => {
          const o = [], step = z - a > 900 ? 3 : 1; let y = +L.toIso(a).slice(0, 4), m = 1;
          for (; ;) { const d = L.toNum(`${y}-${String(m).padStart(2, '0')}-01`); if (d > z) break; if (d >= a) o.push([d, MC[m - 1] + ' ' + String(y).slice(2)]); m += step; if (m > 12) { m -= 12; y++; } }
          return o;
        }
      });
      if (roll.some((p, i) => i && p.d - roll[i - 1].d > 1)) h('p', 'muted', 'La courbe est interrompue là où les relevés sont trop espacés.', r);
    }
  }

  function renderSplit(months, r, c, full) {
    const b = card('split'); $('splitCard').hidden = !c.split; if (!c.split) return;
    C.legend(b, [['s1', 'Heures pleines'], ['s2', 'Heures creuses']]);
    const g = h('div', 'two', undefined, b);
    const kh = r.kwh * r.hcShare, kp = r.kwh - kh;
    const a1 = h('div', '', undefined, g); h('h3', '', `En kWh : ${fmt(r.kwh)} kWh`, a1); C.segmented(a1, [{ name: 'Heures pleines', v: kp, cls: 's1' }, { name: 'Heures creuses', v: kh, cls: 's2' }], 'kWh');
    const a2 = h('div', '', undefined, g); h('h3', '', `En euros : ${eur(c.total)}`, a2); C.segmented(a2, [{ name: 'Heures pleines', v: c.hp, cls: 's1' }, { name: 'Heures creuses', v: c.hc, cls: 's2' }], '€');
    const ms = months.filter(m => m.status === 'ok' && m.hcShare !== null && m.split > m.kwh * 0.95).slice(-12);
    if (ms.length > 1) { h('h3', '', 'Mois par mois', b); C.columns(b, { label: 'Heures pleines et creuses par mois', stacked: true, height: 240, groups: ms.map(m => ({ label: MC[m.m - 1], full: cap(MOIS[m.m - 1]) + ' ' + m.y, bars: [{ v: m.hp, cls: 's1', name: 'heures pleines' }, { v: m.hc, cls: 's2', name: 'heures creuses' }] })) }); }
    if (c.colours) {
      h('h3', '', 'Par couleur de jour Tempo', b);
      const cl = [['bleu', 'Jours bleus', 's1'], ['blanc', 'Jours blancs', 'tw'], ['rouge', 'Jours rouges', 'tr']].filter(x => c.colours[x[0]]);
      C.legend(b, cl.map(x => [x[2], x[1]]));
      const g2 = h('div', 'two', undefined, b);
      for (const [t, k, u] of [['En kWh', 'kwh', 'kWh'], ['En euros', 'eur', '€']]) { const x = h('div', '', undefined, g2); h('h3', '', t, x); C.segmented(x, cl.map(y => ({ name: y[1], v: c.colours[y[0]][k], cls: y[2] })), u); }
    }
    const o = offers(c, full);
    if (o.length > 1) table(b, 'Comparer les options', ['Option', 'Énergie', 'Prix moyen du kWh', 'Abonnement', full ? 'Total par an' : 'Total hors abonnement'],
      o.map(o => [o.name + (o.mine ? ' (la vôtre)' : ''), eur(o.energy), fmt(o.energy / r.kwh, 4) + ' €', o.sub ? eur(o.sub) + ' par an' : '–', eur(o.v)]));
    if (c.detected === 'tempo' && o.length > 1) h('p', 'muted', 'L’option Heures creuses est estimée en supposant les mêmes heures creuses que Tempo.', b);
  }

  function renderCalendar(s) {
    const b = card('calendar'), pts = L.measured(s, s.first, s.last);
    $('calCard').hidden = pts.length < 14; if (pts.length < 14) return;
    const cnt = {}; pts.forEach(p => { const y = L.toIso(p.d).slice(0, 4); cnt[y] = (cnt[y] || 0) + 1; });
    const opts = ['12 derniers mois', ...Object.keys(cnt).reverse()];
    if (!S.calYear || !opts.includes(S.calYear)) S.calYear = opts[0];
    const seg = h('div', 'pills', undefined, b);
    for (const o of opts) { const x = h('button', '', o, seg); x.type = 'button'; x.setAttribute('aria-pressed', String(o === S.calYear)); x.onclick = () => { S.calYear = o; renderCalendar(s); }; }
    const from = S.calYear === opts[0] ? s.last - 364 : L.toNum(S.calYear + '-01-01'), to = S.calYear === opts[0] ? s.last : L.toNum(S.calYear + '-12-31');
    const max = L.quantile(pts.map(p => p.kwh), 0.98) || 1, map = new Map(pts.map(p => [p.d, p.kwh]));
    const mon = from - L.isoWeekday(from), weeks = Math.ceil((to - mon + 1) / 7);
    const sc = h('div', 'scroll', undefined, b), cell = Math.max(12, Math.min(18, Math.floor((b.clientWidth - 34) / weeks))), H = 20 + 7 * cell;
    const svg = C.el('svg', { width: 34 + weeks * cell, height: H, role: 'img', 'aria-label': 'Calendrier de la consommation quotidienne' }, sc);
    [0, 2, 4, 6].forEach(i => C.el('text', { x: 28, y: 20 + i * cell + cell - 3, class: 'ax', 'text-anchor': 'end' }, svg, JOURS[i].slice(0, 3)));
    let lastX = -99;
    for (let d = from; d <= to; d++) {
      const x = 34 + Math.floor((d - mon) / 7) * cell, y = 20 + L.isoWeekday(d) * cell, k = map.get(d), iso = L.toIso(d);
      if (iso.endsWith('-01') && x - lastX > 30) { lastX = x; C.el('text', { x, y: 12, class: 'ax' }, svg, MC[+iso.slice(5, 7) - 1]); }
      const r = C.el('rect', { x, y, width: cell - 2, height: cell - 2, rx: 2, class: k === undefined ? 'qn' : 'q q' + Math.max(0, Math.min(6, Math.floor(k / max * 7))) }, svg);
      if (k !== undefined) C.hover(r, `${cap(JOURS[L.isoWeekday(d)])} ${dateLong(d)}`, [['consommés', fmt(k, k % 1 ? 1 : 0) + ' kWh']]);
    }
    const lg = h('div', 'ramp', 'Moins', b); for (let i = 0; i < 7; i++) h('i', 'q' + i, undefined, lg); lg.append(`Plus (${fmt(max)} kWh et au-delà)`);
  }

  function renderWeek(s, r) {
    const b = card('week'), w = L.weekdays(s, r.from, r.to);
    $('weekCard').hidden = w.some(v => v === null);
    if (!$('weekCard').hidden) C.columns(b, { label: 'Moyenne par jour de la semaine', labels: true, digits: 1, height: 240, cap: 40, groups: w.map((v, i) => ({ label: JOURS[i].slice(0, 3), full: cap(JOURS[i]), bars: [{ v, cls: 's1', name: 'en moyenne' }] })) });
    const hb = card('hours'), hr = s.hourly; $('hoursCard').hidden = !hr.length; if (!hr.length) return;
    const tot = Array(24).fill(0), days = new Set(); hr.forEach(([d, hh, k]) => { tot[hh] += k; days.add(d); });
    C.columns(hb, { label: 'Profil horaire', digits: 2, height: 240, groups: tot.map((v, i) => ({ label: String(i), full: `De ${i} h à ${i + 1} h`, bars: [{ v: v / days.size, cls: 's1', name: 'en moyenne' }] })) });
    h('p', 'muted', `Moyenne sur ${days.size} jours de mesures à la demi-heure.`, hb);
    renderHourMap(s);
  }

  // Heatmap : 24 heures en lignes, et en colonnes les jours, les mois ou les jours de la semaine.
  function renderHourMap(s) {
    const b = card('hourMap'), byDay = new Map();
    for (const [iso, hh, k] of s.hourly) { const d = L.toNum(iso); if (!byDay.has(d)) byDay.set(d, Array(24)); byDay.get(d)[hh] = k; }
    const all = [...byDay.keys()].sort((a, z) => a - z), last = all[all.length - 1];
    const opts = ['12 derniers mois', ...[...new Set(all.map(d => L.toIso(d).slice(0, 4)))].reverse(), 'Moyenne par mois', 'Moyenne par jour de la semaine'];
    if (!opts.includes(S.hourView)) S.hourView = opts[0];
    const pills = h('div', 'pills', undefined, b);
    for (const o of opts) { const x = h('button', '', o, pills); x.type = 'button'; x.setAttribute('aria-pressed', String(o === S.hourView)); x.onclick = () => { S.hourView = o; renderHourMap(s); }; }

    const average = days => Array.from({ length: 24 }, (_, i) => { const v = days.map(d => byDay.get(d)[i]).filter(x => x !== undefined); return v.length ? v.reduce((a, z) => a + z, 0) / v.length : undefined; });
    const group = (key, list) => { const m = new Map(); for (const d of list) { const k = key(d); if (!m.has(k)) m.set(k, []); m.get(k).push(d); } return m; };
    let cols, isDay = false;
    if (S.hourView === 'Moyenne par mois') cols = [...group(d => L.toIso(d).slice(0, 7), all)].map(([k, ds]) => { const [y, m] = k.split('-').map(Number); return { tick: MC[m - 1] + ' ' + String(y).slice(2), title: cap(MOIS[m - 1]) + ' ' + y, v: average(ds) }; });
    else if (S.hourView === opts[opts.length - 1]) { const g = group(d => L.isoWeekday(d), all.filter(d => d > last - 365)); cols = JOURS.map((j, i) => ({ tick: j.slice(0, 3), title: cap(j), v: average(g.get(i) || []) })); }
    else {
      isDay = true; cols = [];
      const roll = S.hourView === opts[0], from = roll ? Math.max(all[0], last - 364) : L.toNum(S.hourView + '-01-01'), to = roll ? last : L.toNum(S.hourView + '-12-31');
      for (let d = from; d <= to; d++) { const iso = L.toIso(d); cols.push({ tick: iso.endsWith('-01') ? MC[+iso.slice(5, 7) - 1] : '', title: `${cap(JOURS[L.isoWeekday(d)])} ${dateLong(d)}`, v: byDay.get(d) || [] }); }
    }
    const vals = cols.flatMap(c => c.v.filter(x => x !== undefined)), max = L.quantile(vals, 0.98) || 1;
    C.hourMap(b, { cols, max, gap: isDay ? 0 : 2, label: `Consommation par heure, ${S.hourView.toLowerCase()}` });
    const lg = h('div', 'ramp', 'Moins', b); for (let i = 0; i < 7; i++) h('i', 'q' + i, undefined, lg); lg.append(`Plus (${fmt(max, 1)} kWh par heure et au-delà)`);
    if (!isDay) table(b, 'Voir les valeurs (kWh par heure)', ['Heure', ...cols.map(c => c.tick)], Array.from({ length: 24 }, (_, i) => [`${i} h`, ...cols.map(c => c.v[i] === undefined ? '–' : fmt(c.v[i], 2))]));
  }

  function heating(s, r) {
    if (!S.temps) return null;
    const pts = L.measured(s, s.first, s.last).map(p => ({ ...p, t: S.temps[L.toIso(p.d)], label: dateLong(p.d) })).filter(p => p.t !== undefined);
    const now = pts.filter(p => p.d >= r.from), before = pts.filter(p => p.d < r.from), fit = L.fitHeating(now);
    if (!fit || fit.r2 < 0.3) return { pts: now, before, fit: null, weak: true };
    const old = before.length >= 200 ? L.fitHeating(before) : null;
    let adj = null;
    if (old) { let a = 0, e = 0; now.forEach(p => { a += p.kwh; e += old.predict(p.t); }); adj = a / e - 1; }
    return { pts: now, before, fit, old, adj };
  }
  function renderTemp(ht) {
    const b = card('temp');
    $('tempForm').hidden = S.demo;
    $('cityName').textContent = S.demo ? 'Températures fictives de l’exemple.' : S.city ? 'Commune : ' + S.city.name : '';
    if (!ht || !ht.pts.length) return;
    const sets = [], lines = [], lg = [];
    if (ht.before.length) { sets.push({ pts: ht.before, cls: 'old' }); lg.push(['old', 'Avant', 'dot']); }
    if (ht.old) { lines.push({ fit: ht.old, cls: 'oldl' }); lg.push(['oldl', 'Tendance, avant', 'lnk']); }
    sets.push({ pts: ht.pts, cls: 's1' }); lg.push(['s1', '12 derniers mois', 'dot']);
    if (ht.fit) { lines.push({ fit: ht.fit, cls: 'nowl' }); lg.push(['nowl', 'Tendance, 12 derniers mois', 'lnk']); }
    C.legend(b, lg);
    C.scatter(b, { sets, lines, label: 'Consommation quotidienne selon la température' });
    h('p', 'muted', ht.fit ? `Socle hors chauffage : ${fmt(ht.fit.base, 1)} kWh par jour. La température explique ${fmt(ht.fit.r2 * 100)} % des variations. Le reste dépend de vos usages.` : 'La consommation dépend peu de la température : pas de chauffage électrique détecté.', b);
    table(b, 'Voir la moyenne par température', ['Température', 'Jours', 'kWh par jour'], tempRows(ht.pts));
  }
  function tempRows(pts) {
    const m = new Map(); pts.forEach(p => { const k = Math.floor(p.t / 3) * 3, e = m.get(k) || [0, 0]; e[0] += p.kwh; e[1]++; m.set(k, e); });
    return [...m].sort((a, b) => a[0] - b[0]).map(([k, e]) => [`${k} à ${k + 3} °C`, fmt(e[1]), fmt(e[0] / e[1], 1)]);
  }

  // Le coût de chaque mois est celui de l'option retenue pour toute la page ; vide si le mois ne permet pas de la calculer.
  function renderTable(months, kind) {
    const b = card('data'), ST = { ok: 'mesuré', estimated: 'estimé', partial: 'incomplet', unknown: 'relevés trop espacés' };
    table(b, 'Toutes les valeurs par mois', ['Mois', 'kWh', 'Heures pleines', 'Heures creuses', `Coût (option ${OFFRES[kind].name})`, ''], [...months].reverse().map(m => {
      const known = m.status !== 'unknown' && m.n, c = known ? L.cost(m, S.prices, kind) : null, sp = known && m.split > m.kwh * 0.95;
      return [cap(MOIS[m.m - 1]) + ' ' + m.y, known ? fmt(m.kwh) : '–', sp ? fmt(m.hp) : '–', sp ? fmt(m.hc) : '–', known && c.kind === kind ? eur(c.total) : '–', ST[m.status]];
    }));
    const btn = h('button', 'link', 'Télécharger la consommation par jour (CSV)', b); btn.type = 'button';
    btn.onclick = () => {
      const x = v => v === undefined ? '' : v.toFixed(2).replace('.', ',');
      const rows = [...S.series.days].sort((a, z) => a[0] - z[0]).map(([d, e]) => [dateFr(d), x(e.kwh), x(e.hp), x(e.hc), (e.gap === 1 ? 'mesuré' : 'moyenne sur ' + e.gap + ' jours') + (e.hpFromHours ? ', HC selon l’heure' : '')].join(';'));
      const a = h('a'); a.href = URL.createObjectURL(new Blob(['﻿Date;kWh;HP;HC;Nature\n' + rows.join('\n')], { type: 'text/csv' })); a.download = 'conso-par-jour.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
  }

  // ---------- Interactions ----------
  function start() {
    store.del('files');                                // ancien format de mémorisation
    const f = store.get(FILES, null);
    if (f && f.length) { try { setData(f, false); return; } catch { store.del(FILES); } }
    if (location.hash === '#exemple') loadDemo();
  }
  document.querySelectorAll('input[type=file]').forEach(i => i.addEventListener('change', () => { loadFiles([...i.files]); i.value = ''; }));
  addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
  addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drag'); if (e.dataTransfer.files.length) loadFiles([...e.dataTransfer.files]); });
  $('demo').onclick = loadDemo; $('reset').onclick = reset;
  for (const k of Object.keys(S.tarif.options.base.abonnement.puissance_kVA)) { const o = h('option', '', k + ' kVA', $('kva')); o.value = k; }
  $('kva').value = String(S.kva);
  if (!$('kva').value) { S.kva = 6; $('kva').value = '6'; }
  if (!L.parseHours(S.hcText)) S.hcText = HC_DEFAUT;
  $('hcHours').value = S.hcText;
  $('hcHours').addEventListener('change', () => {
    const v = $('hcHours').value.trim(), ok = !!L.parseHours(v);
    $('hcHours').setAttribute('aria-invalid', String(!ok));
    $('hcError').textContent = ok ? '' : `Plage non comprise, le calcul garde ${S.hcText}. Exemples : 22h30-6h30 ou 1h-7h, 12h-14h.`;
    if (!ok) return;
    S.hcText = v; store.set('hc', v); if (S.raw) { enrich(); render(); }
  });
  $('option').value = S.option;
  $('option').addEventListener('change', () => { S.option = $('option').value; store.set('option', S.option); render(); });
  $('kva').addEventListener('change', () => { S.kva = +$('kva').value; store.set('kva', S.kva); applyPrices(); render(); });
  $('tarifReset').onclick = () => { S.custom = {}; store.del('prices'); applyPrices(); render(); };
  for (const [k, c, per] of TEMPO) { const i = h('input', '', undefined, h('label', '', `${cap(c)} ${per.toUpperCase()} `, $('tempoWrap'))); i.id = 'p_' + k; i.type = 'number'; i.step = '0.0001'; i.min = '0'; }
  applyPrices();
  for (const k of ['hp', 'hc', 'base', ...TEMPO.map(t => t[0])]) {
    const i = $('p_' + k);
    i.addEventListener('change', () => { const v = parseFloat(i.value); if (v > 0) { S.custom[k] = v; store.set('prices', S.custom); } applyPrices(); render(); });
  }
  $('tempForm').addEventListener('submit', async e => {
    e.preventDefault(); const q = $('city').value.trim(), out = $('cities'); out.replaceChildren(); if (q.length < 2) return;
    $('tempStatus').textContent = 'Recherche…';
    try {
      const r = await searchCity(q); $('tempStatus').textContent = r.length ? 'Choisissez votre commune :' : 'Aucune commune trouvée.';
      for (const c of r) { const b = h('button', '', c.name, out); b.type = 'button'; b.onclick = () => { S.city = c; S.temps = null; store.set('city', c); out.replaceChildren(); $('city').value = ''; render(); loadTemps(); }; }
    } catch { $('tempStatus').textContent = 'Recherche impossible, vérifiez votre connexion.'; }
  });
  let w = innerWidth, t; addEventListener('resize', () => { if (innerWidth === w) return; w = innerWidth; clearTimeout(t); t = setTimeout(render, 150); });
  start();
  refreshTarif();
})();
