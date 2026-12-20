/* ==========================================================================
   Hypotheek: rekenkern (geen DOM, geen persoonlijke gegevens).
   Aflossingsschema per maand, overzicht per jaar en fiscale berekening
   (hypotheekrenteaftrek, eigenwoningforfait, voorlopige aanslag).
   De gegevens van de lening zelf staan alleen in de gedeelde database.
   ========================================================================== */
(() => {
  'use strict';

  const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1, 12);
  const monthsBetween = (a, b) => (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());

  /* ---------- fiscale parameters per belastingjaar ----------
     s1:      tarief eerste schijf box 1 (onder AOW-leeftijd)
     max:     maximaal aftrektarief eigen woning (= tarief tweede schijf)
     ewf:     eigenwoningforfait in % van de WOZ-waarde
     ewfCap:  WOZ-grens waarboven het hogere tarief geldt
     villa:   tarief boven die grens
     Bronnen: Belastingdienst; Belastingplan 2027 (aangenomen 15 december 2026). */
  const TAX = {
    2025: { s1: 35.82, max: 37.48, ewf: 0.35, ewfCap: 1310000, villa: 2.35 },
    2026: { s1: 35.75, max: 37.56, ewf: 0.35, ewfCap: 1350000, villa: 2.35 },
    2027: { s1: 35.84, max: 38.02, ewf: 0.35, ewfCap: 1360000, villa: 2.35 },
  };
  const TAX_YEARS = Object.keys(TAX).map(Number).sort((a, b) => a - b);
  const LAST_TAX_YEAR = TAX_YEARS[TAX_YEARS.length - 1];
  /** Parameters voor een jaar; latere jaren gebruiken het laatst bekende jaar (aanname) */
  function taxFor(year) {
    const y = TAX[year] ? year : year > LAST_TAX_YEAR ? LAST_TAX_YEAR : TAX_YEARS[0];
    return { ...TAX[y], year: y, assumed: y !== year };
  }
  /** Wet Hillen: aftrek als het forfait hoger is dan de rente; afbouw van 100% (2018) met 3⅓% per jaar */
  const hillenFactor = (year) => Math.max(0, 1 - (year - 2018) / 30);

  /** Eigenwoningforfait over een heel jaar */
  function forfaitYear(woz, year) {
    const t = taxFor(year);
    if (!(woz > 0)) return 0;
    if (woz <= t.ewfCap) return r2((woz * t.ewf) / 100);
    return r2((t.ewfCap * t.ewf) / 100 + ((woz - t.ewfCap) * t.villa) / 100);
  }

  /* ---------- lening ---------- */
  const DEFAULTS = { type: 'annuiteit', rateAfter: null, wozValues: null, wozGrowth: 0, costs: 0, split: 100, bracketA: 's2', bracketB: 's2' };

  /** WOZ-waarden per peildatumjaar ({ "2025": 300000 }). Oude opslag (één woz + belastingjaar) wordt omgezet. */
  function wozValuesOf(m) {
    const out = {};
    if (m.wozValues && typeof m.wozValues === 'object') {
      for (const [k, v] of Object.entries(m.wozValues)) if (/^\d{4}$/.test(k) && Number(v) > 0) out[k] = Number(v);
    } else if (Number(m.woz) > 0) {
      out[String((Number(m.wozYear) || new Date().getFullYear()) - 1)] = Number(m.woz);
    }
    return out;
  }

  /** Controleert en vult de invoer aan. Geeft { ok, m, errors } */
  function normalize(input) {
    const m = { ...DEFAULTS, ...(input || {}) };
    const errors = [];
    const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
    const num = (v) => (v === null || v === '' || v === undefined ? NaN : Number(v));
    m.amount = num(m.amount); m.rate = num(m.rate); m.rateAfter = num(m.rateAfter);
    if (!(m.amount > 0)) errors.push('Vul het oorspronkelijke bedrag in.');
    if (!isDate(m.start)) errors.push('Vul de passeerdatum in.');
    if (!isDate(m.end)) errors.push('Vul de einddatum van het leningdeel in.');
    if (!(m.rate >= 0 && m.rate < 20)) errors.push('Vul het rentepercentage in.');
    if (isDate(m.start) && isDate(m.end) && m.end <= m.start) errors.push('De einddatum ligt vóór de passeerdatum.');
    if (!isDate(m.fixedUntil)) m.fixedUntil = m.end;
    if (!(m.rateAfter >= 0 && m.rateAfter < 20)) m.rateAfter = m.rate;
    m.split = Math.min(100, Math.max(0, Number(m.split ?? 100)));
    m.wozValues = wozValuesOf(m);
    m.wozGrowth = Number(m.wozGrowth) || 0;
    delete m.woz; delete m.wozYear;
    return { ok: !errors.length, m, errors };
  }

  /** Aflossingsschema per maand.
      Aanname: de rente over een maand wordt in die maand betaald (zoals op de jaaropgave van de bank),
      de eerste maandtermijn begint op de 1e van de maand na het passeren, en de rente over de
      gebroken periode (passeerdatum tot die 1e) wordt bij het passeren betaald (30/360-dagtelling). */
  function schedule(input) {
    const { ok, m } = normalize(input);
    if (!ok) return null;
    const start = parseISO(m.start);
    const first = start.getDate() === 1 ? new Date(start) : addMonths(start, 1);
    const end = parseISO(m.end);
    const N = Math.max(1, monthsBetween(first, end));
    const fixedUntil = parseISO(m.fixedUntil);
    // 30/360: elke maand telt 30 dagen; passeren op de 11e geeft 20 rentedagen tot de 1e
    const days360 = start.getDate() === 1 ? 0 : Math.max(0, 31 - Math.min(30, start.getDate()));
    const broken = r2((m.amount * m.rate) / 100 * (days360 / 360));

    const rows = [];
    let bal = m.amount;
    let pay = null;
    let curRate = null;
    for (let k = 0; k < N; k++) {
      const d = addMonths(first, k);
      const rate = d < fixedUntil ? m.rate : m.rateAfter;
      const r = rate / 100 / 12;
      const left = N - k;
      if (m.type === 'annuiteit' && (pay == null || rate !== curRate)) {
        pay = r > 0 ? (bal * r) / (1 - Math.pow(1 + r, -left)) : bal / left;
        curRate = rate;
      }
      const interest = bal * r;
      let principal = m.type === 'annuiteit' ? pay - interest : m.amount / N;
      if (k === N - 1 || principal > bal) principal = bal;
      bal = Math.max(0, bal - principal);
      rows.push({ k, date: iso(d), year: d.getFullYear(), month: d.getMonth(), rate, interest, principal, payment: interest + principal, balance: bal });
    }
    return { m, rows, broken, first: iso(first), months: N, startYear: start.getFullYear() };
  }

  /** WOZ-waarde voor een belastingjaar: de waarde op 1 januari van het jaar ervoor.
      Ontbreekt die, dan de dichtstbijzijnde bekende waarde, met de aangenomen stijging per jaar.
      Geeft { value, peil, exact, from } */
  function wozInfo(m, year) {
    const vals = wozValuesOf(m);
    const peil = year - 1;
    const g = 1 + (Number(m.wozGrowth) || 0) / 100;
    if (vals[peil]) return { value: vals[peil], peil, exact: true, from: peil };
    const keys = Object.keys(vals).map(Number).sort((a, b) => a - b);
    if (!keys.length) return { value: 0, peil, exact: false, from: null };
    const before = keys.filter((k) => k < peil).pop();
    const from = before ?? keys[0];
    return { value: r2(vals[from] * Math.pow(g, peil - from)), peil, exact: false, from };
  }
  const wozFor = (m, year) => wozInfo(m, year).value;
  /** Aftrektarief van één partner in een jaar */
  const bracketRate = (bracket, year) => (bracket === 's1' ? taxFor(year).s1 : taxFor(year).max);
  /** Gewogen aftrektarief over beide partners, volgens de verdeling */
  const blendedRate = (m, year) => ((m.split / 100) * bracketRate(m.bracketA, year) + (1 - m.split / 100) * bracketRate(m.bracketB, year));

  /** Fiscale berekening voor één jaar, uitgaande van de rente die in dat jaar is betaald */
  function fiscal(m, year, interest, startYear, startIso) {
    const wi = wozInfo(m, year);
    const woz = wi.value;
    let forfait = forfaitYear(woz, year);
    if (year === startYear) {
      // forfait alleen over de dagen dat de woning eigen woning was
      const s = parseISO(startIso);
      const days = Math.round((new Date(year, 11, 31, 12) - s) / 86400000) + 1;
      const inYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
      forfait = r2((forfait * days) / inYear);
    }
    const costs = year === startYear ? Number(m.costs) || 0 : 0;
    const deductible = r2(interest + costs);
    const saldo = r2(forfait - deductible); // negatief = aftrekpost
    const rate = blendedRate(m, year);
    let benefit;
    let hillen = 0;
    if (saldo <= 0) benefit = r2((-saldo * rate) / 100);
    else {
      hillen = r2(saldo * hillenFactor(year));
      benefit = r2((-(saldo - hillen) * rate) / 100);
    }
    return { woz, wozExact: wi.exact, wozFrom: wi.from, forfait, costs, deductible, saldo, hillen, rate, benefit, assumed: taxFor(year).assumed };
  }

  /** Overzicht per kalenderjaar */
  function yearly(input) {
    const s = schedule(input);
    if (!s) return null;
    const { m, rows, broken, startYear } = s;
    const years = [];
    const byYear = new Map();
    for (const row of rows) {
      if (!byYear.has(row.year)) byYear.set(row.year, []);
      byYear.get(row.year).push(row);
    }
    for (const [year, list] of byYear) {
      const interestRegular = list.reduce((a, x) => a + x.interest, 0);
      const interest = r2(interestRegular + (year === startYear ? broken : 0));
      const principal = r2(list.reduce((a, x) => a + x.principal, 0));
      const months = list.length;
      const grossMonthly = r2((interestRegular + principal) / months);
      const f = fiscal(m, year, interest, startYear, m.start);
      years.push({
        year, months, interest, principal,
        balance: r2(list[list.length - 1].balance),
        balanceStart: r2(list[0].balance + list[0].principal),
        rate: list[list.length - 1].rate,
        grossMonthly,
        netMonthly: r2(grossMonthly - f.benefit / months),
        ...f,
      });
    }
    return { ...s, years };
  }

  /** Wat in te vullen bij de voorlopige aanslag voor een jaar, per partner.
      interestYear: het jaar waarvan de betaalde rente wordt opgegeven (standaard hetzelfde jaar).
      Geeft zowel de opgegeven variant (partners) als de werkelijke (actual) terug. */
  function provisional(input, year, names = ['Partner 1', 'Partner 2'], interestYear = year) {
    const y = yearly(input);
    if (!y) return null;
    const row = y.years.find((x) => x.year === year);
    if (!row) return null;
    const src = y.years.find((x) => x.year === interestYear) || row;
    const m = y.m;
    const shares = [m.split / 100, 1 - m.split / 100];
    const brackets = [m.bracketA, m.bracketB];
    // eenmalige kosten horen alleen bij het jaar van passeren; bij een ander jaar telt alleen de rente
    const declared = src.year === row.year ? row.deductible : src.interest;
    const partnersFor = (deductible) => shares.map((sh, i) => {
      const rate = bracketRate(brackets[i], year);
      const interest = r2(deductible * sh);
      const forfait = r2(row.forfait * sh);
      const saldo = r2(forfait - interest);
      const yearBenefit = saldo <= 0 ? r2((-saldo * rate) / 100) : r2((-(saldo - saldo * hillenFactor(year)) * rate) / 100);
      return { name: names[i], share: sh, rate, interest, forfait, saldo, yearBenefit, monthBenefit: r2(yearBenefit / 12) };
    }).filter((p) => p.share > 0);
    const partners = partnersFor(declared);
    const actual = partnersFor(row.deductible);
    const total = (list) => r2(list.reduce((a, p) => a + p.yearBenefit, 0));
    return {
      year, row, interestYear: src.year, declared, partners, actual, tax: taxFor(year),
      declaredYear: total(partners), actualYear: total(actual),
      // > 0: bij de definitieve aanslag nog terug; < 0: terugbetalen
      settle: r2(total(actual) - total(partners)),
    };
  }

  window.Hypotheek = { TAX, taxFor, hillenFactor, forfaitYear, normalize, schedule, yearly, provisional, wozFor, wozInfo, wozValuesOf };
})();
