const test = require('node:test'), assert = require('node:assert');
require('../js/core.js'); const L = globalThis.Linky;
const H = "Date de relevé de l'index,Type d'index,Index Heures pleines (kWh),Index Heures creuses (kWh)\n";
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);

test('index EDF : la conso entre deux relevés va au jour du premier', () => {
  const s = L.buildDaily([L.parse(H + '03/01/2026,x,110,55\n02/01/2026,x,104,52\n01/01/2026,x,100,50')]);
  assert.deepEqual(s.days.get(L.toNum('2026-01-01')), { kwh: 6, gap: 1, hp: 4, hc: 2 });
  assert.equal(s.days.get(L.toNum('2026-01-02')).kwh, 9);
  assert.equal(L.toIso(s.last), '2026-01-02');
});
test('encodage latin-1', () => assert.equal(L.parse(L.decode(Buffer.from(H + '01/01/2026,x,1,2', 'latin1'))).readings.length, 1));
test('changement de compteur le même jour, quel que soit l’ordre', () => {
  for (const mid of ['03/01/2026,x,0,0\n03/01/2026,x,1010,510', '03/01/2026,x,1010,510\n03/01/2026,x,0,0']) {
    const s = L.buildDaily([L.parse(H + '04/01/2026,x,3,2\n' + mid + '\n01/01/2026,x,1000,500')]);
    near(L.range(s, s.first, s.last).kwh, 25); assert.equal(s.warnings.length, 1);
  }
});
test('relevés espacés : moyenne, complétée par les jours mesurés', () => {
  const s = L.buildDaily([L.parse(H + '05/01/2026,x,20,20\n01/01/2026,x,0,0'), L.parse('Date de consommation;Consommation (kWh);Nature\n02/01/2026;19,00;Réelle')]);
  near(s.days.get(L.toNum('2026-01-02')).kwh, 19); near(s.days.get(L.toNum('2026-01-03')).kwh, 7); near(L.range(s, s.first, s.last).kwh, 40);
});
test('doublons et fichiers redondants sans effet', () => {
  const f = L.parse(H + '02/01/2026,x,5,5\n02/01/2026,x,5,5\n01/01/2026,x,0,0');
  near(L.buildDaily([f, f]).days.get(L.toNum('2026-01-01')).kwh, 10);
});
test('EDF 30 min', () => {
  let t = 'Récapitulatif\n\nDate et heure de relève par le distributeur;Puissance atteinte (W);Nature\n05/02/2026;;\n';
  for (let i = 0; i < 48; i++) t += `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}:00;1000;Réelle\n`;
  const f = L.parse(t); near(f.days[0][1], 24); assert.equal(f.hourly.length, 24); near(f.hourly[0][2], 1);
});
test('Enedis quotidien (Wh) et 30 min (W, fin d’intervalle)', () => {
  const d = L.parse('Identifiant PRM;Unite\n123;Wh\nHorodate;Valeur\n2026-01-01T00:00:00+01:00;12345\n2026-01-02T00:00:00+01:00;10000');
  assert.deepEqual(d.days, [['2026-01-01', 12.345], ['2026-01-02', 10]]);
  let t = 'Horodate;Valeur\n';
  for (let i = 1; i <= 48; i++) { const m = i * 30; t += `2026-01-0${m >= 1440 ? 2 : 1}T${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${m % 60 ? '30' : '00'}:00+01:00;2000\n`; }
  const f = L.parse(t); assert.equal(f.days.length, 1); assert.equal(f.days[0][0], '2026-01-01'); near(f.days[0][1], 48);
});
test('fichiers inutilisables refusés', () => {
  assert.throws(() => L.parse('bonjour'), /format non reconnu/); assert.throws(() => L.parse(H), /aucun relevé/);
  assert.throws(() => L.buildDaily([L.parse(H + '01/01/2026,x,1,1')]), /deux relevés/);
});
test('modèle de chauffage retrouvé', () => {
  const pts = []; for (let i = 0; i < 300; i++) { const t = -5 + i / 10; pts.push({ t, kwh: 10 + 3 * Math.max(0, 14 - t) }); }
  const f = L.fitHeating(pts); assert.equal(f.t0, 14); near(f.slope, 3); near(f.base, 10);
});
test('coût et seuil de rentabilité', () => {
  const p = { hp: 0.2142, hc: 0.1589, base: 0.2001 };
  near(L.breakEven(p), 0.25497, 1e-4); near(L.cost({ kwh: 9105, hcShare: 3912 / 9105 }, p).total, 1734, 1);
});
test('la démo est cohérente', () => {
  const s = L.buildDaily([L.parse(L.demo('2026-12-10').csv)]); assert.ok(L.years(s).length >= 3); assert.ok(L.window365(s, s.last));
});
test('tarif selon la puissance', () => {
  require('../js/tarifs.js'); const t = globalThis.TARIF_EDF;
  assert.equal(L.tariff(t, 6).base, t.options.base.prix_kWh_par_puissance[6]); assert.equal(L.tariff(t, 9).base, t.options.base.prix_kWh);
});
test('un jour absent ne masque pas le mois', () => {
  let t = 'Date;Consommation (kWh)\n'; for (let d = 1; d <= 30; d++) t += `${d}/03/2025;10\n`; t += '01/04/2025;20\n';
  const s = L.buildDaily([L.parse(t)]), m = L.months(s)[0];
  assert.equal(m.status, 'ok'); near(m.kwh, 315); assert.equal(s.warnings.length, 1);
});
test('Tempo : chaque couleur a son prix', () => {
  const head = 'Date de relevé;Type;Index Heures Creuses Bleu (kWh);Index Heures Pleines Bleu (kWh);Index Heures Creuses Rouge (kWh);Index Heures Pleines Rouge (kWh)\n';
  const s = L.buildDaily([L.parse(head + '02/01/2026;x;110;205;3;2\n01/01/2026;x;100;200;0;0')]), r = L.range(s, s.first, s.last);
  const c = L.cost(r, L.tariff(globalThis.TARIF_EDF, 9)), t = globalThis.TARIF_EDF.options.tempo.prix_kWh;
  assert.equal(c.kind, 'tempo'); near(c.total, 10 * t.bleu.HC + 5 * t.bleu.HP + 3 * t.rouge.HC + 2 * t.rouge.HP); near(c.colours.rouge.kwh, 5);
});
test('option choisie par l’utilisateur', () => {
  const p = L.tariff(globalThis.TARIF_EDF, 6), r = { kwh: 100, hcShare: 0.4 };
  assert.equal(L.cost(r, p).kind, 'hphc'); const b = L.cost(r, p, 'base'); assert.equal(b.kind, 'base'); near(b.total, 100 * p.base);
  assert.equal(L.cost(r, p, 'tempo').kind, 'hphc'); assert.equal(L.cost({ kwh: 1, hcShare: null }, p, 'hphc').kind, 'base');
});
test('heures creuses et Tempo déduits des mesures horaires', () => {
  assert.deepEqual([...L.parseHours('22h-6h')].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 22, 23]);
  assert.equal(L.parseHours('1h-7h, 12h-14h').size, 8); assert.equal(L.parseHours('n’importe'), null);
  const hourly = []; for (let h = 0; h < 24; h++) hourly.push(['2026-01-02', h, 1]);
  const s = L.enrichFromHourly({ days: new Map([[L.toNum('2026-01-02'), { kwh: 48, gap: 1 }]]), hourly }, L.parseHours('22h-6h'), { '2026-01-01': 'bleu', '2026-01-02': 'rouge' });
  const e = s.days.get(L.toNum('2026-01-02'));
  near(e.hc, 16); near(e.hp, 32); near(e.reg.bleu_hc, 12); near(e.reg.rouge_hc, 4); near(e.reg.rouge_hp, 32);
});
test('les couleurs Tempo reconstituées ne font pas croire à un contrat Tempo', () => {
  const p = L.tariff(globalThis.TARIF_EDF, 6), reg = { bleu_hp: 6, bleu_hc: 4 };
  assert.equal(L.cost({ kwh: 10, hcShare: 0.4, reg, byIndex: true }, p).detected, 'hphc');
  assert.equal(L.cost({ kwh: 10, hcShare: 0.4, reg, tempoByIndex: true }, p).detected, 'tempo');
  const c = L.cost({ kwh: 10, hcShare: 0.4, reg }, p); assert.equal(c.detected, 'hphc'); assert.equal(c.sure, false); assert.ok(c.avail.tempo);
});

// Petit zip construit à la main (deflate) pour simuler un export XLSX Enedis.
function zip(files) {
  const zlib = require('node:zlib'), loc = [], cen = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), d = zlib.deflateRawSync(Buffer.from(text)), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(d.length, 18); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    loc.push(h, n, d); cen.push(c, n); off += 30 + n.length + d.length;
  }
  const e = Buffer.alloc(22), cd = Buffer.concat(cen);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(cen.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cd, e]);
}
test('Enedis XLSX quotidien (kWh), dates en texte ou en n° de série', async () => {
  const s = ['Compte Client', 'Date', 'Valeur (en kWh)', '01/01/2024', 'NA'].map(t => `<si><t>${t}</t></si>`).join('');
  const rows = '<row r="1"><c r="B1" t="s"><v>0</v></c></row><row r="3"><c r="B3" t="s"><v>1</v></c><c r="C3" t="s"><v>2</v></c></row>'
    + '<row r="4"><c r="B4" t="s"><v>3</v></c><c r="C4"><v>16.257</v></c></row>'
    + '<row r="5"><c r="B5" s="1"><v>45293</v></c><c r="C5"><v>22.1</v></c></row>'
    + '<row r="6"><c r="B6" s="1"><v>45294</v></c><c r="C6" t="s"><v>4</v></c></row>';
  const f = await L.parseFile(zip({
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Accueil</t></is></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet2.xml': `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
    'xl/sharedStrings.xml': `<sst>${s}</sst>`,
    'xl/styles.xml': '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
  }));
  assert.deepEqual(f, { kind: 'daily', days: [['2024-01-01', 16.257], ['2024-01-02', 22.1]] });
  await assert.rejects(L.parseFile(zip({ 'xl/worksheets/sheet1.xml': '<worksheet/>' })), /format non reconnu/);
});
