/* ==========================================================================
   Spaar-dashboard
   Statische app (geen build-stap). Alle wijzigingen zijn gebeurtenissen in
   een logboek; de stand wordt daaruit berekend.
   - Met js/config.js ingevuld: logboek gedeeld via Supabase (realtime, met
     inloggen per e-mailcode), lokaal gecachet voor offline gebruik.
   - Zonder config: logboek alleen in deze browser (localStorage).
   ========================================================================== */
(() => {
  'use strict';

  const CFG = window.SPAAR_CONFIG || {};
  // Test-dashboard (?test=1): zelfde app, maar los opgeslagen op dit apparaat en nooit gesynchroniseerd
  const SANDBOX = new URLSearchParams(location.search).get('test') === '1';
  const PAGE = document.body.dataset.page || 'dashboard'; // 'projectie' = aparte pagina met de projectie
  const BASE_NS = 'spaar-dashboard:v2' + (CFG.cacheNamespace ? ':' + CFG.cacheNamespace : '');
  const TEST_NS = BASE_NS + ':test';
  const SEED_KEY = TEST_NS + ':seed';
  const SYNC = !SANDBOX && !!(CFG.supabaseUrl && CFG.supabaseKey);
  const NS = SANDBOX ? TEST_NS : BASE_NS;
  const K = { events: `${NS}:events`, outbox: `${NS}:outbox`, who: `${NS}:who`, members: `${NS}:members`, dismissed: `${NS}:dismissed` };

  /* ---------- helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const fmt0 = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const fmt2 = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const eur = (v) => { v = r2(v); return Number.isInteger(v) ? fmt0.format(v) : fmt2.format(v); };
  const signed = (v) => (v > 0 ? '+ ' : v < 0 ? '− ' : '') + eur(Math.abs(v));
  const pct = (v) => `${Math.round(v + 1e-9)}%`;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  const sum = (arr, f = (x) => x) => r2(arr.reduce((a, x) => a + (Number(f(x)) || 0), 0));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const clone = (o) => JSON.parse(JSON.stringify(o ?? null));

  const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
  const MONTHS_SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  const DAYS = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];

  /** Bedrag uit Nederlandse invoer: "1.200", "1200,50", "€ 75" */
  function parseAmount(str) {
    if (typeof str === 'number') return r2(str);
    let s = String(str || '').replace(/[€\s]/g, '');
    if (!s) return 0;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    const n = parseFloat(s);
    return Number.isFinite(n) ? r2(n) : 0;
  }

  /* ---------- datum (?datum=JJJJ-MM-DD simuleert een datum; alleen zonder sync) ---------- */
  const params = new URLSearchParams(location.search);
  const SIM = (!SYNC || CFG.allowDateSim === true) && /^\d{4}-\d{2}-\d{2}$/.test(params.get('datum') || '');
  function today() {
    if (SIM) return parseISO(params.get('datum'));
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate(), 12);
  }
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function parseISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); }
  const fmtDate = (s, year = false) => { const d = typeof s === 'string' ? parseISO(s) : s; return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}${year ? ' ' + d.getFullYear() : ''}`; };
  const fmtMonth = (d) => `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  const dayDiff = (a, b) => Math.round((b - a) / 86400000);
  const monthKey = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;

  /* ---------- lege sjabloon-stand (bevat bewust geen persoonlijke gegevens) ---------- */
  function lastPassedCreditMonth(day) {
    const t = today();
    let y = t.getFullYear(), m = t.getMonth();
    if (t.getDate() < Math.min(day, new Date(y, m + 1, 0).getDate())) { m--; if (m < 0) { m = 11; y--; } }
    return monthKey(y, m);
  }
  function templateState() {
    return {
      version: 2,
      createdAt: iso(today()),
      settings: { monthlyAmount: 500, creditDay: 25, minInvest: 0, people: ['Persoon 1', 'Persoon 2'], good: 90, warn: 50 },
      unallocated: 0,
      lastCreditMonth: lastPassedCreditMonth(25),
      accounts: [
        { id: 'belegging', name: 'Beleggingsrekening', emoji: '📈', kind: 'invest', balance: 0, target: 10000, targetType: 'goal', monthly: 0, priority: 0, slot: 1, note: '' },
        { id: 'spaar', name: 'Spaarrekening (vrij)', emoji: '🏦', kind: 'savings', balance: 0, target: null, targetType: 'none', monthly: 0, priority: 99, slot: 7, note: '' },
      ],
      pending: [],
      todos: [],
      rules: [],
      log: [{ id: 'start', ts: new Date().toISOString(), date: iso(today()), who: 'Samen', type: 'start', title: 'Beginstand', note: '', deltas: {}, unalloc: 0 }],
    };
  }
  function normalize(s) {
    const t = templateState();
    s = { ...t, ...(s || {}), settings: { ...t.settings, ...((s && s.settings) || {}) } };
    for (const k of ['accounts', 'pending', 'todos', 'rules', 'log']) if (!Array.isArray(s[k])) s[k] = t[k];
    delete s.snapshots; delete s.who;
    if (!s.accounts.some((a) => a.kind === 'invest')) s.accounts.unshift(t.accounts[0]);
    if (!s.lastCreditMonth) s.lastCreditMonth = lastPassedCreditMonth(s.settings.creditDay);
    s.pending = s.pending.map(normalizePending).filter(Boolean);
    return s;
  }

  /* ---------- geplande overboekingen ---------- */
  const UN = '__un'; // bestemming "Te verdelen"
  const SOURCE_KINDS = ['Salaris', 'Bonus', 'Vakantiegeld', '13e maand', 'Teruggaaf Belastingdienst', 'Verkoop / uitbetaling', 'Overig'];
  /** Planning in vaste vorm: bron (extern of rekening) + één of meer bestemmingen.
      Oude planningen (from/to/amount) worden omgezet. amount/from/to blijven als afgeleide velden bestaan. */
  function normalizePending(p) {
    if (!p) return null;
    const q = { ...p };
    let splits = Array.isArray(q.splits) && q.splits.length ? q.splits : [{ to: q.to || UN, amount: q.amount }];
    splits = splits.map((x) => ({ to: x.to || UN, amount: r2(x.amount) }));
    if (splits.length > 1) splits = splits.filter((x) => x.amount > 0);
    q.splits = splits;
    if (!q.source) q.source = q.from ? { type: 'account', id: q.from } : { type: 'extern', kind: 'Overig' };
    q.from = q.source.type === 'account' ? q.source.id : null;
    q.amount = sum(q.splits, (x) => x.amount);
    q.to = q.splits[0]?.to || UN;
    q.repeat = REPEATS[q.repeat] && q.date ? q.repeat : null;
    q.until = q.repeat && q.until ? q.until : null;
    q.anchorDay = q.repeat ? (q.anchorDay || Number(q.date.slice(8, 10))) : null;
    return q;
  }

  /** Terugkerende planningen: interval in maanden */
  const REPEATS = { month: { m: 1, label: 'Elke maand' }, quarter: { m: 3, label: 'Elk kwartaal' }, halfyear: { m: 6, label: 'Elk half jaar' }, year: { m: 12, label: 'Elk jaar' } };
  /** Volgende datum na p.date; dag blijft gelijk aan de eerste keer (31 jan → 28 feb → 31 mrt). null als 'tot en met' voorbij is. */
  function nextOccurrence(p) {
    if (!p.repeat || !p.date) return null;
    const [y, m] = p.date.split('-').map(Number);
    const n = new Date(y, m - 1 + REPEATS[p.repeat].m, 1, 12);
    const dim = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate();
    n.setDate(Math.min(p.anchorDay || 1, dim));
    const next = iso(n);
    return p.until && next > p.until ? null : next;
  }
  /** Gemiddeld bedrag per maand dat terugkerende planningen naar een rekening brengen */
  const recurringPerMonth = (id) => sum(state.pending.filter((p) => p.repeat), (p) =>
    (sum(p.splits.filter((x) => x.to === id), (x) => x.amount) - (p.from === id ? p.amount : 0)) / REPEATS[p.repeat].m);
  const repeatText = (p) => (p.repeat ? `${REPEATS[p.repeat].label}${p.until ? ` t/m ${fmtDate(p.until)}` : ''}` : '');

  /* ==========================================================================
     Logboek: elke wijziging is een gebeurtenis; de stand = alle gebeurtenissen
     op volgorde toegepast. Alleen toevoegen, nooit wijzigen of verwijderen.
     ========================================================================== */
  let events = [];          // { id, type, payload, seq, created_at, created_by }
  let outbox = [];          // ids die nog naar de server moeten
  let state = normalize(templateState());
  let hasData = false;      // is er een beginstand (reset) in het logboek?
  let lastResetId = 'none';

  const byOrder = (a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || String(a.created_at).localeCompare(String(b.created_at));

  function applyEntry(s, e, sign) {
    for (const [id, v] of Object.entries(e.deltas || {})) {
      const a = s.accounts.find((x) => x.id === id);
      if (a) a.balance = r2(a.balance + sign * v);
    }
    s.unallocated = r2(s.unallocated + sign * (e.unalloc || 0));
  }

  function reduce(s, ev) {
    const p = clone(ev.payload || {});
    switch (ev.type) {
      case 'reset':
        return normalize(p.state);
      case 'booking': {
        const e = p.entry;
        if (!e || s.log.some((x) => x.id === e.id)) return s;
        applyEntry(s, e, 1);
        s.log.unshift(e);
        if (e.pendingRestore) {
          const i = s.pending.findIndex((x) => x.id === e.pendingRestore.id);
          if (i >= 0 && e.pendingNext) s.pending[i] = normalizePending({ ...s.pending[i], date: e.pendingNext });
          else if (i >= 0) s.pending.splice(i, 1);
        }
        if (e.type === 'credit' && e.month && (!s.lastCreditMonth || e.month > s.lastCreditMonth)) s.lastCreditMonth = e.month;
        return s;
      }
      case 'undo': {
        const e = s.log.find((x) => x.id === p.id);
        if (!e || e.undone || e.type === 'start') return s;
        applyEntry(s, e, -1);
        e.undone = true;
        e.undoneBy = p.who || '';
        if (e.pendingRestore) {
          const i = s.pending.findIndex((x) => x.id === e.pendingRestore.id);
          if (i < 0) s.pending.push(normalizePending(e.pendingRestore));
          else if (e.pendingNext) s.pending[i] = normalizePending({ ...s.pending[i], date: e.pendingRestore.date });
        }
        return s;
      }
      case 'pending.add': if (p.item && !s.pending.some((x) => x.id === p.item.id)) s.pending.push(normalizePending(p.item)); return s;
      case 'pending.update': {
        const i = s.pending.findIndex((x) => x.id === p.item?.id);
        if (i >= 0) s.pending[i] = normalizePending({ ...p.item, prevAmount: null });
        return s;
      }
      case 'pending.remove': s.pending = s.pending.filter((x) => x.id !== p.id); return s;
      case 'pending.amount': {
        const i = s.pending.findIndex((x) => x.id === p.id);
        if (i < 0) return s;
        const it = s.pending[i];
        const target = r2(p.amount);
        // nieuw totaal naar rato over de bestemmingen verdelen; afrondingsverschil bij de laatste
        if (it.splits.length === 1 || !it.amount) it.splits = [{ to: it.splits[0].to, amount: target }];
        else {
          let rest = target;
          it.splits = it.splits.map((x, k, arr) => {
            const v = k === arr.length - 1 ? r2(rest) : r2((x.amount / it.amount) * target);
            rest = r2(rest - v);
            return { to: x.to, amount: v };
          });
        }
        s.pending[i] = normalizePending({ ...it, prevAmount: p.prev == null ? null : r2(p.prev), changedBy: p.who || '', changedAt: p.date || '' });
        return s;
      }
      case 'history': if (p.history) s.history = p.history; return s; // geschiedenis uit het bankoverzicht (vervangt een eerdere)
      case 'todo.add': if (p.item) s.todos.push(p.item); return s;
      case 'todo.set': { const t = s.todos.find((x) => x.id === p.id); if (t) t.done = !!p.done; return s; }
      case 'todo.remove': s.todos = s.todos.filter((x) => x.id !== p.id); return s;
      case 'config': {
        if (p.settings) s.settings = { ...s.settings, ...p.settings };
        if (Array.isArray(p.rules)) s.rules = p.rules;
        for (const m of p.accounts || []) {
          const a = s.accounts.find((x) => x.id === m.id);
          if (!a) continue;
          const { id, balance, kind, slot, ...meta } = m; // saldo en soort nooit via config
          Object.assign(a, meta);
        }
        return s;
      }
      case 'account.add':
        if (p.account && !s.accounts.some((a) => a.id === p.account.id)) s.accounts.push({ ...p.account, balance: 0 });
        return s;
      case 'account.remove': {
        const a = s.accounts.find((x) => x.id === p.id);
        if (a && a.kind === 'pot' && !a.balance) {
          s.accounts = s.accounts.filter((x) => x.id !== p.id);
          s.pending = s.pending.filter((x) => x.from !== p.id && !x.splits.some((d) => d.to === p.id));
        }
        return s;
      }
      default:
        return s;
    }
  }

  function rebuild() {
    events.sort(byOrder);
    let s = normalize(templateState());
    hasData = false;
    lastResetId = 'none';
    for (const ev of events) {
      if (ev.type === 'reset') { hasData = true; lastResetId = ev.id; }
      s = reduce(s, ev);
    }
    state = s;
  }

  function persistLocal() {
    try {
      localStorage.setItem(K.events, JSON.stringify(events));
      localStorage.setItem(K.outbox, JSON.stringify(outbox));
    } catch (e) { console.warn('Lokaal opslaan mislukt', e); }
  }
  function loadLocal() {
    try {
      events = JSON.parse(localStorage.getItem(K.events) || '[]');
      outbox = JSON.parse(localStorage.getItem(K.outbox) || '[]');
    } catch { events = []; outbox = []; }
  }

  /** Nieuwe gebeurtenis: direct lokaal toepassen, daarna (bij sync) naar de server */
  function dispatch(type, payload, id = uid()) {
    if (events.some((e) => e.id === id)) return null;
    const ev = { id, type, payload: clone(payload), seq: null, created_at: new Date().toISOString(), created_by: me.email };
    events.push(ev);
    if (SYNC) outbox.push(id);
    rebuild();
    persistLocal();
    flush();
    return ev;
  }

  /* ---------- wie ---------- */
  const me = { email: null, name: null };
  let members = [];
  let localWho = localStorage.getItem(K.who) || '';
  const people = () => (SYNC && members.length ? members.map((m) => m.name || m.email) : state.settings.people);
  const currentName = () => (SYNC ? me.name || 'Onbekend' : people().includes(localWho) ? localWho : people()[0]);
  const nameOf = (email) => members.find((m) => m.email.toLowerCase() === String(email || '').toLowerCase())?.name || email || 'Iemand';

  /* ---------- domein ---------- */
  const acc = (id) => state.accounts.find((a) => a.id === id);
  const investAcc = () => state.accounts.find((a) => a.kind === 'invest');
  const pots = () => state.accounts.filter((a) => a.kind === 'pot').sort((a, b) => a.priority - b.priority);
  const ordered = () => [
    ...state.accounts.filter((a) => a.kind === 'invest'),
    ...pots(),
    ...state.accounts.filter((a) => a.kind === 'savings'),
  ];
  const color = (a) => (a && a.slot >= 1 && a.slot <= 8 ? `var(--series-${a.slot})` : 'var(--series-other)');
  const hasTarget = (a) => a.targetType !== 'none' && Number(a.target) > 0;

  function totals() {
    const inv = sum(state.accounts.filter((a) => a.kind === 'invest'), (a) => a.balance);
    const potSum = sum(pots(), (a) => a.balance);
    const sav = sum(state.accounts.filter((a) => a.kind === 'savings'), (a) => a.balance);
    return { inv, pots: potSum, sav, un: state.unallocated, all: r2(inv + potSum + sav + state.unallocated) };
  }

  /** Effect van geplande overboekingen op een rekening (fictieve stand) */
  const pendingFor = (id) => sum(state.pending.filter((p) => !p.repeat), (p) => sum(p.splits.filter((x) => x.to === id), (x) => x.amount) - (p.from === id ? p.amount : 0));
  const destName = (id) => (id === UN ? 'Te verdelen' : acc(id)?.name || 'onbekend');
  const sourceLabel = (p) => (p.source?.type === 'account' ? acc(p.source.id)?.name || 'onbekend' : `Van buiten (${p.source?.kind || 'Overig'})`);
  const splitsText = (p) => p.splits.map((x) => `${eur(x.amount)} naar ${destName(x.to)}`).join(', ');
  const snoozeKey = (id) => `${NS}:snooze:${id}`;

  function creditDate(y, m) {
    const dim = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, Math.min(state.settings.creditDay, dim), 12);
  }
  function nextCreditDate() {
    const t = today();
    const d = creditDate(t.getFullYear(), t.getMonth());
    return d > t ? d : creditDate(t.getFullYear(), t.getMonth() + 1);
  }
  function periodStart() {
    const t = today();
    const d = creditDate(t.getFullYear(), t.getMonth());
    return d <= t ? d : creditDate(t.getFullYear(), t.getMonth() - 1);
  }
  /** Boekingen op een rekening sinds de laatste maandinleg, zonder correcties en teruggedraaide boekingen */
  function periodMoves(id) {
    const from = iso(periodStart());
    return state.log.filter((e) => !e.undone && e.date >= from && e.type !== 'correct').map((e) => e.deltas?.[id] || 0);
  }
  /** Inleg op een rekening sinds de laatste maandinleg (alleen stortingen, geen waardeverandering) */
  const addedThisPeriod = (id) => sum(periodMoves(id), (d) => Math.max(0, d));
  /** Opnames en overboekingen van een rekening sinds de laatste maandinleg (positief bedrag) */
  const removedThisPeriod = (id) => sum(periodMoves(id), (d) => Math.max(0, -d));
  /** Stand van een rekening vlak voor de laatste maandinleg (eind van de dag ervoor) */
  const startOfPeriodBalance = (id) => balanceAt(id, dayBefore(iso(periodStart())));
  /** Totaal gespaard & belegd (incl. te verdelen) vlak voor de laatste maandinleg */
  function startOfPeriodTotal() {
    const d = dayBefore(iso(periodStart()));
    const un = state.unallocated - sum(state.log.filter((e) => !e.undone && e.date > d), (e) => e.unalloc || 0);
    return r2(sum(state.accounts, (a) => balanceAt(a.id, d)) + un);
  }
  /** Label en uitleg bij de beginstand. Begint het logboek later dan de periode, dan is het
      de beginstand van het logboek: de stand op de echte startdatum is dan niet bekend. */
  function startOfPeriodInfo() {
    const from = iso(periodStart());
    const first = firstLogDate();
    return first > from
      ? { label: `Beginstand (${fmtDate(first)})`, tip: `Het logboek begint op ${fmtDate(first)}; de stand van ${fmtDate(from)} is niet bekend` }
      : { label: 'Stand begin periode', tip: `Stand vlak voor de maandinleg van ${fmtDate(from)}` };
  }

  function status(a) {
    const s = state.settings;
    if (!hasTarget(a)) return { key: 'neutral', icon: '∞', label: a.kind === 'savings' ? 'Vrije buffer' : 'Geen dak', p: null };
    const p = (a.balance / a.target) * 100;
    if (a.targetType === 'min') {
      if (p >= 100) return { key: 'good', icon: '✓', label: 'Minimum gehaald', p };
      if (p >= s.warn) return { key: 'warning', icon: '!', label: 'Onder minimum', p };
      return { key: 'critical', icon: '✕', label: 'Ver onder minimum', p };
    }
    if (a.targetType === 'goal') {
      if (p >= 100) return { key: 'good', icon: '✓', label: 'Doel bereikt', p };
      if (p >= s.good) return { key: 'good', icon: '✓', label: 'Bijna bereikt', p };
      if (p >= s.warn) return { key: 'warning', icon: '!', label: 'Onderweg', p };
      return { key: 'critical', icon: '✕', label: 'Nog ver weg', p };
    }
    if (a.targetType === 'max') {
      if (p >= 100) return { key: 'good', icon: '✓', label: 'Maximum bereikt', p };
      if (p >= s.good) return { key: 'good', icon: '✓', label: 'Bijna op maximum', p };
      if (p >= s.warn) return { key: 'warning', icon: '!', label: 'Halverwege', p };
      return { key: 'critical', icon: '✕', label: 'In opbouw', p };
    }
    // cap
    if (p >= 100) return { key: 'good', icon: '✓', label: 'Vol', p };
    if (p >= s.good) return { key: 'good', icon: '✓', label: 'Bijna vol', p };
    if (p >= s.warn) return { key: 'warning', icon: '!', label: 'Aanvullen', p };
    return { key: 'critical', icon: '✕', label: 'Achter', p };
  }
  const pill = (st) => `<span class="pill ${st.key}"><span class="ico" aria-hidden="true">${st.icon}</span>${esc(st.label)}</span>`;
  const targetLabel = (a) => ({
    goal: `Doel ${eur(a.target)}`, cap: `Dak ${eur(a.target)}`, min: `Minimaal ${eur(a.target)}`, max: `Maximaal ${eur(a.target)}`,
  }[a.targetType] || (a.kind === 'savings' ? 'Vrij beschikbaar' : 'Zonder doelbedrag'));

  /* ---------- boekingen ---------- */
  function record(e, id) {
    e.id = id || uid();
    e.ts = new Date().toISOString();
    e.date = e.date || iso(today());
    e.who = e.who || currentName();
    e.deltas = e.deltas || {};
    e.unalloc = r2(e.unalloc || 0);
    return dispatch('booking', { entry: e }, e.id) ? e : null;
  }
  function undo(id) {
    const e = state.log.find((x) => x.id === id);
    if (!e || e.undone || e.type === 'start') return;
    dispatch('undo', { id, who: currentName() });
    render();
    toast('Boeking teruggedraaid');
  }

  /** Elke maand op de ingestelde dag: maandbedrag erbij in "te verdelen".
      Id per maand → kan maar één keer geboekt worden, ook als beide apparaten het tegelijk doen. */
  let freshCredits = [];
  function processCredits() {
    if (!hasData || !state.lastCreditMonth) return;
    let [y, m] = state.lastCreditMonth.split('-').map(Number);
    m -= 1;
    const t = today();
    for (let i = 0; i < 60; i++) {
      m++;
      if (m > 11) { m = 0; y++; }
      const d = creditDate(y, m);
      if (d > t) break;
      const month = monthKey(y, m);
      const e = record({
        type: 'credit', month, date: iso(d), who: 'Automatisch', title: `Maandinleg ${MONTHS[m]}`,
        note: `Op de spaarrekening binnengekomen (${state.settings.creditDay}e van de maand).`, unalloc: state.settings.monthlyAmount,
      }, `credit-${month}-${lastResetId}`);
      if (e) freshCredits.push(e);
    }
  }

  /* ==========================================================================
     Synchronisatie (Supabase)
     ========================================================================== */
  let sb = null;
  let syncState = SYNC ? 'busy' : 'local';
  let flushRun = null;      // lopende verzendronde; wie wil wachten, wacht op dezelfde ronde
  let channel = null;

  function setSync(s) { syncState = s; renderSyncPill(); }

  /** Verstuurt de wachtrij. Haalt een id pas uit de wachtrij als díe gebeurtenis verstuurd is
      (pull() kan de wachtrij tussendoor vervangen; daarom nooit 'de eerste' weghalen). */
  function flush() {
    if (!SYNC || !sb || !me.email) { renderSyncPill(); return Promise.resolve(); }
    if (flushRun) return flushRun;
    if (!outbox.length) { renderSyncPill(); return Promise.resolve(); }
    flushRun = (async () => {
      setSync('busy');
      try {
        while (outbox.length) {
          const id = outbox[0];
          const ev = events.find((e) => e.id === id);
          if (ev) {
            const { error } = await sb.from('events').upsert({ id: ev.id, type: ev.type, payload: ev.payload }, { onConflict: 'id', ignoreDuplicates: true });
            if (error) throw error;
          }
          outbox = outbox.filter((x) => x !== id);
          persistLocal();
        }
        setSync('ok');
      } catch (e) {
        console.warn('Synchroniseren mislukt', e);
        setSync('offline');
      }
    })().finally(() => { flushRun = null; });
    return flushRun;
  }

  async function pull() {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('events').select('id,type,payload,seq,created_at,created_by').order('seq').range(from, from + 999);
      if (error) throw error;
      all.push(...data);
      if (data.length < 1000) break;
    }
    const waiting = events.filter((e) => outbox.includes(e.id) && !all.some((x) => x.id === e.id));
    events = [...all, ...waiting];
    outbox = outbox.filter((id) => !all.some((x) => x.id === id));
    rebuild();
    persistLocal();
  }

  function describe(ev) {
    const p = ev.payload || {};
    switch (ev.type) {
      case 'booking': {
        const e = p.entry || {};
        const amt = sum(Object.values(e.deltas || {}).filter((v) => v > 0)) || Math.abs(e.unalloc || 0);
        return `${e.title}${amt ? ` (${eur(amt)})` : ''}`;
      }
      case 'undo': return 'heeft een boeking teruggedraaid';
      case 'reset': return 'heeft de stand vervangen';
      case 'config': return 'heeft instellingen gewijzigd';
      default: return ev.type.startsWith('todo') ? 'heeft actiepunten bijgewerkt' : ev.type.startsWith('pending') ? 'heeft een planning bijgewerkt' : 'heeft iets gewijzigd';
    }
  }

  function onRemote(row) {
    const ex = events.find((e) => e.id === row.id);
    if (ex) { Object.assign(ex, row); outbox = outbox.filter((id) => id !== row.id); rebuild(); persistLocal(); renderSyncPill(); return; }
    events.push(row);
    rebuild();
    persistLocal();
    render();
    if ($('#dlg-distribute')?.open) updateDist(false);
    if ($('#dlg-settings')?.open) { renderSettingsPending(); if (!$$('[data-ov-input]').some((i) => i.value)) renderOverrides(); }
    const mine = String(row.created_by || '').toLowerCase() === me.email;
    const isCredit = row.type === 'booking' && row.payload?.entry?.type === 'credit';
    if (isCredit && !freshCredits.some((e) => e.id === row.id)) { freshCredits.push(row.payload.entry); renderBanner(); }
    if (!mine && !isCredit) toast(`${nameOf(row.created_by)}: ${describe(row)}`);
  }

  function subscribe() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel('events-feed')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events' }, (msg) => onRemote(msg.new))
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') catchUp();
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setSync('offline');
      });
  }

  async function catchUp() {
    if (!SYNC || !sb || !me.email) { processCredits(); render(); return; }
    try {
      await flush();
      await pull();
      setSync(outbox.length ? 'offline' : 'ok');
    } catch (e) { setSync('offline'); }
    processCredits();
    render();
  }

  async function startSync() {
    if (!window.supabase) { showLogin('De synchronisatie-bibliotheek kon niet laden. Controleer je internetverbinding.'); return; }
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    sb.auth.onAuthStateChange((evt, session) => {
      if (evt === 'SIGNED_OUT') { me.email = null; showLogin(); }
      else if (evt === 'SIGNED_IN' && session && !me.email) setTimeout(() => afterLogin(session), 0);
    });
    const { data } = await sb.auth.getSession();
    if (data.session) await afterLogin(data.session);
    else showLogin();
  }

  async function afterLogin(session) {
    if (me.email) return;
    me.email = String(session.user.email || '').toLowerCase();
    hideLogin();
    setSync('busy');
    try {
      const { data, error } = await sb.from('members').select('email,name');
      if (error) throw error;
      members = data || [];
      localStorage.setItem(K.members, JSON.stringify(members));
    } catch (e) {
      members = JSON.parse(localStorage.getItem(K.members) || '[]');
    }
    const m = members.find((x) => x.email.toLowerCase() === me.email);
    if (!m && members.length === 0 && !navigator.onLine) { me.name = me.email; }
    else if (!m) {
      const mail = me.email;
      me.email = null;
      await sb.auth.signOut();
      showLogin(`${mail} heeft geen toegang tot dit dashboard.`);
      return;
    } else me.name = m.name || me.email;
    render();
    subscribe();
    await catchUp();
  }

  async function logout() {
    if (!sb) return;
    if (outbox.length && !confirm(`Er ${outbox.length === 1 ? 'staat nog 1 wijziging' : `staan nog ${outbox.length} wijzigingen`} klaar die niet zijn verstuurd. Toch uitloggen?`)) return;
    if (channel) sb.removeChannel(channel);
    await sb.auth.signOut();
    events = []; outbox = []; members = [];
    [K.events, K.outbox, K.members].forEach((k) => localStorage.removeItem(k));
    clearSandbox();
    rebuild();
    $$('dialog[open]').forEach((d) => d.close());
  }

  /* ---------- inlogscherm ---------- */
  let loginEmail = '';
  function showLogin(msg = '') {
    const el = $('#login');
    el.hidden = false;
    document.body.classList.add('locked');
    $('.wrap').inert = true;
    el.innerHTML = `
      <div class="login-card">
        <div class="brand-logo" aria-hidden="true">🐷</div>
        <h1>Ons spaar-dashboard</h1>
        ${msg ? `<p class="hint err">${esc(msg)}</p>` : '<p class="hint">Log in met je e-mailadres. Je krijgt een code van 6 cijfers per mail.</p>'}
        <form id="login-email">
          <label class="lbl" for="login-email-input">E-mailadres</label>
          <input class="input" id="login-email-input" type="email" autocomplete="email" required value="${esc(loginEmail)}">
          <button class="btn btn-primary btn-lg" type="submit">Stuur inlogcode</button>
        </form>
        <form id="login-code" hidden>
          <label class="lbl" for="login-code-input">Code uit de mail</label>
          <input class="input code" id="login-code-input" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" maxlength="10" required>
          <button class="btn btn-primary btn-lg" type="submit">Inloggen</button>
          <button class="btn btn-ghost btn-sm" type="button" id="login-back">Ander e-mailadres</button>
        </form>
        <p class="hint" id="login-msg" aria-live="polite"></p>
        <a class="hint" href="uitleg.html" style="color:var(--accent)">❓ Hoe werkt het?</a>
      </div>`;
    const msgEl = $('#login-msg');
    $('#login-email').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      loginEmail = $('#login-email-input').value.trim().toLowerCase();
      const btn = $('#login-email button');
      btn.disabled = true; msgEl.textContent = 'Bezig…';
      const { error } = await sb.auth.signInWithOtp({ email: loginEmail, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
      btn.disabled = false;
      if (error) {
        msgEl.textContent = /signup|not allowed|not found/i.test(error.message) ? 'Dit e-mailadres heeft geen toegang.' : `Versturen mislukt: ${error.message}`;
        return;
      }
      $('#login-email').hidden = true;
      $('#login-code').hidden = false;
      msgEl.textContent = `Code verstuurd naar ${loginEmail}. Kijk ook in je spam.`;
      $('#login-code-input').focus();
    });
    $('#login-code').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = $('#login-code button[type="submit"]');
      btn.disabled = true; msgEl.textContent = 'Controleren…';
      const { data, error } = await sb.auth.verifyOtp({ email: loginEmail, token: $('#login-code-input').value.trim(), type: 'email' });
      btn.disabled = false;
      if (error) { msgEl.textContent = 'Deze code klopt niet of is verlopen.'; return; }
      if (data.session) afterLogin(data.session);
    });
    $('#login-back').addEventListener('click', () => { $('#login-code').hidden = true; $('#login-email').hidden = false; msgEl.textContent = ''; });
  }
  function hideLogin() {
    $('#login').hidden = true;
    document.body.classList.remove('locked');
    $('.wrap').inert = false;
  }

  /** Voorstel volgens de afspraken: potjes op prioriteit → rest belegging.
      (De vaste inleg op de beleggingsrekening komt niet uit het maandbedrag.) */
  function suggest(avail) {
    const d = {};
    const give = (id, amt) => {
      amt = r2(Math.max(0, Math.min(avail, amt)));
      if (amt <= 0) return;
      d[id] = r2((d[id] || 0) + amt);
      avail = r2(avail - amt);
    };
    const inv = investAcc();
    for (const p of pots()) {
      const already = addedThisPeriod(p.id);
      if (hasTarget(p)) {
        const need = Math.max(0, p.target - p.balance);
        give(p.id, p.monthly > 0 ? Math.min(need, Math.max(0, p.monthly - already)) : need);
      } else if (p.monthly > 0) {
        give(p.id, p.monthly - already);
      }
    }
    give(inv.id, avail);
    return d;
  }

  /* ==========================================================================
     Rendering
     ========================================================================== */
  function render() {
    if (PAGE === 'projectie') { renderHeader(); renderProjection(); return; }
    if (PAGE === 'hypotheek') { renderHeader(); renderMortgage(); return; }
    renderHeader();
    renderBanner();
    renderInbox();
    renderStats();
    renderInvest();
    renderStatusLegend();
    renderPots();
    renderAlloc();
    renderTrend();
    renderPending();
    renderTodos();
    renderRules();
    renderHistory();
    renderMobileBar();
  }

  function renderHeader() {
    const t = today();
    const sim = SIM ? ' · <b>gesimuleerde datum</b>' : '';
    $('#today').innerHTML = `${DAYS[t.getDay()]} ${t.getDate()} ${MONTHS[t.getMonth()]} ${t.getFullYear()}${sim}`;
    const whoEl = $('#who');
    if (SYNC) {
      whoEl.classList.add('is-sync');
      whoEl.innerHTML = `<span class="me" title="${esc(me.email || '')}">👤 ${esc(me.name || '—')}</span><span id="sync"></span>`;
    } else {
      const cur = currentName();
      whoEl.innerHTML = people().map((p) =>
        `<button type="button" data-action="set-who" data-who="${esc(p)}" aria-pressed="${cur === p}">${esc(p)}</button>`).join('');
    }
    renderSyncPill();
    const foot = $('#foot');
    if (foot) foot.innerHTML = SANDBOX
      ? '🧪 Test-dashboard: alles is fictief en staat alleen op dit apparaat. Het echte dashboard en je partner merken hier niets van.'
      : SYNC
        ? 'Gedeeld via Supabase (EU): wijzigingen zijn direct zichtbaar op al jullie apparaten. Op dit apparaat staat een kopie voor offline gebruik.'
        : 'Gegevens worden alleen in deze browser bewaard. Gebruik <b>Instellingen → Back-up</b> om de stand te exporteren of op een ander apparaat te importeren.';
  }

  /* ---------- test-dashboard ---------- */
  function clearSandbox() {
    Object.keys(localStorage).filter((k) => k.startsWith(TEST_NS)).forEach((k) => localStorage.removeItem(k));
  }
  /** Vanuit het echte dashboard: kopie van de huidige stand klaarzetten en het test-dashboard openen */
  function openSandbox() {
    let previous = [];
    try { previous = JSON.parse(localStorage.getItem(`${TEST_NS}:events`) || '[]'); } catch { previous = []; }
    if (previous.length > 1 && confirm('Je hebt al eerder getest. Opnieuw beginnen met de stand van nu?\n\nOK = opnieuw beginnen\nAnnuleren = verder met je vorige test')) {
      [`${TEST_NS}:events`, `${TEST_NS}:outbox`, `${TEST_NS}:dismissed`].forEach((k) => localStorage.removeItem(k));
    }
    try { localStorage.setItem(SEED_KEY, JSON.stringify(state)); } catch (e) { console.warn(e); }
    location.href = `${location.pathname}?test=1`;
  }
  /** In het test-dashboard: opnieuw beginnen met de laatst gekopieerde echte stand */
  function restartSandbox() {
    if (!confirm('Opnieuw beginnen? Alles wat je in het test-dashboard hebt gedaan, wordt gewist. Je begint weer met een kopie van de echte stand.')) return;
    events = []; outbox = [];
    let seed = null;
    try { seed = JSON.parse(localStorage.getItem(SEED_KEY) || 'null'); } catch { seed = null; }
    localStorage.removeItem(K.dismissed);
    dispatch('reset', { state: seed ? normalize(seed) : normalize(templateState()) }, 'test-start');
    $$('dialog[open]').forEach((d) => d.close());
    processCredits();
    render();
    toast('Test-dashboard opnieuw begonnen');
  }
  function sandboxUrl(datum) {
    const p = new URLSearchParams({ test: '1' });
    if (datum) p.set('datum', datum);
    return `${location.pathname}?${p}`;
  }

  function renderSyncPill() {
    const el = $('#sync');
    if (!el) return;
    const n = outbox.length;
    const map = {
      ok: ['ok', 'Gesynchroniseerd'],
      busy: ['busy', 'Bijwerken…'],
      offline: ['off', n ? `Offline · ${n} wacht${n === 1 ? '' : 'en'}` : 'Offline'],
      local: ['off', 'Alleen dit apparaat'],
    };
    const [cls, label] = map[syncState] || map.ok;
    el.className = `sync-pill ${cls}`;
    el.innerHTML = `<span class="d" aria-hidden="true"></span>${esc(label)}`;
  }

  function renderBanner() {
    const out = [];
    if (SANDBOX) {
      const d = SIM ? iso(today()) : '';
      out.push(`<div class="banner sandbox-banner">
        <span style="font-size:22px" aria-hidden="true">🧪</span>
        <div class="grow"><b>Test-dashboard</b> · Alles hier is fictief. Het echte dashboard verandert niet en je partner ziet hier niets van.</div>
        <label class="sim-date"><span>Doe alsof het is:</span><input class="input" type="date" id="sandbox-date" value="${d}" aria-label="Gesimuleerde datum"></label>
        <button class="btn btn-sm" data-action="sandbox-restart">↺ Opnieuw beginnen</button>
        <button class="btn btn-primary btn-sm" data-action="leave-sandbox">← Echt dashboard</button>
      </div>`);
    }
    if (SYNC && me.email && !hasData && syncState === 'ok') {
      out.push(`<div class="banner"><span style="font-size:22px">🗂️</span><div class="grow"><b>De database is nog leeg.</b> Voer het beginstand-script uit in Supabase, importeer een back-up, of begin met een lege stand.</div>
        <label class="btn btn-sm" for="file-import">Back-up importeren</label>
        <button class="btn btn-primary btn-sm" data-action="init-empty">Lege stand</button></div>`);
    }
    const since = iso(periodStart());
    const recent = state.log.filter((e) => e.type === 'credit' && !e.undone && e.date >= since);
    const dismissed = localStorage.getItem(K.dismissed) || '';
    if (recent.length && state.unallocated > 0 && !recent.some((e) => e.id === dismissed)) {
      const tot = sum(recent, (e) => e.unalloc);
      const when = recent.map((e) => fmtDate(e.date)).join(', ');
      out.push(`<div class="banner"><span style="font-size:22px">🎉</span><div class="grow"><b>${eur(tot)} is binnengekomen</b> (${esc(when)}). Tijd om samen te verdelen!</div>
        <button class="btn btn-primary btn-sm" data-action="open-distribute">Nu verdelen</button>
        <button class="btn btn-ghost btn-sm" data-action="dismiss-banner" aria-label="Sluiten">✕</button></div>`);
    }
    const t = iso(today());
    // Op en na de geplande datum: "Is dit gedaan?" (‘Nog niet’ verbergt de vraag tot morgen, op dit apparaat)
    for (const p of state.pending.filter((p) => p.date && p.date <= t && localStorage.getItem(snoozeKey(p.id)) !== t)) {
      const late = p.date < t ? ` (${dayDiff(parseISO(p.date), today())} ${dayDiff(parseISO(p.date), today()) === 1 ? 'dag' : 'dagen'} geleden)` : ' (vandaag)';
      out.push(`<div class="banner plan-banner">
        <span style="font-size:20px" aria-hidden="true">⏰</span>
        <div class="grow">
          <b>Is dit gedaan?</b> ${esc(p.label)} · <b class="num">${eur(p.amount)}</b> · gepland op ${fmtDate(p.date)}${late}${p.repeat ? ` · 🔁 ${esc(REPEATS[p.repeat].label.toLowerCase())}` : ''}
          <div class="plan-flow">${esc(sourceLabel(p))} → ${esc(splitsText(p))}</div>
        </div>
        <div class="plan-btns">
          <button class="btn btn-primary btn-sm" data-action="exec-pending" data-id="${p.id}">✓ Ja, gedaan — toevoegen</button>
          <button class="btn btn-sm" data-action="edit-pending" data-id="${p.id}">Aanpassen</button>
          <button class="btn btn-sm" data-action="snooze-pending" data-id="${p.id}">Nog niet</button>
        </div>
      </div>`);
    }
    $('#banner').innerHTML = out.join('');
  }

  function renderInbox() {
    const u = state.unallocated;
    const next = nextCreditDate();
    const el = $('#inbox');
    el.classList.toggle('is-empty', u <= 0);
    el.innerHTML = `
      <div class="coin" aria-hidden="true"></div>
      <div class="label">Te verdelen</div>
      <div class="big num">${eur(u)}</div>
      <div class="meta">${u > 0
        ? '<span class="pulse" aria-hidden="true"></span>Staat op de spaarrekening, klaar om te verdelen over potjes en belegging.'
        : `Alles is verdeeld 🎉 Op ${next.getDate()} ${MONTHS[next.getMonth()]} komt er weer ${eur(state.settings.monthlyAmount)} bij.`}</div>
      <div class="actions">
        <button class="btn btn-primary btn-lg" data-action="open-distribute" ${u > 0 ? '' : 'disabled'}>Verdelen →</button>
        <button class="btn" data-action="open-extra">+ Extra binnengekomen</button>
      </div>`;
  }

  function renderStats() {
    const t = totals();
    const inv = investAcc();
    const fict = r2(t.all + sum(state.pending, (p) => (p.from || p.repeat ? 0 : p.amount)));
    const sp = startOfPeriodInfo();
    $('#stat-total').innerHTML = `
      <div class="label">Totaal gespaard &amp; belegd</div>
      <div class="big num">${eur(t.all)}</div>
      <div class="meta">Fictief na geplande overboekingen: <b class="num">${eur(fict)}</b></div>
      <div class="meta" style="margin-bottom:8px" title="${esc(sp.tip)}">${esc(sp.label === 'Stand begin periode' ? `${sp.label} (${fmtDate(periodStart())})` : sp.label)}: <b class="num">${eur(startOfPeriodTotal())}</b></div>
      <div class="row"><span>Beleggingsrekening</span><span class="num">${eur(t.inv)}</span></div>
      <div class="row"><span>Spaarpotjes</span><span class="num">${eur(t.pots)}</span></div>
      <div class="row"><span>Spaarrekening (vrij)</span><span class="num">${eur(t.sav)}</span></div>
      <div class="row"><span>Te verdelen</span><span class="num">${eur(t.un)}</span></div>`;

    const next = nextCreditDate();
    const days = dayDiff(today(), next);
    const fixed = r2(recurringPerMonth(inv.id));
    $('#stat-next').innerHTML = `
      <div class="label">Volgende maandinleg</div>
      <div class="countdown"><span class="days num">${days}</span><span>${days === 1 ? 'dag' : 'dagen'}</span></div>
      <div class="meta" style="margin-bottom:8px">${DAYS[next.getDay()]} ${next.getDate()} ${MONTHS[next.getMonth()]} · <b class="num">${eur(state.settings.monthlyAmount)}</b></div>
      <div class="row"><span>Helemaal vrij te verdelen</span><span class="num">${eur(state.settings.monthlyAmount)}</span></div>
      <div class="row"><span>Vaste inleg belegging (apart)</span><span class="num">${fixed > 0 ? eur(fixed) + ' p/m' : '—'}</span></div>`;
  }

  function monthsToGoal(need, perMonth) {
    if (need <= 0) return { text: 'Bereikt 🎉', months: 0 };
    if (!(perMonth > 0)) return { text: '—', months: Infinity };
    const months = Math.ceil(need / perMonth);
    const d = new Date(nextCreditDate());
    d.setMonth(d.getMonth() + months - 1);
    return { text: fmtMonth(d), months };
  }

  function renderInvest() {
    const a = investAcc();
    const st = status(a);
    const pend = pendingFor(a.id);
    const fict = r2(a.balance + pend);
    const p = clamp((a.balance / a.target) * 100, 0, 100);
    const pf = clamp((fict / a.target) * 100, 0, 100);
    const need = Math.max(0, a.target - a.balance);
    const needF = Math.max(0, a.target - fict);
    const fixed = r2(recurringPerMonth(a.id));
    const eta = monthsToGoal(need, fixed);
    const etaF = monthsToGoal(needF, fixed);
    const done = addedThisPeriod(a.id);
    const plans = state.pending.filter((p) => p.repeat && p.splits.some((x) => x.to === a.id));

    $('#invest').innerHTML = `
      <div class="invest" style="--status-color:var(--${st.key === 'neutral' ? 'accent' : st.key})">
        <div>
          <div class="head">
            <div class="pot" style="--id-color:${color(a)};display:contents"><div class="emoji" style="width:44px;height:44px;border-radius:12px;display:grid;place-items:center;font-size:22px;background:color-mix(in srgb, ${color(a)} 16%, var(--surface-1))">${esc(a.emoji)}</div></div>
            <div style="flex:1"><div style="font-weight:600">${esc(a.name)}</div><div class="kind" style="font-size:12px;color:var(--text-secondary)">${targetLabel(a)}</div></div>
            ${pill(st)}
          </div>
          <div class="amounts"><span class="cur num">${eur(a.balance)}</span><span class="of">van ${eur(a.target)} · <b>${pct((a.balance / a.target) * 100)}</b></span></div>
          <div class="progress lg" role="img" aria-label="${pct(p)} van het doel bereikt, fictief ${pct(pf)}">
            <div class="fill" style="width:${p}%"></div>
            ${pf > p ? `<div class="ghost" style="left:${p}%;width:${pf - p}%"></div>` : ''}
          </div>
          <div class="scale num"><span>€ 0</span><span>${eur(a.target * 0.25)}</span><span>${eur(a.target * 0.5)}</span><span>${eur(a.target * 0.75)}</span><span>${eur(a.target)}</span></div>
          <div class="legend-inline">
            <span><span class="sw" style="background:var(--status-color)"></span>Actueel ${eur(a.balance)}</span>
            ${pend ? `<span><span class="sw ghost"></span>Gepland ${signed(pend)} → fictief ${eur(fict)} (${pct((fict / a.target) * 100)})</span>` : ''}
          </div>
          <div class="facts">
            <div class="fact"><div class="k">Nog nodig tot doel</div><div class="v num">${eur(need)}</div></div>
            <div class="fact"><div class="k">${fixed > 0 ? `Doel bereikt bij vaste inleg ${eur(fixed)} p/m` : 'Doel bereikt bij vaste inleg'}</div><div class="v">${fixed > 0 ? eta.text : '<span style="font-size:13px;font-weight:400;color:var(--text-secondary)">Plan een terugkerende overboeking</span>'}</div></div>
            <div class="fact"><div class="k">Incl. geplande overboekingen</div><div class="v">${etaF.text}</div></div>
            ${retFact()}
          </div>
          ${a.note ? `<div class="note-line">ℹ️ ${esc(a.note)}</div>` : ''}
        </div>
        <aside class="side">
          <h3>Deze periode (sinds ${fmtDate(periodStart())})</h3>
          <div style="margin-bottom:6px"><span class="num" style="font-size:22px;font-weight:700">${eur(done)}</span> <span style="font-size:13px;color:var(--text-secondary)">ingelegd</span></div>
          <div style="margin-bottom:8px;font-size:13px;color:var(--text-secondary)" title="${esc(startOfPeriodInfo().tip)}">${esc(startOfPeriodInfo().label)}: <b class="num" style="color:var(--text-primary)">${eur(startOfPeriodBalance(a.id))}</b></div>
          <div class="fixed-inleg">
            <div class="k">🔁 Vaste inleg (los van het maandbedrag)</div>
            ${plans.length ? plans.map((p) => `<div class="v"><span class="num">${eur(sum(p.splits.filter((x) => x.to === a.id), (x) => x.amount))}</span> · ${esc(REPEATS[p.repeat].label.toLowerCase())} · volgende ${fmtDate(p.date)}</div>`).join('')
              : '<div class="v">Nog niet ingepland. <button class="linkbtn" data-action="add-pending" data-repeat="month">Vaste inleg plannen</button></div>'}
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
            <button class="btn btn-sm" data-action="open-amount" data-id="${a.id}" data-tab="in">＋ Erbij</button>
            <button class="btn btn-sm" data-action="open-amount" data-id="${a.id}" data-tab="out">− Eraf</button>
            <button class="btn btn-sm" data-action="open-amount" data-id="${a.id}" data-tab="correct" style="grid-column:1/-1">📊 Waarde bijwerken (koers)</button>
            <a class="btn btn-sm btn-primary" href="projectie.html${esc(location.search)}" style="grid-column:1/-1">🔮 Projectie</a>
          </div>
        </aside>
      </div>`;
  }

  /** Rendement als vak op de beleggingskaart */
  function retFact() {
    const tl = investTimeline();
    const r = latestReturn(tl);
    const all = totalReturn(tl);
    const lastVal = tl.vals[tl.vals.length - 1];
    if (!r) return `<div class="fact"><div class="k">Rendement</div><div class="v" style="font-size:13px;font-weight:400;color:var(--text-secondary)">Na de eerste koersupdate</div></div>`;
    const ytd = lastVal.d < `${r.year}-12-31`;
    const sub = all && all.from !== r.from
      ? `sinds start: ${fmtPct(all.pct)} (${signed(all.gain)})`
      : `${signed(r.gain)} koerswinst`;
    return `<div class="fact"><div class="k">Rendement ${r.year}${ytd ? ` (t/m ${fmtDate(lastVal.d)})` : ''}</div><div class="v num ${r.pct < 0 ? 'neg' : ''}">${fmtPct(r.pct)}</div><div class="s">${sub}</div></div>`;
  }

  function renderStatusLegend() {
    const s = state.settings;
    $('#status-legend').innerHTML = [
      pill({ key: 'good', icon: '✓', label: `Vol / op koers (≥ ${s.good}%)` }),
      pill({ key: 'warning', icon: '!', label: `Aanvullen (${s.warn}–${s.good}%)` }),
      pill({ key: 'critical', icon: '✕', label: `Achter (< ${s.warn}%)` }),
      pill({ key: 'neutral', icon: '∞', label: 'Geen dak' }),
    ].join('');
  }

  function potCard(a, idx) {
    const st = status(a);
    const added = addedThisPeriod(a.id);
    const removed = removedThisPeriod(a.id);
    const begin = startOfPeriodBalance(a.id);
    const sp = startOfPeriodInfo();
    const pend = pendingFor(a.id);
    let progress = '';
    let line = '';
    if (hasTarget(a)) {
      const p = clamp(st.p, 0, 100);
      const pf = clamp(((a.balance + pend) / a.target) * 100, 0, 100);
      progress = `<div class="progress" style="--status-color:var(--${st.key})" role="img" aria-label="${pct(st.p)} van ${esc(targetLabel(a))}">
        <div class="fill" style="width:${p}%"></div>${pf > p ? `<div class="ghost" style="left:${p}%;width:${pf - p}%"></div>` : ''}</div>`;
      const diff = r2(a.target - a.balance);
      const right = diff > 0
        ? `nog ${eur(diff)}${a.targetType === 'min' ? ' tot minimum' : ' tot ' + ({ cap: 'dak', max: 'max' }[a.targetType] || 'doel')}`
        : diff < 0 && (a.targetType === 'cap' || a.targetType === 'max') ? `${eur(-diff)} boven ${a.targetType === 'cap' ? 'dak' : 'max'}` : `${pct(st.p)}`;
      line = `<div class="line">${pill(st)}<span class="num">${right}</span></div>`;
    } else {
      progress = '';
      const m = a.kind === 'savings' ? 'Vrij te besteden of over te boeken' : a.monthly > 0 ? `Richtbedrag ${eur(a.monthly)} p/m` : 'Richtbedrag p/m nog bepalen';
      line = `<div class="line">${pill(st)}<span>${esc(m)}</span></div>`;
    }
    const over = hasTarget(a) && (a.targetType === 'cap' || a.targetType === 'max') && a.balance > a.target;
    const prio = a.kind === 'pot' ? `<span class="prio" title="Prioriteit">#${idx + 1}</span>` : '<span class="prio">vrij</span>';
    return `
      <article class="card pot status-${st.key}" id="pot-${a.id}" style="--id-color:${color(a)}">
        <div class="top">
          <div class="emoji" aria-hidden="true">${esc(a.emoji)}</div>
          <div><div class="name">${esc(a.name)}</div><div class="kind">${esc(targetLabel(a))}</div></div>
          ${prio}
        </div>
        <div class="bal num">${eur(a.balance)}${pend ? ` <small>→ ${eur(a.balance + pend)} gepland</small>` : ''}</div>
        ${progress}
        ${line}
        <div class="line" title="${esc(sp.tip)}"><span>${esc(sp.label)}</span><span class="num">${eur(begin)}</span></div>
        <div class="line"><span>Deze periode erbij</span><span class="num">${added ? signed(added) : '—'}</span></div>
        <div class="line"><span>Deze periode eraf</span><span class="num">${removed ? signed(-removed) : '—'}</span></div>
        ${over ? `<button class="btn btn-sm" data-action="excess" data-id="${a.id}">↪ ${eur(a.balance - a.target)} overschot naar belegging</button>` : ''}
        ${a.note ? `<div class="note" data-action="toggle-note" title="Tik om alles te lezen"><span>${esc(a.note)}</span></div>` : ''}
        <div class="btns">
          <button class="btn btn-sm" data-action="open-amount" data-id="${a.id}" data-tab="in" aria-label="Bedrag toevoegen aan ${esc(a.name)}">＋ Erbij</button>
          <button class="btn btn-sm" data-action="open-amount" data-id="${a.id}" data-tab="out" aria-label="Bedrag opnemen uit ${esc(a.name)}">− Eraf</button>
          <button class="btn btn-sm btn-icon" data-action="open-amount" data-id="${a.id}" data-tab="move" title="Overboeken of stand corrigeren" aria-label="Meer acties voor ${esc(a.name)}">⇄</button>
        </div>
      </article>`;
  }

  function renderPots() {
    const list = pots();
    const sav = state.accounts.filter((a) => a.kind === 'savings');
    $('#pots').innerHTML = list.map((a, i) => potCard(a, i)).join('') + sav.map((a) => potCard(a, -1)).join('');
  }

  /** Vaste balk onderin op mobiel zolang er iets te verdelen is */
  function renderMobileBar() {
    const bar = $('#mobile-bar');
    const u = state.unallocated;
    bar.classList.toggle('show', u > 0);
    document.body.classList.toggle('has-bar', u > 0);
    bar.innerHTML = u > 0
      ? `<div class="t"><small>Te verdelen</small><b class="num">${eur(u)}</b></div><button class="btn btn-primary" data-action="open-distribute">Verdelen →</button>`
      : '';
  }

  /* ---------- grafiek: verdeling ---------- */
  function renderAlloc() {
    const items = ordered().filter((a) => a.balance > 0).map((a) => ({ name: a.name, v: a.balance, c: color(a) }));
    if (state.unallocated > 0) items.push({ name: 'Te verdelen', v: state.unallocated, c: 'var(--series-other)' });
    const tot = sum(items, (i) => i.v);
    $('#alloc-total').textContent = eur(tot);
    if (!tot) { $('#alloc').innerHTML = '<div class="chart-empty">Nog geen saldo.</div>'; return; }
    $('#alloc').innerHTML = `
      <div class="chart-wrap">
        <div class="seg" role="img" aria-label="Verdeling van het totaal over rekeningen en potjes">
          ${items.map((i, k) => `<div data-k="${k}" style="flex:${i.v} 0 0;background:${i.c}"></div>`).join('')}
        </div>
        <div class="tooltip" id="alloc-tip"></div>
      </div>
      <div class="legend">
        ${items.map((i) => `<div class="li"><span class="dot" style="background:${i.c}"></span><span>${esc(i.name)}</span><span class="v num">${eur(i.v)} · ${pct((i.v / tot) * 100)}</span></div>`).join('')}
      </div>`;
    const tip = $('#alloc-tip');
    const wrap = tip.parentElement;
    $$('.seg > div', wrap).forEach((el) => {
      hoverable(el, (ev) => {
        const i = items[+el.dataset.k];
        tip.innerHTML = `<div class="t">${esc(i.name)}</div><div class="r"><span><span class="dot" style="background:${i.c}"></span>Saldo</span><b class="num">${eur(i.v)}</b></div><div class="r"><span>Aandeel</span><b>${pct((i.v / tot) * 100)}</b></div>`;
        const r = wrap.getBoundingClientRect();
        tip.style.left = `${clamp(ev.clientX - r.left + 12, 0, r.width - 180)}px`;
        tip.style.top = '34px';
        tip.classList.add('show');
      }, () => tip.classList.remove('show'));
    });
  }

  /** Hover met muis, tik op touchscreen (tooltip verdwijnt na een paar seconden) */
  function hoverable(el, show, hide) {
    let t;
    const onShow = (ev) => { clearTimeout(t); show(ev); if (ev.pointerType === 'touch') t = setTimeout(hide, 2500); };
    el.addEventListener('pointermove', onShow);
    el.addEventListener('pointerdown', onShow);
    el.addEventListener('pointerleave', (ev) => { if (ev.pointerType !== 'touch') hide(); });
  }

  /* ==========================================================================
     Rendement, projectie en verloop
     ========================================================================== */
  const fmtPct = (v, d = 2) => `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
  const parsePct = (s) => { const n = parseFloat(String(s ?? '').trim().replace('−', '-').replace('%', '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const DEFAULT_SCEN = { low: 2, mid: 5, high: 8 };
  const scenarios = () => ({ ...DEFAULT_SCEN, ...(state.settings.scenarios || {}) });
  const SCEN = [
    { key: 'low', name: 'Laag', c: 'var(--series-2)' },
    { key: 'mid', name: 'Middel', c: 'var(--series-1)' },
    { key: 'high', name: 'Hoog', c: 'var(--series-3)' },
  ];
  /** Koersupdate = waardeverandering, geen inleg. Handmatig aangepaste bedragen tellen als inleg/opname. */
  const isMarket = (e) => e.type === 'correct' && !e.manual;
  const firstLogDate = () => state.log.map((e) => e.date).filter(Boolean).sort()[0] || iso(today());
  const dayBefore = (d) => iso(new Date(parseISO(d).getTime() - 86400000));

  /** Stand van een rekening aan het eind van dag d, teruggerekend vanaf de huidige stand */
  function balanceAt(id, d) {
    const a = acc(id);
    return r2((a?.balance || 0) - sum(state.log.filter((e) => !e.undone && e.date > d), (e) => e.deltas?.[id] || 0));
  }

  /** Tijdlijn van de beleggingsrekening: momenten waarop de waarde bekend is, en stortingen/opnames.
      Tot en met de einddatum van de geïmporteerde geschiedenis (bankoverzicht) komt alles daaruit;
      daarna uit het logboek, waarbij elke koersupdate een waarderingsmoment is.
      Kosten zijn geen opname: die zitten in de waarde, zodat het rendement na kosten is. */
  function investTimeline(hist = state.history) {
    const inv = investAcc();
    const h = hist && hist.account === inv.id ? hist : null;
    const vals = [];
    const flows = [];
    let after;
    if (h) {
      const first = h.items.map((x) => x.date).sort()[0] || h.value.date;
      vals.push({ d: dayBefore(first), v: 0 });
      for (const x of h.items) if (x.kind === 'inleg' || x.kind === 'opname') flows.push({ d: x.date, a: x.kind === 'opname' ? -x.amount : x.amount });
      vals.push({ d: h.value.date, v: h.value.amount });
      after = h.value.date;
    } else {
      after = dayBefore(firstLogDate());
      vals.push({ d: after, v: balanceAt(inv.id, after) });
    }
    const live = state.log.filter((e) => !e.undone && e.date > after && e.deltas?.[inv.id]).sort((a, b) => a.date.localeCompare(b.date));
    for (const e of live) {
      if (!isMarket(e)) { flows.push({ d: e.date, a: e.deltas[inv.id] }); continue; }
      const v = balanceAt(inv.id, e.date);
      const last = vals[vals.length - 1];
      if (last.d === e.date) last.v = v; else vals.push({ d: e.date, v });
    }
    return { vals, flows, history: h };
  }
  /** Rendement tussen twee waarderingsmomenten (Modified Dietz): de winst gedeeld door het gemiddeld
      belegde vermogen. Een storting telt mee naar de tijd dat het geld belegd was, dus inleg is nooit winst. */
  function mdReturn(tl, p0, p1) {
    const span = dayDiff(parseISO(p0.d), parseISO(p1.d));
    if (span <= 0) return null;
    const fl = tl.flows.filter((f) => f.d > p0.d && f.d <= p1.d);
    const net = sum(fl, (f) => f.a);
    const weighted = sum(fl, (f) => (f.a * dayDiff(parseISO(f.d), parseISO(p1.d))) / span);
    const gain = r2(p1.v - p0.v - net);
    const base = p0.v + weighted;
    if (!(base > 0)) return null;
    return { pct: (gain / base) * 100, gain, from: p0.d, to: p1.d, net: r2(net), start: p0.v, end: p1.v };
  }
  /** Rendement over een kalenderjaar, t/m de laatste waardering in dat jaar (null: nog geen waardering) */
  function yearReturn(year, tl = investTimeline()) {
    const v = tl.vals;
    const p1 = [...v].reverse().find((x) => x.d <= `${year}-12-31`);
    if (!p1 || p1.d < `${year}-01-01`) return null;
    const p0 = [...v].reverse().find((x) => x.d < `${year}-01-01`) || v[0];
    return p1.d > p0.d ? { year, ...mdReturn(tl, p0, p1) } : null;
  }
  /** Rendement sinds de start van de rekening (of van het logboek), t/m de laatste waardering */
  function totalReturn(tl = investTimeline()) {
    const v = tl.vals;
    return v.length > 1 ? mdReturn(tl, v[0], v[v.length - 1]) : null;
  }
  /** Meest recente jaar met een berekend rendement */
  function latestReturn(tl = investTimeline()) {
    const last = tl.vals[tl.vals.length - 1];
    if (tl.vals.length < 2) return null;
    const r = yearReturn(Number(last.d.slice(0, 4)), tl);
    return r && Number.isFinite(r.pct) ? r : null;
  }

  /* ---------- geschiedenis importeren (bankoverzicht) ---------- */
  const isISO = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  function readHistory(json) {
    let h;
    try { h = JSON.parse(json); } catch { return { error: 'Dit is geen geldig bestand.' }; }
    if (h?.type !== 'spaar-dashboard/geschiedenis-belegging' || !Array.isArray(h.items)) return { error: 'Dit is geen bestand met de geschiedenis van de beleggingsrekening.' };
    const items = h.items.map((x) => ({ date: x.date, kind: x.kind, amount: r2(Number(x.amount)), note: String(x.note || '') }));
    if (!items.length || items.some((x) => !isISO(x.date) || !['inleg', 'opname', 'kosten'].includes(x.kind) || !(x.amount > 0))) return { error: 'Een of meer regels in het bestand kloppen niet (datum, soort of bedrag).' };
    if (!isISO(h.value?.date) || !(Number(h.value?.amount) > 0)) return { error: 'De huidige waarde (datum en bedrag) ontbreekt.' };
    const plans = (Array.isArray(h.plans) ? h.plans : []).filter((p) => Number(p.amount) > 0 && isISO(p.nextDate) && REPEATS[p.repeat]);
    items.sort((a, b) => a.date.localeCompare(b.date));
    return { history: { account: investAcc().id, items, value: { date: h.value.date, amount: r2(Number(h.value.amount)) }, importedAt: iso(today()) }, plans };
  }
  function importHistoryFile(ev) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    file.text().then((txt) => {
      const r = readHistory(txt);
      if (r.error) { alert(r.error); return; }
      openHistoryPreview(r.history, r.plans);
    });
  }
  function openHistoryPreview(h, plans) {
    const inv = investAcc();
    const E = h.value.date;
    const inleg = h.items.filter((x) => x.kind === 'inleg');
    const kosten = h.items.filter((x) => x.kind === 'kosten');
    const r = totalReturn(investTimeline(h));
    // Wat staat er op de einddatum in het dashboard, en wat moet erbij om op de waarde van de bank te komen?
    const cur = balanceAt(inv.id, E);
    const diff = r2(h.value.amount - cur);
    const since = firstLogDate();
    const bankDeposits = sum(inleg.filter((x) => x.date >= since && x.date <= E), (x) => x.amount);
    const booked = sum(state.log.filter((e) => !e.undone && !isMarket(e) && e.type !== 'start' && e.date >= since && e.date <= E), (e) => Math.max(0, e.deltas?.[inv.id] || 0));
    const dep = r2(Math.max(0, bankDeposits - booked));
    const corr = r2(diff - dep);
    const oldPlans = state.pending.filter((p) => p.repeat && p.splits.some((x) => x.to === inv.id));
    openSimple(`
      <div class="modal-head"><h2>Geschiedenis beleggingsrekening</h2><button class="btn btn-ghost btn-icon" data-action="close" aria-label="Sluiten">✕</button></div>
      <div class="modal-body">
        <p class="hint" style="margin-top:0">Uit het bankoverzicht. Hiermee rekent het dashboard het rendement vanaf de start uit. Daarna rekent het zelf verder bij elke koersupdate.</p>
        <table class="ret-table">
          <tbody>
            <tr><td>Start</td><td class="r">${fmtDate(h.items[0].date, true)}</td></tr>
            <tr><td>Stortingen</td><td class="r num">${inleg.length}× · ${eur(sum(inleg, (x) => x.amount))}</td></tr>
            ${kosten.length ? `<tr><td>Servicekosten</td><td class="r num">${kosten.length}× · ${eur(sum(kosten, (x) => x.amount))}</td></tr>` : ''}
            <tr><td>Waarde op ${fmtDate(E, true)}</td><td class="r num"><b>${eur(h.value.amount)}</b></td></tr>
            <tr><td>Berekend rendement (na kosten)</td><td class="r num"><b>${r ? fmtPct(r.pct) : '—'}</b>${r ? ` <span class="hint">(${signed(r.gain)})</span>` : ''}</td></tr>
          </tbody>
        </table>
        <h3 style="font-size:14px;margin:16px 0 6px">Saldo in het dashboard bijwerken</h3>
        ${Math.abs(diff) < 0.005 ? '<p class="hint">Het saldo klopt al met de waarde van de bank.</p>' : `
          <p class="hint" style="margin:0 0 6px">Nu ${eur(cur)} → wordt <b>${eur(h.value.amount)}</b>, geboekt op ${fmtDate(E)}:</p>
          <ul class="hist-list">
            ${dep ? `<li>${signed(dep)} inleg <span class="hint">(storting${dep === bankDeposits ? '' : 'en'} sinds ${fmtDate(since)} die nog niet in het dashboard stond${dep === bankDeposits ? '' : 'en'})</span></li>` : ''}
            ${corr ? `<li>${signed(corr)} koersverschil <span class="hint">(waardeverandering)</span></li>` : ''}
          </ul>`}
        ${plans.length ? `
          <h3 style="font-size:14px;margin:16px 0 6px">Vaste inleg</h3>
          <label class="pj-check" style="align-items:flex-start"><input type="checkbox" id="h-plans" checked style="margin-top:2px">
            <span>Terugkerende planningen naar de beleggingsrekening instellen op:
              ${plans.map((p) => `<br><b>${eur(p.amount)}</b> ${esc(REPEATS[p.repeat].label.toLowerCase())}, eerstvolgende ${fmtDate(p.nextDate, true)} <span class="hint">(${esc(p.label)})</span>`).join('')}
              <br><span class="hint">Samen ${eur(sum(plans, (p) => p.amount / REPEATS[p.repeat].m))} per maand.${oldPlans.length ? ` Vervangt: ${oldPlans.map((p) => `${esc(p.label)} (${eur(p.amount)})`).join(', ')}.` : ''}</span></span></label>` : ''}
      </div>
      <div class="modal-foot"><span></span><div style="display:flex;gap:8px"><button class="btn" data-action="close">Annuleren</button><button class="btn btn-primary" data-action="submit">Importeren</button></div></div>`,
    () => {
      const withPlans = plans.length && $('#h-plans')?.checked;
      dispatch('history', { history: h });
      if (dep) record({ type: 'deposit', date: E, title: 'Inleg belegging', note: 'Bijgewerkt uit het bankoverzicht', deltas: { [inv.id]: dep } });
      if (corr) record({ type: 'correct', date: E, title: 'Waardeverandering belegging', note: 'Bijgewerkt uit het bankoverzicht', deltas: { [inv.id]: corr } });
      if (withPlans) {
        for (const p of oldPlans) dispatch('pending.remove', { id: p.id });
        for (const p of plans) {
          dispatch('pending.add', { item: { id: uid(), label: p.label, date: p.nextDate, source: { type: 'extern', kind: SOURCE_KINDS.includes(p.kind) ? p.kind : 'Overig' }, splits: [{ to: inv.id, amount: r2(Number(p.amount)) }], repeat: p.repeat, note: '' } });
        }
      }
      render();
      if ($('#dlg-settings')?.open) { renderSettingsPending(); renderOverrides(); }
      toast('Geschiedenis van de beleggingsrekening geïmporteerd');
      return true;
    });
  }

  /* ---------- projectie ---------- */
  // Keuzes in het rekenblok gelden alleen op dit apparaat; de scenario-percentages worden gedeeld.
  const proj = { years: 10, monthly: null, extra: 0, pending: false, real: false, infl: 2 };
  /** Saldo per maand bij een vast jaarrendement, maandelijks bijgeschreven (rente op rente) */
  function projSeries(start, monthly, ratePct, months, inflPct = 0) {
    const rm = Math.pow(1 + ratePct / 100, 1 / 12) - 1;
    const im = Math.pow(1 + inflPct / 100, 1 / 12);
    const out = [start];
    let b = start;
    for (let k = 1; k <= months; k++) { b = b * (1 + rm) + monthly; out.push(b); }
    return inflPct ? out.map((v, k) => v / Math.pow(im, k)) : out;
  }
  const monthFromNow = (k) => { const d = new Date(today()); d.setDate(1); d.setMonth(d.getMonth() + k); return d; };
  function readScen() {
    const sc = scenarios();
    for (const el of $$('#projection [data-scen]')) { const n = parsePct(el.value); if (n != null && Math.abs(n) <= 50) sc[el.dataset.scen] = n; }
    return sc;
  }

  function renderProjection() {
    const host = $('#projection');
    if (!host) return;
    if (!host.dataset.built) {
      host.dataset.built = '1';
      host.innerHTML = `
        <div class="card-title"><h2>Uitgangspunten</h2><span class="sub">rekenvoorbeeld, geen voorspelling</span></div>
        <div class="proj-now" id="pj-now"></div>
        <div class="proj-controls">
          <div class="field"><label for="pj-years">Over <b id="pj-years-v" class="num">${proj.years}</b> jaar</label>
            <input type="range" id="pj-years" min="1" max="30" step="1" value="${proj.years}" aria-label="Aantal jaren"></div>
          <div class="field"><label for="pj-monthly">Inleg per maand</label>
            <div class="money"><input class="input num" id="pj-monthly" inputmode="decimal"></div><div class="hint" id="pj-monthly-hint"></div></div>
          <div class="field"><label for="pj-extra">Extra eenmalige inleg</label>
            <div class="money"><input class="input num" id="pj-extra" inputmode="decimal" placeholder="0"></div><div class="hint">Wat als we nu iets extra’s inleggen?</div></div>
        </div>
        <div class="proj-scen">
          <span class="lbl">Rendement per jaar</span>
          ${SCEN.map((s) => `<label class="scen-input"><span class="dot" style="background:${s.c}"></span>${s.name}<input class="input num" data-scen="${s.key}" inputmode="decimal" aria-label="Rendement ${s.name.toLowerCase()} per jaar"><span>%</span></label>`).join('')}
          <span class="hint" id="pj-ref"></span>
        </div>
        <div class="proj-toggles">
          <label class="pj-check"><input type="checkbox" id="pj-pending"> Geplande eenmalige overboekingen meenemen</label>
          <label class="pj-check"><input type="checkbox" id="pj-real"> In euro’s van nu, met inflatie van <input class="input num tiny" id="pj-infl" inputmode="decimal" value="${String(proj.infl).replace('.', ',')}" aria-label="Inflatie per jaar">%</label>
        </div>
        <div id="pj-callout"></div>
        <div class="chart-wrap" id="pj-chart"></div>
        <div class="legend proj-legend" id="pj-legend"></div>
        <div id="pj-table"></div>
        <div class="hint" style="margin-top:10px">Gerekend met een vast rendement per jaar, maandelijks bijgeschreven (rente op rente), vanaf de huidige stand. Echte rendementen schommelen van jaar tot jaar; dit is een rekenvoorbeeld, geen advies.</div>`;
      $('#pj-years').addEventListener('input', (ev) => { proj.years = +ev.target.value; $('#pj-years-v').textContent = proj.years; drawProjection(); });
      $('#pj-monthly').addEventListener('input', (ev) => { proj.monthly = ev.target.value.trim() === '' ? null : parseAmount(ev.target.value); drawProjection(); });
      $('#pj-extra').addEventListener('input', (ev) => { proj.extra = parseAmount(ev.target.value); drawProjection(); });
      $('#pj-pending').addEventListener('change', (ev) => { proj.pending = ev.target.checked; drawProjection(); });
      $('#pj-real').addEventListener('change', (ev) => { proj.real = ev.target.checked; drawProjection(); });
      $('#pj-infl').addEventListener('input', (ev) => { const n = parsePct(ev.target.value); if (n != null && n >= 0 && n <= 20) { proj.infl = n; drawProjection(); } });
      for (const el of $$('[data-scen]', host)) {
        el.addEventListener('input', drawProjection);
        el.addEventListener('change', () => {
          const sc = readScen();
          const old = scenarios();
          if (SCEN.every((s) => sc[s.key] === old[s.key])) return;
          dispatch('config', { settings: { scenarios: { low: sc.low, mid: sc.mid, high: sc.high } } });
          toast('Rendementen opgeslagen (voor jullie allebei)');
        });
      }
      host.addEventListener('click', (ev) => {
        if (!ev.target.closest('#pj-reset')) return;
        proj.monthly = null;
        $('#pj-monthly').value = '';
        drawProjection();
      });
    }
    const sc = scenarios();
    for (const el of $$('[data-scen]', host)) if (document.activeElement !== el) el.value = String(sc[el.dataset.scen]).replace('.', ',');
    drawProjection();
  }

  function drawProjection() {
    const host = $('#pj-chart');
    if (!host) return;
    const inv = investAcc();
    const std = r2(recurringPerMonth(inv.id));
    const monthly = proj.monthly ?? std;
    const mIn = $('#pj-monthly');
    if (proj.monthly == null && document.activeElement !== mIn) mIn.value = String(std).replace('.', ',');
    const changed = Math.abs(monthly - std) >= 0.01;
    $('#pj-monthly-hint').innerHTML = changed
      ? `Standaard is ${eur(std)} p/m · <button type="button" class="linkbtn" id="pj-reset">terug naar standaard</button>`
      : std > 0 ? 'De vaste inleg uit de terugkerende planning.' : 'Nog geen vaste inleg ingepland; vul hier een bedrag in.';
    const tl = investTimeline();
    const lr = latestReturn(tl);
    const tot = totalReturn(tl);
    $('#pj-ref').innerHTML = lr ? `Ter vergelijking, berekend: ${lr.year} ${fmtPct(lr.pct)}${tot && tot.from !== lr.from ? ` · sinds start ${fmtPct(tot.pct)}` : ''}` : '';
    $('#pj-now').innerHTML = `
      <div><div class="k">Stand nu</div><div class="v num">${eur(inv.balance)}</div></div>
      <div><div class="k">Doel</div><div class="v num">${hasTarget(inv) ? eur(inv.target) : '—'}</div></div>
      <div><div class="k">Vaste inleg</div><div class="v num">${std > 0 ? `${eur(std)} p/m` : '—'}</div></div>
      <div><div class="k">Rendement ${lr ? lr.year : ''}</div><div class="v num">${lr ? fmtPct(lr.pct) : '—'}</div></div>`;

    const sc = readScen();
    const infl = proj.real ? proj.infl : 0;
    const start = r2(Math.max(0, inv.balance + (proj.extra || 0) + (proj.pending ? pendingFor(inv.id) : 0)));
    const N = proj.years * 12;
    const lines = SCEN.map((s) => ({ ...s, rate: sc[s.key], v: projSeries(start, monthly, sc[s.key], N, infl) }));
    const base = { key: 'base', name: 'Alleen inleg (0%)', c: 'var(--text-muted)', dash: '5 4', v: projSeries(start, monthly, 0, N, infl) };
    const cmp = changed ? { key: 'cmp', name: `Middel bij ${eur(std)} p/m`, c: 'var(--series-1)', dash: '2 4', v: projSeries(start, std, sc.mid, N, infl) } : null;
    const all = [base, ...(cmp ? [cmp] : []), ...lines];
    const target = hasTarget(inv) ? inv.target : null;
    const targetNow = target;

    // ---- grafiek ----
    const W = Math.max(300, host.clientWidth || 600);
    const H = 280;
    const m = { l: 48, r: W < 480 ? 96 : 150, t: 14, b: 28 };
    const maxV = Math.max(...all.map((l) => l.v[N]), ...all.map((l) => l.v[0]), targetNow || 0, 1);
    const ystep = niceStep(maxV / 4);
    const yMax = Math.ceil((maxV * 1.02) / ystep) * ystep;
    const X = (k) => m.l + (k / N) * (W - m.l - m.r);
    const Y = (v) => H - m.b - (v / yMax) * (H - m.t - m.b);
    const yTicks = [];
    for (let v = 0; v <= yMax + 0.1; v += ystep) yTicks.push(v);
    const ty = proj.years <= 5 ? 1 : proj.years <= 12 ? 2 : 5;
    const xTicks = [];
    for (let y = 0; y <= proj.years; y += ty) xTicks.push(y);
    const path = (v) => v.map((val, k) => `${k ? 'L' : 'M'}${X(k).toFixed(1)},${Y(val).toFixed(1)}`).join('');
    const yr0 = today().getFullYear();
    // eindlabels: niet over elkaar
    const labels = [...lines, base, ...(cmp ? [cmp] : [])].map((l) => ({ l, y: Y(l.v[N]) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 15) labels[i].y = labels[i - 1].y + 15;
    const goalHits = target ? lines.map((l) => ({ l, k: l.v.findIndex((v) => v >= target) })).filter((g) => g.k > 0) : [];
    const kFmt = (v) => (v >= 1000 ? `${(v / 1000).toLocaleString('nl-NL')}k` : v);
    host.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="height:${H}px" role="img" aria-label="Projectie van de beleggingsrekening over ${proj.years} jaar bij laag, middel en hoog rendement">
        <g class="grid">${yTicks.map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/>`).join('')}</g>
        <g class="axis">
          ${yTicks.map((v) => `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${kFmt(v)}</text>`).join('')}
          ${xTicks.map((y) => `<text x="${X(y * 12)}" y="${H - 8}" text-anchor="${y === 0 ? 'start' : 'middle'}">${y === 0 ? 'nu' : yr0 + y}</text>`).join('')}
        </g>
        ${target ? `<g class="goal"><line x1="${m.l}" x2="${W - m.r}" y1="${Y(target)}" y2="${Y(target)}"/><text x="${W - m.r - 4}" y="${Y(target) + 14}" text-anchor="end">Doel ${eur(target)}</text></g>` : ''}
        ${[base, ...(cmp ? [cmp] : [])].map((l) => `<path class="series" d="${path(l.v)}" stroke="${l.c}" stroke-dasharray="${l.dash}"/>`).join('')}
        ${lines.map((l) => `<path class="series" d="${path(l.v)}" stroke="${l.c}"/>`).join('')}
        ${goalHits.map((g) => `<circle cx="${X(g.k)}" cy="${Y(g.l.v[g.k])}" r="5" fill="${g.l.c}" stroke="var(--surface-1)" stroke-width="2"/>`).join('')}
        ${labels.map(({ l, y }) => `<text class="endlabel" x="${W - m.r + 8}" y="${y + 4}">${esc(l.key === 'base' ? '0%' : l.key === 'cmp' ? `Bij ${eur(std)}` : l.name)} <tspan font-weight="400" fill="var(--text-secondary)">${W < 480 ? kFmt(Math.round(l.v[N] / 100) * 100) : eur(Math.round(l.v[N]))}</tspan></text>`).join('')}
        <line class="crosshair" id="pj-xh" y1="${m.t}" y2="${H - m.b}" style="display:none"/>
        <rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent" id="pj-hit"/>
      </svg>
      <div class="tooltip" id="pj-tip"></div>`;
    const svg = $('svg', host), tip = $('#pj-tip'), xh = $('#pj-xh');
    hoverable($('#pj-hit'), (ev) => {
      const r = svg.getBoundingClientRect();
      const mx = ((ev.clientX - r.left) / r.width) * W;
      const k = clamp(Math.round(((mx - m.l) / (W - m.l - m.r)) * N), 0, N);
      xh.setAttribute('x1', X(k)); xh.setAttribute('x2', X(k)); xh.style.display = '';
      tip.innerHTML = `<div class="t">${k === 0 ? 'Nu' : fmtMonth(monthFromNow(k))}</div>${[...lines].reverse().map((l) => `<div class="r"><span><span class="dot" style="background:${l.c}"></span>${l.name} (${fmtPct(l.rate, 1)})</span><b class="num">${eur(Math.round(l.v[k]))}</b></div>`).join('')}${cmp ? `<div class="r"><span>${esc(cmp.name)}</span><b class="num">${eur(Math.round(cmp.v[k]))}</b></div>` : ''}<div class="r"><span>Alleen inleg</span><b class="num">${eur(Math.round(base.v[k]))}</b></div>`;
      const px = (X(k) / W) * r.width;
      tip.style.left = `${px > r.width / 2 ? px - 232 : px + 12}px`;
      tip.style.top = '10px';
      tip.classList.add('show');
    }, () => { tip.classList.remove('show'); xh.style.display = 'none'; });

    $('#pj-legend').innerHTML = [...lines.map((l) => `<div class="li"><span class="dot" style="background:${l.c}"></span><span>${l.name} · ${fmtPct(l.rate, 1)} per jaar</span></div>`),
      `<div class="li"><span class="dash" style="border-color:var(--text-muted)"></span><span>Alleen inleg, 0% rendement</span></div>`,
      cmp ? `<div class="li"><span class="dash dotted" style="border-color:var(--series-1)"></span><span>Middel bij de huidige inleg (${eur(std)} p/m)</span></div>` : '',
      target ? `<div class="li"><span class="dot ring"></span><span>Doel ${eur(target)} bereikt</span></div>` : ''].join('');

    // ---- tabel ----
    const goalWhen = (rate, mon) => {
      if (!target) return '—';
      const k = projSeries(start, mon, rate, 600, infl).findIndex((v) => v >= target);
      return k === 0 ? 'Al bereikt' : k < 0 ? 'Niet binnen 50 jaar' : fmtMonth(monthFromNow(k));
    };
    $('#pj-callout').innerHTML = changed
      ? `<div class="callout">Met <b>${eur(monthly)}</b> in plaats van ${eur(std)} per maand heb je na ${proj.years} jaar bij middel rendement <b class="num">${eur(Math.abs(Math.round(lines[1].v[N] - cmp.v[N])))}</b> ${lines[1].v[N] >= cmp.v[N] ? 'meer' : 'minder'}${target ? `. Doel bereikt: <b>${goalWhen(sc.mid, monthly)}</b> in plaats van ${goalWhen(sc.mid, std)}` : ''}.</div>`
      : '';
    $('#pj-table').innerHTML = `
      <table class="proj-table">
        <thead><tr><th>Scenario</th><th class="r">Over ${proj.years} jaar<div class="hint">${fmtMonth(monthFromNow(N))}${proj.real ? ', in euro’s van nu' : ''}</div></th><th class="r hide-sm">Waarvan inleg</th><th class="r">Waarvan rendement</th><th class="r">Doel ${target ? eur(target) : ''} bereikt</th></tr></thead>
        <tbody>${[...lines].reverse().map((l) => `<tr>
          <td><span class="dot" style="background:${l.c}"></span>${l.name} <span class="hint">${fmtPct(l.rate, 1)}</span></td>
          <td class="r num"><b>${eur(Math.round(l.v[N]))}</b></td>
          <td class="r num hide-sm">${eur(Math.round(base.v[N]))}</td>
          <td class="r num">${signed(Math.round(l.v[N] - base.v[N]))}</td>
          <td class="r">${goalWhen(l.rate, monthly)}</td></tr>`).join('')}</tbody>
      </table>
      <div class="hint" style="margin-top:6px">Start: ${eur(start)} nu${proj.extra ? ` (incl. ${eur(proj.extra)} extra)` : ''}${proj.pending && pendingFor(inv.id) ? ` (incl. ${eur(pendingFor(inv.id))} gepland)` : ''} + ${eur(monthly)} per maand.</div>`;
  }

  /* ---------- hypotheek (aparte pagina) ----------
     De gegevens van de lening staan in settings.mortgage (gedeeld via het logboek),
     nooit in de code. De berekening zit in js/hypotheek.js. */
  const H = window.Hypotheek;
  // year/interestYear: keuzes in de rekentool (alleen dit apparaat)
  // formWoz/formGrowth: WOZ-waarden in het formulier, tot 'Opslaan'
  // wozTest/wozTestGrowth: test-WOZ-waarden (nooit opgeslagen; null = echte waarden)
  const mgUi = { year: null, interestYear: null, dirty: false, formWoz: {}, formGrowth: 0, wozTest: null, wozTestGrowth: null };
  const mgData = () => state.settings.mortgage || null;
  const mgNames = () => { const p = people(); return [p[0] || 'Partner 1', p[1] || 'Partner 2']; };
  /** De lening zoals de pagina ermee rekent: met test-WOZ-waarden als die actief zijn */
  function mgEffective() {
    const m = mgData();
    if (!m || !mgUi.wozTest) return m;
    const { woz, wozYear, ...rest } = m;
    return { ...rest, wozValues: mgUi.wozTest, wozGrowth: mgUi.wozTestGrowth ?? (Number(m.wozGrowth) || 0) };
  }
  const mgCalc = () => { const m = mgEffective(); return m && H ? H.yearly(m) : null; };
  const eur0 = (v) => eur(Math.round(v));
  const pctIn = (v) => (v == null || v === '' ? '' : String(v).replace('.', ','));
  /** Betaalde termijnen: de termijn van een maand wordt aan het eind van die maand betaald */
  function mgPaidUntilNow(y) {
    const t = today();
    const cut = iso(new Date(t.getFullYear(), t.getMonth(), 1, 12));
    return y.rows.filter((r) => r.date < cut);
  }

  function renderMortgage() {
    if (!H) return;
    renderMortgageForm();
    const y = mgCalc();
    const ids = ['#mg-now', '#mg-woz', '#mg-chart', '#mg-years', '#mg-tool'];
    if (!y) {
      for (const id of ids) $(id).hidden = true;
      $('#mg-test-banner').hidden = true;
      return;
    }
    for (const id of ids) $(id).hidden = false;
    renderMortgageNow(y);
    drawMortgage();
    renderMortgageYears(y);
    renderMortgageTool();
    renderMortgageWozTest(y);
  }

  function renderMortgageNow(y) {
    const paid = mgPaidUntilNow(y);
    const bal = paid.length ? paid[paid.length - 1].balance : y.m.amount;
    const yr = today().getFullYear();
    const cur = y.years.find((r) => r.year === yr) || y.years[0];
    const fixed = parseISO(y.m.fixedUntil);
    const yearsLeft = Math.max(0, (fixed - today()) / (365.25 * 86400000));
    const done = r2(y.m.amount - bal);
    $('#mg-now').innerHTML = `
      <div class="card-title"><h2>Nu</h2><span class="sub">${y.m.type === 'lineair' ? 'lineaire' : 'annuïteiten'}hypotheek van ${eur0(y.m.amount)}, ${fmtPct(y.m.rate)} rente</span></div>
      <div class="proj-now mg-now">
        <div><div class="k">Restschuld nu</div><div class="v num">${eur0(bal)}</div><div class="s">${eur0(done)} afgelost (${pct((done / y.m.amount) * 100)})</div></div>
        <div><div class="k">Maandlast bruto ${cur.year}</div><div class="v num">${eur(cur.grossMonthly)}</div><div class="s">rente + aflossing</div></div>
        <div><div class="k">Maandlast netto ${cur.year}</div><div class="v num">${eur(cur.netMonthly)}</div><div class="s">na fiscaal voordeel</div></div>
        <div><div class="k">Rente vast tot</div><div class="v">${fmtDate(y.m.fixedUntil, true)}</div><div class="s">nog ${yearsLeft.toLocaleString('nl-NL', { maximumFractionDigits: 1 })} jaar</div></div>
      </div>`;
  }

  /** Lijst met WOZ-waarden per peildatum, gebruikt in het formulier (fw) en in het testblok (wt) */
  function wozListHtml(px, vals, growth, opts = {}) {
    const keys = Object.keys(vals).map(Number).sort((a, b) => a - b);
    const nextPeil = keys.length ? keys[keys.length - 1] + 1 : today().getFullYear() - 1;
    const real = opts.real || null;
    const ff = opts.forfaitFor || (() => null);
    const amountIn = (v) => esc(eur0(v).replace(/[€\s]/g, ''));
    return `
      ${keys.length ? `
      <table class="proj-table mg-woz-table">
        <thead><tr><th>Waarde op</th><th class="hide-sm">Telt voor</th><th class="r">${real ? 'Testwaarde' : 'WOZ-waarde'}</th>${real ? '<th class="r">Echte waarde</th>' : ''}${opts.forfaitFor ? '<th class="r hide-sm">Eigenwoningforfait</th>' : ''}<th></th></tr></thead>
        <tbody>${keys.map((k) => `<tr>
          <td>1 januari ${k}</td>
          <td class="hide-sm">belastingjaar ${k + 1}</td>
          <td class="r"><div class="money mg-woz-in"><input class="input num" data-${px}-peil="${k}" inputmode="decimal" value="${amountIn(vals[k])}" aria-label="WOZ-waarde op 1 januari ${k}"></div></td>
          ${real ? `<td class="r num">${real[k] ? eur0(real[k]) : '—'}</td>` : ''}
          ${opts.forfaitFor ? `<td class="r num hide-sm">${ff(k + 1) != null ? eur0(ff(k + 1)) : '—'}</td>` : ''}
          <td class="r"><button type="button" class="btn btn-ghost btn-sm" data-${px}-del="${k}" title="Verwijderen" aria-label="WOZ-waarde op 1 januari ${k} verwijderen">🗑</button></td>
        </tr>`).join('')}</tbody>
      </table>` : `<p class="hint warn" style="margin-top:0">Nog geen WOZ-waarde: het eigenwoningforfait is € 0 en het fiscaal voordeel valt te hoog uit.</p>`}
      <div class="mg-woz-new">
        <div class="field"><label for="${px}-new-year">Waarde op 1 januari van</label><input class="input num" id="${px}-new-year" inputmode="numeric" value="${nextPeil}"></div>
        <div class="field"><label for="${px}-new-val">WOZ-waarde</label><div class="money"><input class="input num" id="${px}-new-val" inputmode="decimal" placeholder="bijv. 300.000"></div></div>
        <button type="button" class="btn" id="${px}-add">＋ Toevoegen</button>
      </div>
      <div class="mg-woz-growth">Jaren zonder WOZ-waarde: de laatst bekende waarde + <input class="input num tiny" id="${px}-growth" inputmode="decimal" value="${esc(pctIn(growth))}" aria-label="Aangenomen WOZ-stijging per jaar">% per jaar</div>`;
  }
  /** Koppelt bewerken, toevoegen en verwijderen in een WOZ-lijst aan een functie die de nieuwe waarden krijgt */
  function wozListEvents(host, px, get, set, liveInput = false) {
    const readNew = () => {
      const yr = Number($(`#${px}-new-year`, host).value);
      const v = parseAmount($(`#${px}-new-val`, host).value);
      if (!(yr > 1990 && yr < 2200) || !(v > 0)) { toast('Vul een jaar en een WOZ-waarde in'); return; }
      set({ ...get().vals, [yr]: v }, get().growth, true);
    };
    host.addEventListener(liveInput ? 'input' : 'change', (ev) => {
      const t = ev.target;
      if (t.matches(`[data-${px}-peil]`)) {
        const v = parseAmount(t.value);
        if (v > 0) set({ ...get().vals, [t.getAttribute(`data-${px}-peil`)]: v }, get().growth, false);
      } else if (t.id === `${px}-growth`) {
        const n = parsePct(t.value);
        if (n != null && n >= -20 && n <= 20) set(get().vals, n, false);
      }
    });
    host.addEventListener('click', (ev) => {
      const del = ev.target.closest(`[data-${px}-del]`);
      if (del) { const v = { ...get().vals }; delete v[del.getAttribute(`data-${px}-del`)]; set(v, get().growth, true); }
      if (ev.target.closest(`#${px}-add`)) readNew();
    });
    host.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && ev.target.closest('.mg-woz-new')) { ev.preventDefault(); readNew(); }
    });
  }

  /** Testblok onderaan: andere WOZ-waarden proberen zonder iets op te slaan */
  function renderMortgageWozTest(y) {
    const host = $('#mg-woz');
    const real = H.wozValuesOf(mgData());
    const realGrowth = Number(mgData().wozGrowth) || 0;
    if (!host.dataset.built) {
      host.dataset.built = '1';
      host.innerHTML = `
        <details class="mg-details" id="mg-wt-details">
          <summary><h2>WOZ-waarde testen</h2><span class="sub">wat doet een andere WOZ-waarde?</span></summary>
          <div class="mg-test-note"><b>Alleen om te testen.</b> Wat je hier invult wordt niet opgeslagen en past niets definitief aan: de berekening op deze pagina verandert tijdelijk, en na herladen staan de echte waarden er weer. De echte WOZ-waarde pas je aan bij <a href="#mg-form" data-open-form>Gegevens van de lening</a>.</div>
          <div id="mg-wt-body"></div>
        </details>`;
      wozListEvents(host, 'wt',
        () => ({ vals: mgUi.wozTest || H.wozValuesOf(mgData()), growth: mgUi.wozTestGrowth ?? (Number(mgData().wozGrowth) || 0) }),
        (vals, growth) => { mgUi.wozTest = vals; mgUi.wozTestGrowth = growth; render(); });
      host.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-wt-reset]')) { mgUi.wozTest = null; mgUi.wozTestGrowth = null; render(); }
      });
    }
    const active = !!mgUi.wozTest || mgUi.wozTestGrowth != null;
    const vals = mgUi.wozTest || real;
    const growth = mgUi.wozTestGrowth ?? realGrowth;
    $('#mg-wt-body').innerHTML = `
      ${wozListHtml('wt', vals, growth, { real, forfaitFor: (ty) => y.years.find((r) => r.year === ty)?.forfait })}
      <div class="mg-form-foot"><button type="button" class="btn" data-wt-reset ${active ? '' : 'disabled'}>↺ Terug naar de echte waarden</button>
        <span class="hint">${active ? 'De pagina rekent nu met deze testwaarden.' : 'De pagina rekent nu met de echte waarden.'}</span></div>`;
    // melding bovenaan zolang er testwaarden actief zijn
    const banner = $('#mg-test-banner');
    banner.hidden = !active;
    banner.innerHTML = active ? `<span>🧪 Je bekijkt de berekening met <b>test-WOZ-waarden</b>. Er is niets opgeslagen.</span><button type="button" class="btn btn-sm" data-wt-reset-top>↺ Echte waarden</button>` : '';
  }
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-wt-reset-top]')) { mgUi.wozTest = null; mgUi.wozTestGrowth = null; render(); }
    const link = ev.target.closest('[data-open-form]');
    if (link) { const d = $('#mg-form details'); if (d) d.open = true; }
  });

  function drawMortgage() {
    const host = $('#mg-chart');
    const y = mgCalc();
    if (!host || !y) return;
    if (!host.dataset.built) {
      host.dataset.built = '1';
      host.innerHTML = `
        <div class="card-title"><h2>Verloop</h2><span class="sub">van ${fmtDate(y.first, true)} tot ${fmtDate(y.m.end, true)}</span></div>
        <h3 class="mg-sub">Restschuld</h3>
        <div class="chart-wrap" id="mg-c1"></div>
        <h3 class="mg-sub">Betaald per jaar</h3>
        <div class="legend mg-legend">
          <div class="li"><span class="dot" style="background:var(--series-1)"></span><span>Aflossing</span></div>
          <div class="li"><span class="dot" style="background:var(--series-2)"></span><span>Rente</span></div>
        </div>
        <div class="chart-wrap" id="mg-c2"></div>`;
    }
    const kFmt = (v) => (v >= 1000 ? `${(v / 1000).toLocaleString('nl-NL')}k` : v);
    const todayIso = iso(today());

    // ---- grafiek 1: restschuld per maand ----
    {
      const el = $('#mg-c1');
      const W = Math.max(300, el.clientWidth || 600);
      const H2 = 220;
      const m = { l: 48, r: 16, t: 14, b: 28 };
      const pts = [{ d: y.m.start, v: y.m.amount }, ...y.rows.map((r) => ({ d: iso(new Date(parseISO(r.date).getFullYear(), parseISO(r.date).getMonth() + 1, 0, 12)), v: r.balance }))];
      const t0 = parseISO(pts[0].d).getTime(), t1 = parseISO(pts[pts.length - 1].d).getTime();
      const X = (d) => m.l + ((parseISO(d).getTime() - t0) / (t1 - t0)) * (W - m.l - m.r);
      const ystep = niceStep(y.m.amount / 4);
      const yMax = Math.ceil(y.m.amount / ystep) * ystep;
      const Y = (v) => H2 - m.b - (v / yMax) * (H2 - m.t - m.b);
      const yTicks = []; for (let v = 0; v <= yMax + 0.1; v += ystep) yTicks.push(v);
      const y0 = parseISO(y.m.start).getFullYear(), y1 = parseISO(y.m.end).getFullYear();
      const xTicks = []; for (let yy = Math.ceil(y0 / 5) * 5; yy <= y1; yy += 5) xTicks.push(yy);
      const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.d).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
      const area = `${line}L${X(pts[pts.length - 1].d).toFixed(1)},${Y(0)}L${X(pts[0].d).toFixed(1)},${Y(0)}Z`;
      const marks = [
        todayIso > y.m.start && todayIso < y.m.end ? { d: todayIso, label: 'nu' } : null,
        y.m.fixedUntil < y.m.end ? { d: y.m.fixedUntil, label: 'einde rentevast' } : null,
      ].filter(Boolean);
      el.innerHTML = `
        <svg viewBox="0 0 ${W} ${H2}" style="height:${H2}px" role="img" aria-label="Restschuld van ${eur0(y.m.amount)} in ${y1} naar nul">
          <g class="grid">${yTicks.map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/>`).join('')}</g>
          <g class="axis">
            ${yTicks.map((v) => `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${kFmt(v)}</text>`).join('')}
            ${xTicks.map((yy) => `<text x="${X(`${yy}-01-01`)}" y="${H2 - 8}" text-anchor="middle">${yy}</text>`).join('')}
          </g>
          <path d="${area}" fill="color-mix(in srgb, var(--series-1) 14%, transparent)" stroke="none"/>
          <path class="series" d="${line}" stroke="var(--series-1)"/>
          ${marks.map((mk) => `<g class="goal"><line x1="${X(mk.d)}" x2="${X(mk.d)}" y1="${m.t}" y2="${H2 - m.b}"/><text x="${X(mk.d) + 4}" y="${m.t + 10}">${mk.label}</text></g>`).join('')}
          <line class="crosshair" id="mg-xh" y1="${m.t}" y2="${H2 - m.b}" style="display:none"/>
          <circle id="mg-dot" r="4.5" fill="var(--series-1)" stroke="var(--surface-1)" stroke-width="2" style="display:none"/>
          <rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H2 - m.t - m.b}" fill="transparent" id="mg-hit1"/>
        </svg>
        <div class="tooltip" id="mg-tip1"></div>`;
      const svg = $('svg', el), tip = $('#mg-tip1'), xh = $('#mg-xh'), dot = $('#mg-dot');
      hoverable($('#mg-hit1'), (ev) => {
        const r = svg.getBoundingClientRect();
        const mx = ((ev.clientX - r.left) / r.width) * W;
        const tt = t0 + clamp((mx - m.l) / (W - m.l - m.r), 0, 1) * (t1 - t0);
        let i = pts.findIndex((p) => parseISO(p.d).getTime() >= tt); if (i < 0) i = pts.length - 1;
        const p = pts[i];
        xh.setAttribute('x1', X(p.d)); xh.setAttribute('x2', X(p.d)); xh.style.display = '';
        dot.setAttribute('cx', X(p.d)); dot.setAttribute('cy', Y(p.v)); dot.style.display = '';
        const row = y.rows[i - 1];
        tip.innerHTML = `<div class="t">${i === 0 ? `Passeren ${fmtDate(p.d, true)}` : `Eind ${fmtMonth(parseISO(p.d))}`}</div>
          <div class="r"><span>Restschuld</span><b class="num">${eur0(p.v)}</b></div>
          ${row ? `<div class="r"><span>Rente deze maand</span><b class="num">${eur(r2(row.interest))}</b></div><div class="r"><span>Aflossing deze maand</span><b class="num">${eur(r2(row.principal))}</b></div><div class="r"><span>Rente</span><b class="num">${fmtPct(row.rate)}</b></div>` : ''}`;
        const px = (X(p.d) / W) * r.width;
        tip.style.left = `${px > r.width / 2 ? px - 232 : px + 12}px`;
        tip.style.top = '10px';
        tip.classList.add('show');
      }, () => { tip.classList.remove('show'); xh.style.display = 'none'; dot.style.display = 'none'; });
    }

    // ---- grafiek 2: rente en aflossing per jaar (gestapeld) ----
    {
      const el = $('#mg-c2');
      const W = Math.max(300, el.clientWidth || 600);
      const H2 = 220;
      const m = { l: 48, r: 16, t: 14, b: 28 };
      const ys = y.years;
      const maxV = Math.max(...ys.map((r) => r.interest + r.principal), 1);
      const ystep = niceStep(maxV / 4);
      const yMax = Math.ceil((maxV * 1.02) / ystep) * ystep;
      const Y = (v) => H2 - m.b - (v / yMax) * (H2 - m.t - m.b);
      const slot = (W - m.l - m.r) / ys.length;
      const bw = Math.max(3, slot - 2);
      const X = (i) => m.l + i * slot + (slot - bw) / 2;
      const yTicks = []; for (let v = 0; v <= yMax + 0.1; v += ystep) yTicks.push(v);
      const rad = Math.min(4, bw / 2);
      // afgeronde bovenkant op het bovenste segment, onderkant recht op de basislijn
      const topRounded = (x, y0, w, h) => (h <= rad ? `M${x},${y0 + h}V${y0}H${x + w}V${y0 + h}Z`
        : `M${x},${y0 + h}V${y0 + rad}Q${x},${y0} ${x + rad},${y0}H${x + w - rad}Q${x + w},${y0} ${x + w},${y0 + rad}V${y0 + h}Z`);
      const curYear = today().getFullYear();
      const bars = ys.map((r, i) => {
        const x = X(i);
        const yP = Y(r.principal), hP = Y(0) - yP;
        const yI = Y(r.principal + r.interest), hI = Math.max(0, yP - yI - 2);
        return `<g class="mg-bar${r.year === curYear ? ' cur' : ''}" data-i="${i}">
          <rect x="${x}" y="${yP}" width="${bw}" height="${Math.max(0, hP)}" fill="var(--series-1)"/>
          ${hI > 0 ? `<path d="${topRounded(x, yI, bw, hI)}" fill="var(--series-2)"/>` : ''}
          <rect x="${m.l + i * slot}" y="${m.t}" width="${slot}" height="${H2 - m.t - m.b}" fill="transparent" class="hit"/>
        </g>`;
      }).join('');
      const tickEvery = ys.length > 20 ? 5 : ys.length > 10 ? 2 : 1;
      el.innerHTML = `
        <svg viewBox="0 0 ${W} ${H2}" style="height:${H2}px" role="img" aria-label="Rente en aflossing per jaar; de rente daalt en de aflossing stijgt">
          <g class="grid">${yTicks.map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/>`).join('')}</g>
          <g class="axis">
            ${yTicks.map((v) => `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${kFmt(v)}</text>`).join('')}
            ${ys.map((r, i) => (r.year % tickEvery === 0 ? `<text x="${X(i) + bw / 2}" y="${H2 - 8}" text-anchor="middle">${r.year}</text>` : '')).join('')}
          </g>
          ${bars}
        </svg>
        <div class="tooltip" id="mg-tip2"></div>`;
      const svg = $('svg', el), tip = $('#mg-tip2');
      for (const g of $$('.mg-bar', el)) {
        hoverable(g, () => {
          const r = ys[+g.dataset.i];
          const rect = svg.getBoundingClientRect();
          tip.innerHTML = `<div class="t">${r.year}${r.months < 12 ? ` (${r.months} maanden)` : ''}</div>
            <div class="r"><span><span class="dot" style="background:var(--series-2)"></span>Rente</span><b class="num">${eur0(r.interest)}</b></div>
            <div class="r"><span><span class="dot" style="background:var(--series-1)"></span>Aflossing</span><b class="num">${eur0(r.principal)}</b></div>
            <div class="r"><span>Fiscaal voordeel</span><b class="num">${signed(Math.round(r.benefit))}</b></div>
            <div class="r"><span>Restschuld eind jaar</span><b class="num">${eur0(r.balance)}</b></div>`;
          const px = ((X(+g.dataset.i) + bw / 2) / W) * rect.width;
          tip.style.left = `${px > rect.width / 2 ? px - 232 : px + 12}px`;
          tip.style.top = '10px';
          tip.classList.add('show');
          $$('.mg-bar', el).forEach((b) => b.classList.toggle('dim', b !== g));
        }, () => { tip.classList.remove('show'); $$('.mg-bar', el).forEach((b) => b.classList.remove('dim')); });
      }
    }
  }

  function renderMortgageYears(y) {
    const curYear = today().getFullYear();
    const anyAssumed = y.years.some((r) => r.assumed);
    const lastKnown = Math.max(...Object.keys(H.TAX).map(Number));
    $('#mg-years').innerHTML = `
      <div class="card-title"><h2>Per jaar</h2><span class="sub">bedragen per kalenderjaar</span></div>
      <div class="table-scroll">
        <table class="proj-table mg-table">
          <thead><tr>
            <th>Jaar</th>
            <th class="r">Restschuld<div class="hint">eind jaar</div></th>
            <th class="r">Rente</th>
            <th class="r">Aflossing</th>
            <th class="r">Fiscaal voordeel</th>
            <th class="r">Maandlast<div class="hint">bruto</div></th>
            <th class="r">Maandlast<div class="hint">netto</div></th>
          </tr></thead>
          <tbody>${y.years.map((r) => `<tr class="${r.year === curYear ? 'cur' : ''}${r.year < curYear ? ' past' : ''}">
            <td>${r.year}${r.months < 12 ? ` <span class="hint">${r.months} mnd</span>` : ''}${r.assumed ? '<sup class="hint">*</sup>' : ''}</td>
            <td class="r num">${eur0(r.balance)}</td>
            <td class="r num">${eur0(r.interest)}</td>
            <td class="r num">${eur0(r.principal)}</td>
            <td class="r num${r.benefit < 0 ? ' neg' : ''}">${signed(Math.round(r.benefit))}</td>
            <td class="r num">${eur0(r.grossMonthly)}</td>
            <td class="r num"><b>${eur0(r.netMonthly)}</b></td>
          </tr>`).join('')}</tbody>
          <tfoot><tr>
            <td>Totaal</td><td></td>
            <td class="r num">${eur0(sum(y.years, (r) => r.interest))}</td>
            <td class="r num">${eur0(sum(y.years, (r) => r.principal))}</td>
            <td class="r num">${signed(Math.round(sum(y.years, (r) => r.benefit)))}</td>
            <td></td><td></td>
          </tr></tfoot>
        </table>
      </div>
      <div class="hint mg-notes">
        <p><b>Fiscaal voordeel</b> = (betaalde rente${y.m.costs ? ' + aftrekbare kosten in het eerste jaar' : ''} − eigenwoningforfait) × aftrektarief, volgens de verdeling en schijven bij de rekentool hieronder. Negatief betekent: het forfait is hoger dan de rente, dan betalen jullie per saldo belasting.</p>
        <p><b>Maandlast netto</b> = bruto maandlast − fiscaal voordeel per maand.${y.years[0].months < 12 ? ` In ${y.years[0].year} telt ook de rente over de gebroken periode (${eur(y.broken)}, passeren tot ${fmtDate(y.first)}) mee in de rente.` : ''}</p>
        ${y.m.fixedUntil < y.m.end ? `<p>Na ${fmtDate(y.m.fixedUntil, true)} is gerekend met ${fmtPct(y.m.rateAfter)} rente${y.m.rateAfter === y.m.rate ? ' (dezelfde rente; de echte rente is dan nog niet bekend)' : ''}.</p>` : ''}
        ${anyAssumed ? `<p>* Voor jaren na ${lastKnown} zijn de tarieven van ${lastKnown} gebruikt.</p>` : ''}
        <p>Voor jaren zonder ingevulde WOZ-waarde is de laatst bekende waarde gebruikt${Number(y.m.wozGrowth) ? `, met ${fmtPct(Number(y.m.wozGrowth), 1)} stijging per jaar` : ''}.</p>
        ${!Object.keys(H.wozValuesOf(y.m)).length ? '<p class="warn">Vul de WOZ-waarde in bij Gegevens van de lening; zonder WOZ-waarde is het eigenwoningforfait € 0 en valt het fiscaal voordeel te hoog uit.</p>' : ''}
      </div>`;
  }

  function renderMortgageTool() {
    const host = $('#mg-tool');
    const m = mgEffective();
    const y = mgCalc();
    const t = today();
    const years = y.years.map((r) => r.year).filter((yy) => yy >= t.getFullYear() - 1 && yy <= t.getFullYear() + 1);
    if (mgUi.year == null || !years.includes(mgUi.year)) mgUi.year = years.includes(t.getFullYear() + (t.getMonth() >= 9 ? 1 : 0)) ? t.getFullYear() + (t.getMonth() >= 9 ? 1 : 0) : years[years.length - 1];
    const yr = mgUi.year;
    const allYears = y.years.map((r) => r.year);
    if (mgUi.interestYear != null && !allYears.includes(mgUi.interestYear)) mgUi.interestYear = null;
    const iy = mgUi.interestYear ?? yr;
    const names = mgNames();
    const p = H.provisional(m, yr, names, iy);
    const nm = H.normalize(m).m;
    const tx = p.tax;
    const row = p.row;
    const other = p.interestYear !== yr;
    const total = sum(p.partners, (x) => x.monthBenefit);
    const totalActual = sum(p.actual, (x) => x.monthBenefit);
    const isStart = yr === y.startYear;
    const two = p.partners.length > 1;
    const bracketSel = (key, val, who) => `<select class="input" data-mg-tool="${key}" aria-label="Schijf van ${esc(who)}">
        <option value="s2" ${val !== 's1' ? 'selected' : ''}>Tweede schijf of hoger (${fmtPct(tx.max)})</option>
        <option value="s1" ${val === 's1' ? 'selected' : ''}>Eerste schijf (${fmtPct(tx.s1)})</option></select>`;
    const rowInt = (yy) => y.years.find((r) => r.year === yy)?.interest || 0;

    // vergelijking: opgegeven rente van een ander jaar tegenover de werkelijke rente
    // verschillen uit de afgeronde bedragen, zodat de getoonde som altijd klopt
    const diffM = Math.round(total) - Math.round(totalActual);
    const diffY = Math.round(p.declaredYear) - Math.round(p.actualYear);
    const settle = -diffY;
    const cmp = other ? `
      <h3 class="mg-sub">Rente van ${p.interestYear} opgeven in plaats van ${yr}</h3>
      <table class="proj-table mg-cmp">
        <thead><tr><th></th><th class="r">Werkelijke rente ${yr}</th><th class="r">Rente van ${p.interestYear} opgeven</th><th class="r">Verschil</th></tr></thead>
        <tbody>
          <tr><td>Betaalde hypotheekrente</td><td class="r num">${eur0(row.deductible)}</td><td class="r num">${eur0(p.declared)}</td><td class="r num">${signed(Math.round(p.declared - row.deductible))}</td></tr>
          <tr><td>Aftrekpost (rente − forfait)</td><td class="r num">${eur0(Math.max(0, row.deductible - row.forfait))}</td><td class="r num">${eur0(Math.max(0, p.declared - row.forfait))}</td><td class="r num">${signed(Math.round(Math.max(0, p.declared - row.forfait) - Math.max(0, row.deductible - row.forfait)))}</td></tr>
          <tr><td><b>Teruggaaf per maand</b></td><td class="r num">${eur0(totalActual)}</td><td class="r num"><b>${eur0(total)}</b></td><td class="r num"><b>${signed(diffM)}</b></td></tr>
          <tr><td>Teruggaaf per jaar</td><td class="r num">${eur0(p.actualYear)}</td><td class="r num">${eur0(p.declaredYear)}</td><td class="r num">${signed(diffY)}</td></tr>
        </tbody>
      </table>
      <div class="callout ${settle >= 0 ? '' : 'mg-callout-warn'}">${settle >= 0
        ? `Je krijgt in ${yr} <b class="num">${eur0(Math.abs(diffM))} per maand minder</b> voorschot. Bij de definitieve aanslag over ${yr} krijg je naar verwachting nog <b class="num">${eur0(settle)} terug</b>, in plaats van dat je moet bijbetalen. Zo heb je een buffer voor als de voorlopige aanslag te hoog blijkt (bijvoorbeeld door inkomen of heffingskortingen).`
        : `Je krijgt in ${yr} <b class="num">${eur0(Math.abs(diffM))} per maand meer</b> voorschot dan waar je recht op hebt. Bij de definitieve aanslag over ${yr} moet je naar verwachting <b class="num">${eur0(-settle)} terugbetalen</b>, mogelijk met belastingrente.`}</div>`
      : '';

    host.innerHTML = `
      <div class="card-title"><h2>Rekentool voorlopige aanslag</h2><span class="sub">maandelijkse teruggaaf van de Belastingdienst</span></div>
      <div class="mg-tool-ctl">
        <div class="field"><label for="mg-t-year">Belastingjaar</label>
          <select class="input" id="mg-t-year" data-mg-tool="year">${years.map((yy) => `<option ${yy === yr ? 'selected' : ''}>${yy}</option>`).join('')}</select></div>
        <div class="field"><label for="mg-t-iyear">Rente opgeven van</label>
          <select class="input" id="mg-t-iyear" data-mg-tool="interestYear">${allYears.map((yy) => `<option value="${yy}" ${yy === p.interestYear ? 'selected' : ''}>${yy === yr ? `${yy} (werkelijk)` : `${yy}`} · ${eur0(rowInt(yy))}</option>`).join('')}</select>
          <div class="hint">Om te testen; wordt niet opgeslagen.</div></div>
        <div class="field"><label for="mg-t-split">Verdeling van de aftrek</label>
          <input type="range" id="mg-t-split" data-mg-tool="split" min="0" max="100" step="5" value="${nm.split}" aria-label="Deel van ${esc(names[0])} in procenten">
          <div class="hint"><b>${esc(names[0])} ${nm.split}%</b> · <b>${esc(names[1])} ${100 - nm.split}%</b></div></div>
        <div class="field"><label>Schijf ${esc(names[0])}</label>${bracketSel('bracketA', nm.bracketA, names[0])}</div>
        <div class="field"><label>Schijf ${esc(names[1])}</label>${bracketSel('bracketB', nm.bracketB, names[1])}</div>
      </div>
      <div class="hint" style="margin:-6px 0 12px">Eerste schijf alleen als het belastbaar inkomen van die partner onder de grens van de eerste schijf blijft (in 2026 € 38.883). Fiscale partners mogen de aftrek vrij verdelen; zitten jullie allebei in de tweede schijf, dan maakt de verdeling voor het totaal niet uit.</div>

      <div class="callout mg-result">Verwachte teruggaaf in ${yr}${other ? ` met de rente van ${p.interestYear}` : ''}: <b class="num">${eur0(total)} per maand</b> (${eur0(total * 12)} per jaar)${two ? `, ${p.partners.map((x) => `${esc(x.name)} ${eur0(x.monthBenefit)}`).join(' en ')} per maand` : ''}.${other ? ` Met de werkelijke rente van ${yr}: ${eur0(totalActual)} per maand.` : ''}${tx.assumed ? ` <span class="hint">Tarieven ${yr} nog niet bekend; gerekend met ${tx.year}.</span>` : ''}</div>
      ${cmp}

      <h3 class="mg-sub">Dit vul je in bij de Belastingdienst${other ? ` <span class="hint">(met de rente van ${p.interestYear})</span>` : ''}</h3>
      <table class="proj-table mg-fill">
        <thead><tr><th>Vraag</th>${p.partners.map((x) => `<th class="r">${esc(x.name)}</th>`).join('')}${two ? '<th class="r">Samen</th>' : ''}</tr></thead>
        <tbody>
          <tr><td>WOZ-waarde van de woning<div class="hint">${row.wozExact ? `WOZ-beschikking ${yr} (waarde op 1 januari ${yr - 1}).` : row.wozFrom ? `Waarde op 1 januari ${yr - 1} nog niet ingevuld: geschat vanuit 1 januari ${row.wozFrom}. Pas aan zodra de WOZ-beschikking ${yr} binnen is.` : 'Nog geen WOZ-waarde ingevuld.'}</div></td>${p.partners.map(() => `<td class="r num">${row.woz > 0 ? eur0(row.woz) : '—'}</td>`).join('')}${two ? '<td></td>' : ''}</tr>
          <tr><td>Periode eigen woning</td>${p.partners.map(() => `<td class="r">${isStart ? `${fmtDate(nm.start)} – 31 dec` : 'hele jaar'}</td>`).join('')}${two ? '<td></td>' : ''}</tr>
          <tr><td><b>${other ? `Op te geven hypotheekrente (rente van ${p.interestYear})` : `Betaalde hypotheekrente in ${yr}`}</b><div class="hint">Ieder vult het eigen deel in.${other ? ` Werkelijk in ${yr}: ${eur0(row.deductible)}.` : isStart && row.costs ? ` Incl. ${eur0(row.costs)} aftrekbare kosten bij het afsluiten.` : ''}</div></td>${p.partners.map((x) => `<td class="r num"><b>${eur0(x.interest)}</b></td>`).join('')}${two ? `<td class="r num">${eur0(p.declared)}</td>` : ''}</tr>
          <tr><td>Eigenwoningforfait<div class="hint">Berekent de Belastingdienst zelf (${fmtPct(tx.ewf)} van de WOZ-waarde); ter controle.</div></td>${p.partners.map((x) => `<td class="r num">${eur0(x.forfait)}</td>`).join('')}${two ? `<td class="r num">${eur0(row.forfait)}</td>` : ''}</tr>
          <tr><td>Aftrekpost eigen woning<div class="hint">rente − forfait</div></td>${p.partners.map((x) => `<td class="r num">${eur0(Math.max(0, -x.saldo))}</td>`).join('')}${two ? `<td class="r num">${eur0(Math.max(0, p.declared - row.forfait))}</td>` : ''}</tr>
          <tr><td>Teruggaaf per maand<div class="hint">aftrekpost × ${[...new Set(p.partners.map((x) => fmtPct(x.rate)))].join(' / ')} ÷ 12</div></td>${p.partners.map((x) => `<td class="r num"><b>${eur0(x.monthBenefit)}</b></td>`).join('')}${two ? `<td class="r num"><b>${eur0(total)}</b></td>` : ''}</tr>
        </tbody>
      </table>
      <ol class="mg-steps">
        <li>Log in op <b>Mijn Belastingdienst</b> met DigiD${two ? ' (ieder met de eigen DigiD)' : ''}.</li>
        <li>Kies <b>Voorlopige aanslag ${yr} aanvragen of wijzigen</b>.</li>
        <li>Vul bij <b>eigen woning</b> de WOZ-waarde, de periode en je deel van de ${other ? 'op te geven' : 'betaalde'} hypotheekrente in, zoals in de tabel hierboven.</li>
        <li>Vul ook jullie verwachte inkomen in (loon, vakantiegeld en dergelijke): dat staat niet in dit dashboard.</li>
        <li>De Belastingdienst rekent de teruggaaf zelf uit en betaalt die per maand uit. Vraag je pas in de loop van ${yr} aan, dan wordt het bedrag over de resterende maanden verdeeld.</li>
      </ol>
      <div class="hint">Schatting: de Belastingdienst rekent met jullie hele inkomen en heffingskortingen, dus het echte bedrag kan iets afwijken. Na afloop van het jaar wordt het verrekend met de aangifte.${other ? ' Minder rente opgeven dan je betaalt mag: je krijgt dan per maand minder en de rest bij de aangifte. Meer opgeven dan je betaalt leidt tot terugbetalen.' : ''}</div>`;
  }

  /** Formulier met de gegevens van de lening; opslaan geldt voor jullie allebei */
  function renderMortgageForm() {
    const host = $('#mg-form');
    const m = mgData();
    const open = !m;
    if (!host.dataset.built) {
      host.dataset.built = '1';
      host.innerHTML = `
        <details class="mg-details" ${open ? 'open' : ''}>
          <summary><h2>Gegevens van de lening</h2><span class="sub" id="mg-form-sub"></span></summary>
          <p class="hint" style="margin-top:0">Deze gegevens worden alleen in jullie afgeschermde database opgeslagen, niet in de code van het dashboard.</p>
          <div class="mg-form">
            <div class="field"><label for="mg-amount">Oorspronkelijk bedrag</label><div class="money"><input class="input num" id="mg-amount" inputmode="decimal"></div></div>
            <div class="field"><label for="mg-type">Hypotheekvorm</label><select class="input" id="mg-type"><option value="annuiteit">Annuïteit</option><option value="lineair">Lineair</option></select></div>
            <div class="field"><label for="mg-start">Passeerdatum</label><input class="input" id="mg-start" type="date"></div>
            <div class="field"><label for="mg-end">Einddatum leningdeel</label><input class="input" id="mg-end" type="date"></div>
            <div class="field"><label for="mg-rate">Rente</label><div class="pct-input"><input class="input num" id="mg-rate" inputmode="decimal"><span>%</span></div></div>
            <div class="field"><label for="mg-fixed">Rente vast tot</label><input class="input" id="mg-fixed" type="date"></div>
            <div class="field"><label for="mg-rate-after">Rente daarna (aanname)</label><div class="pct-input"><input class="input num" id="mg-rate-after" inputmode="decimal" placeholder="zelfde"><span>%</span></div></div>
            <div class="field"><label for="mg-costs">Aftrekbare kosten bij afsluiten</label><div class="money"><input class="input num" id="mg-costs" inputmode="decimal" placeholder="0"></div><div class="hint">Advies, taxatie, hypotheekakte, NHG-provisie; alleen in het jaar van passeren.</div></div>
          </div>
          <h3 class="mg-sub">WOZ-waarde</h3>
          <p class="hint" style="margin-top:0">Van de WOZ-beschikking, per peildatum. Voeg elk jaar de nieuwe waarde toe; de wijziging telt pas na <b>Opslaan</b>.</p>
          <div id="mg-form-woz"></div>
          <div class="mg-form-foot"><button class="btn btn-primary" id="mg-save">Opslaan</button><span class="hint" id="mg-form-msg"></span></div>
        </details>`;
      const markDirty = () => { mgUi.dirty = true; $('#mg-form-msg').textContent = 'Nog niet opgeslagen'; };
      host.addEventListener('input', markDirty);
      wozListEvents($('#mg-form-woz'), 'fw',
        () => ({ vals: mgUi.formWoz, growth: mgUi.formGrowth }),
        (vals, growth, redraw) => { mgUi.formWoz = vals; mgUi.formGrowth = growth; markDirty(); if (redraw) renderFormWoz(); },
        true);
      $('#mg-save').addEventListener('click', saveMortgage);
    }
    $('#mg-form-sub').textContent = m ? `${eur0(m.amount)} · ${fmtPct(m.rate)} · ${fmtDate(m.start, true)} – ${fmtDate(m.end, true)}` : 'nog niet ingevuld';
    if (mgUi.dirty) return;
    const v = m || {};
    $('#mg-amount').value = v.amount ? String(v.amount).replace('.', ',') : '';
    $('#mg-type').value = v.type || 'annuiteit';
    $('#mg-start').value = v.start || '';
    $('#mg-end').value = v.end || '';
    $('#mg-rate').value = pctIn(v.rate);
    $('#mg-fixed').value = v.fixedUntil || '';
    $('#mg-rate-after').value = v.rateAfter != null && v.rateAfter !== v.rate ? pctIn(v.rateAfter) : '';
    $('#mg-costs').value = v.costs ? String(v.costs).replace('.', ',') : '';
    mgUi.formWoz = H.wozValuesOf(v);
    mgUi.formGrowth = Number(v.wozGrowth) || 0;
    renderFormWoz();
  }
  const renderFormWoz = () => { $('#mg-form-woz').innerHTML = wozListHtml('fw', mgUi.formWoz, mgUi.formGrowth); };

  function saveMortgage() {
    // een ingetypte maar nog niet toegevoegde WOZ-waarde alsnog meenemen
    const ny = Number($('#fw-new-year')?.value), nv = parseAmount($('#fw-new-val')?.value || '');
    if (ny > 1990 && ny < 2200 && nv > 0) mgUi.formWoz = { ...mgUi.formWoz, [ny]: nv };
    const { woz, wozYear, ...old } = mgData() || {};
    const val = (id) => $(id).value.trim();
    const next = {
      ...old,
      amount: parseAmount(val('#mg-amount')),
      type: val('#mg-type') === 'lineair' ? 'lineair' : 'annuiteit',
      start: val('#mg-start'),
      end: val('#mg-end'),
      rate: parsePct(val('#mg-rate')),
      fixedUntil: val('#mg-fixed') || val('#mg-end'),
      rateAfter: val('#mg-rate-after') === '' ? null : parsePct(val('#mg-rate-after')),
      costs: parseAmount(val('#mg-costs')),
      wozValues: { ...mgUi.formWoz },
      wozGrowth: Number(mgUi.formGrowth) || 0,
    };
    const chk = H.normalize(next);
    if (!chk.ok) { $('#mg-form-msg').innerHTML = `<span class="err">${esc(chk.errors.join(' '))}</span>`; return; }
    mgUi.dirty = false;
    dispatch('config', { settings: { mortgage: next } });
    $('#mg-form-msg').textContent = '';
    toast('Hypotheek opgeslagen (voor jullie allebei)');
    render();
  }

  /** Keuzes in de rekentool: jaar alleen op dit apparaat, verdeling en schijven gedeeld */
  document.addEventListener('input', (ev) => {
    const el = ev.target.closest?.('[data-mg-tool="split"]');
    if (!el) return;
    const names = mgNames();
    el.nextElementSibling.innerHTML = `<b>${esc(names[0])} ${el.value}%</b> · <b>${esc(names[1])} ${100 - el.value}%</b>`;
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target.closest?.('[data-mg-tool]');
    if (!el || !mgData()) return;
    const k = el.dataset.mgTool;
    if (k === 'year') { mgUi.year = Number(el.value); mgUi.interestYear = null; renderMortgageTool(); return; }
    if (k === 'interestYear') { mgUi.interestYear = Number(el.value) === mgUi.year ? null : Number(el.value); renderMortgageTool(); return; }
    const v = k === 'split' ? Number(el.value) : el.value;
    if (mgData()[k] === v) return;
    dispatch('config', { settings: { mortgage: { ...mgData(), [k]: v } } });
    toast('Opgeslagen (voor jullie allebei)');
    render();
  });

  /* ---------- verloop totaal gespaard & belegd ---------- */
  let trendRange = 'all';
  const RANGES = [['1m', '1 mnd', 1], ['3m', '3 mnd', 3], ['1y', '1 jaar', 12], ['all', 'Alles', 0]];
  /** Stand per dag (eind van elke dag met een boeking), teruggerekend uit het logboek */
  function trendPoints() {
    const kindOf = (id) => acc(id)?.kind;
    const t = totals();
    const cur = { inv: t.inv, pots: t.pots, free: r2(t.sav + t.un) };
    const live = state.log.filter((e) => !e.undone);
    const days = [...new Set(live.map((e) => e.date).filter(Boolean))].sort().reverse();
    const todayIso = iso(today());
    const pts = [];
    if (!days.length || days[0] < todayIso) pts.push({ d: todayIso, ...cur, mkt: 0 });
    for (const d of days) {
      const p = { d, ...cur, mkt: 0 };
      for (const e of live.filter((x) => x.date === d)) {
        for (const [id, v] of Object.entries(e.deltas || {})) {
          const k = kindOf(id) === 'invest' ? 'inv' : kindOf(id) === 'pot' ? 'pots' : 'free';
          cur[k] = r2(cur[k] - v);
          if (isMarket(e)) p.mkt = r2(p.mkt + v);
        }
        cur.free = r2(cur.free - (e.unalloc || 0));
      }
      pts.push(p);
    }
    return pts.reverse().map((p) => ({ ...p, tot: r2(p.inv + p.pots + p.free) }));
  }

  function renderTrend() {
    const host = $('#trend');
    if (!host) return;
    $('#trend-range').innerHTML = RANGES.map(([k, l]) => `<button class="chip" data-action="trend-range" data-v="${k}" aria-pressed="${k === trendRange}">${l}</button>`).join('');
    const all = trendPoints();
    let data = all;
    const rg = RANGES.find((r) => r[0] === trendRange);
    if (rg && rg[2]) {
      const c = new Date(today()); c.setMonth(c.getMonth() - rg[2]);
      const ci = iso(c);
      const before = all.filter((p) => p.d < ci).pop();
      data = all.filter((p) => p.d >= ci);
      if (before) data.unshift({ ...before, d: ci, mkt: 0 });
    }
    const series = [
      { key: 'inv', name: 'Beleggingsrekening', c: 'var(--series-1)' },
      { key: 'pots', name: 'Spaarpotjes', c: 'var(--series-2)' },
      { key: 'free', name: 'Vrij + te verdelen', c: 'var(--series-other)' },
    ];
    if (!data.length) { host.innerHTML = '<div class="chart-empty">Nog geen gegevens.</div>'; $('#trend-sum').innerHTML = ''; $('#trend-legend').innerHTML = ''; return; }
    const first = data[0], last = data[data.length - 1];
    const growth = r2(last.tot - first.tot);
    const mkt = r2(sum(data.slice(1), (p) => p.mkt));
    $('#trend-sum').innerHTML = `
      <div class="trend-sum">
        <div><div class="k">Totaal nu</div><div class="v num">${eur(last.tot)}</div></div>
        <div><div class="k">Groei sinds ${fmtDate(first.d)}</div><div class="v num ${growth < 0 ? 'neg' : ''}">${signed(growth)}</div></div>
        <div><div class="k">Waarvan inleg</div><div class="v num">${signed(r2(growth - mkt))}</div></div>
        <div><div class="k">Waarvan koers</div><div class="v num ${mkt < 0 ? 'neg' : ''}">${signed(mkt)}</div></div>
      </div>`;
    $('#trend-legend').innerHTML = [...series.map((s) => `<div class="li"><span class="dot" style="background:${s.c}"></span><span>${s.name}</span><span class="v num">${eur(last[s.key])}</span></div>`),
      `<div class="li"><span class="dash solid" style="border-color:var(--text-primary)"></span><span>Totaal</span><span class="v num">${eur(last.tot)}</span></div>`].join('');

    const W = Math.max(300, host.clientWidth || 600);
    const H = 260;
    const m = { l: 46, r: W < 480 ? 70 : 110, t: 14, b: 26 };
    const pts = data.map((d) => ({ ...d, t: parseISO(d.d).getTime() }));
    const x0 = pts[0].t;
    const x1 = Math.max(pts[pts.length - 1].t, x0 + 86400000 * 30);
    const maxV = Math.max(...pts.map((p) => p.tot), 1);
    const step = niceStep(maxV / 4);
    const yMax = Math.ceil((maxV * 1.05) / step) * step;
    const X = (t) => m.l + ((t - x0) / (x1 - x0)) * (W - m.l - m.r);
    const Y = (v) => H - m.b - (v / yMax) * (H - m.t - m.b);
    const yTicks = [];
    for (let v = 0; v <= yMax + 0.1; v += step) yTicks.push(v);
    // stapjes: een stand blijft gelijk tot de volgende boeking
    const verts = (f) => { const v = []; pts.forEach((p, i) => { if (i) v.push([X(p.t), Y(f(pts[i - 1]))]); v.push([X(p.t), Y(f(p))]); }); return v; };
    const poly = (v) => v.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
    const cum = [(p) => p.inv, (p) => p.inv + p.pots, (p) => p.tot];
    const areas = series.map((s, i) => {
      const top = verts(cum[i]);
      const bot = verts(i ? cum[i - 1] : () => 0).reverse();
      return `<path class="area" d="${poly(top)}${poly(bot).replace(/^M/, 'L')}Z" fill="${s.c}"/>`;
    }).join('');
    const xT = [pts[0].t, pts[pts.length - 1].t];
    if (X(xT[1]) - X(xT[0]) < 90) xT.pop();
    const kFmt = (v) => (v >= 1000 ? `${(v / 1000).toLocaleString('nl-NL')}k` : v);
    const lx = X(pts[pts.length - 1].t) + 8;
    host.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="height:${H}px" role="img" aria-label="Verloop van het totaal gespaard en belegd, opgebouwd uit beleggingsrekening, spaarpotjes en vrij geld">
        <g class="grid">${yTicks.map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/>`).join('')}</g>
        <g class="axis">
          ${yTicks.map((v) => `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${kFmt(v)}</text>`).join('')}
          ${xT.map((t, i) => `<text x="${X(t)}" y="${H - 6}" text-anchor="${i ? 'end' : 'start'}">${fmtDate(new Date(t))}</text>`).join('')}
        </g>
        ${areas}
        <path class="series" d="${poly(verts((p) => p.tot))}" stroke="var(--text-primary)"/>
        <circle cx="${X(pts[pts.length - 1].t)}" cy="${Y(last.tot)}" r="4" fill="var(--text-primary)" stroke="var(--surface-1)" stroke-width="2"/>
        <text class="endlabel" x="${lx}" y="${Y(last.tot) + 4}">Totaal</text>
        <text class="endlabel" x="${lx}" y="${Y(last.tot) + 19}" font-weight="400" fill="var(--text-secondary)">${W < 480 ? kFmt(Math.round(last.tot / 100) * 100) : eur(last.tot)}</text>
        <line class="crosshair" id="xh" y1="${m.t}" y2="${H - m.b}" style="display:none"/>
        <rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent" id="trend-hit"/>
      </svg>
      ${all.length < 3 ? '<div class="hint" style="margin-top:4px">Het verloop groeit mee: elke dag met een boeking wordt een stap in de grafiek.</div>' : ''}
      <div class="tooltip" id="trend-tip"></div>`;
    const svg = $('svg', host), tip = $('#trend-tip'), xh = $('#xh');
    hoverable($('#trend-hit'), (ev) => {
      const r = svg.getBoundingClientRect();
      const mx = ((ev.clientX - r.left) / r.width) * W;
      let best = pts[0];
      for (const p of pts) if (X(p.t) <= mx + 0.5) best = p;
      xh.setAttribute('x1', X(best.t)); xh.setAttribute('x2', X(best.t)); xh.style.display = '';
      tip.innerHTML = `<div class="t">${fmtDate(best.d, true)}</div>${[...series].reverse().map((s) => `<div class="r"><span><span class="dot" style="background:${s.c}"></span>${s.name}</span><b class="num">${eur(best[s.key])}</b></div>`).join('')}<div class="r"><span>Totaal</span><b class="num">${eur(best.tot)}</b></div>`;
      const px = (X(best.t) / W) * r.width;
      tip.style.left = `${px > r.width / 2 ? px - 232 : px + 12}px`;
      tip.style.top = '10px';
      tip.classList.add('show');
    }, () => { tip.classList.remove('show'); xh.style.display = 'none'; });
  }

  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }

  /* ---------- plannen, actiepunten, afspraken ---------- */
  function pendingWhen(p) {
    const t = iso(today());
    const rep = p.repeat ? `<span class="repeat-tag">🔁 ${esc(repeatText(p))}</span> ` : '';
    if (!p.date) return 'Datum nog open';
    if (p.date <= t) return `${rep}<b style="color:var(--warning-ink)">${p.repeat ? 'Deze keer' : 'Gepland op'} ${fmtDate(p.date)} · is dit gedaan?</b>`;
    return `${rep}${p.repeat ? 'Volgende keer' : 'Gepland op'} ${fmtDate(p.date, true)}`;
  }
  function renderPending() {
    const items = state.pending.slice().sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
    const inv = investAcc();
    $('#pending').innerHTML = items.length ? items.map((p) => `
      <li>
        <div class="grow">
          <div><b>${esc(p.label)}</b></div>
          <div class="s">${pendingWhen(p)}</div>
          <div class="s">${esc(sourceLabel(p))} → ${esc(splitsText(p))}</div>
          ${p.note ? `<div class="s">${esc(p.note)}</div>` : ''}
          <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
            <button class="btn btn-sm" data-action="exec-pending" data-id="${p.id}">✓ Gedaan — toevoegen</button>
            <button class="btn btn-sm" data-action="edit-pending" data-id="${p.id}">Aanpassen</button>
            <button class="btn btn-sm btn-ghost" data-action="del-pending" data-id="${p.id}">Verwijderen</button>
          </div>
        </div>
        <span class="amt num">${eur(p.amount)}</span>
      </li>`).join('') + `<li><div class="grow s">Fictieve stand beleggingsrekening na eenmalige plannen</div><span class="amt num">${eur(inv.balance + pendingFor(inv.id))}</span></li>`
      : '<li><span class="s">Geen geplande overboekingen.</span></li>';
  }

  function renderTodos() {
    const t = iso(today());
    const items = state.todos.slice().sort((a, b) => (a.done - b.done) || (a.due || '9999').localeCompare(b.due || '9999'));
    $('#todos').innerHTML = items.length ? items.map((x) => `
      <li>
        <input type="checkbox" class="check" data-action="toggle-todo" data-id="${x.id}" ${x.done ? 'checked' : ''} aria-label="Afgerond">
        <div class="grow">
          <div class="${x.done ? 'done' : ''}">${esc(x.text)}</div>
          <div class="s">${esc(x.owner || 'Samen')}${x.due ? ` · ${!x.done && x.due < t ? '<b style="color:var(--critical-ink)">verlopen ' : 'uiterlijk '}${fmtDate(x.due)}${!x.done && x.due < t ? '</b>' : ''}` : ''}</div>
        </div>
        <button class="btn btn-ghost btn-sm" data-action="del-todo" data-id="${x.id}" aria-label="Verwijderen">✕</button>
      </li>`).join('') : '<li><span class="s">Niets meer te doen 🎉</span></li>';
  }

  function renderRules() {
    const s = state.settings;
    const prio = pots().map((p) => p.name.toLowerCase()).join(' → ');
    const rules = [
      `Elke ${s.creditDay}e komt ${eur(s.monthlyAmount)} op de spaarrekening; die verdelen we samen (per maand of per twee maanden).`,
      ...(recurringPerMonth(investAcc().id) > 0 ? [`Vaste inleg beleggingsrekening: ${eur(recurringPerMonth(investAcc().id))} per maand, los van het maandbedrag.`] : []),
      `Prioriteit potjes: ${prio}.`,
      ...state.rules,
    ];
    $('#rules').innerHTML = rules.map((r, i) => `<li><span class="n">${i + 1}</span><span class="grow">${esc(r)}</span></li>`).join('');
  }

  function renderHistory() {
    const sel = $('#hist-filter');
    const cur = sel.value || '';
    sel.innerHTML = `<option value="">Alle rekeningen</option><option value="__un">Te verdelen</option>` +
      ordered().map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('');
    sel.value = cur;
    const rows = state.log.filter((e) => !cur || (cur === '__un' ? e.unalloc : e.deltas?.[cur] !== undefined));
    const name = (id) => esc(acc(id)?.name || id);
    $('#history').innerHTML = rows.length ? `
      <table>
        <thead><tr><th>Datum</th><th>Omschrijving</th><th>Effect</th><th></th></tr></thead>
        <tbody>${rows.map((e) => {
          const fx = Object.entries(e.deltas || {}).filter(([, v]) => v).map(([id, v]) => `<div><span class="${v > 0 ? 'pos' : 'neg'} num">${signed(v)}</span> ${name(id)}</div>`);
          if (e.unalloc) fx.push(`<div><span class="${e.unalloc > 0 ? 'pos' : 'neg'} num">${signed(e.unalloc)}</span> te verdelen</div>`);
          return `<tr class="${e.undone ? 'undone' : ''}">
            <td class="num" style="white-space:nowrap">${fmtDate(e.date, true)}</td>
            <td><div>${esc(e.title)} <span class="tag">${esc(e.who)}</span></div>${e.note ? `<div class="s" style="color:var(--text-secondary);font-size:12px">${esc(e.note)}</div>` : ''}</td>
            <td>${fx.join('') || '<span style="color:var(--text-muted)">—</span>'}</td>
            <td class="r">${e.type !== 'start' && !e.undone ? `<button class="btn btn-ghost btn-sm" data-action="undo" data-id="${e.id}" title="Ongedaan maken">↶</button>` : e.undone ? '<span class="tag">teruggedraaid</span>' : ''}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>` : '<div class="chart-empty">Geen boekingen.</div>';
  }

  /* ==========================================================================
     Dialoog: verdelen
     ========================================================================== */
  let draft = {};
  function openDistribute() {
    if (state.unallocated <= 0) { toast('Er staat niets te verdelen.'); return; }
    draft = {};
    const dlg = $('#dlg-distribute');
    const rows = ordered();
    dlg.innerHTML = `
      <div class="modal-head"><h2>Verdelen</h2><button class="btn btn-ghost btn-icon" data-action="close" aria-label="Sluiten">✕</button></div>
      <div class="modal-body">
        <div class="dist-summary" id="dist-summary"></div>
        ${rows.map((a) => `
          <div class="dist-row" data-id="${a.id}" style="--id-color:${color(a)}">
            <div class="info">
              <div class="emoji" aria-hidden="true">${esc(a.emoji)}</div>
              <div style="min-width:0"><div class="nm">${esc(a.name)}</div><div class="ctx" data-ctx></div></div>
            </div>
            <div class="ctrl">
              <button class="btn btn-sm btn-icon" data-action="d-step" data-id="${a.id}" data-v="-25" aria-label="25 euro minder">−</button>
              <div class="money"><input class="input num" inputmode="decimal" data-d-input="${a.id}" value="" placeholder="0" aria-label="Bedrag naar ${esc(a.name)}"></div>
              <button class="btn btn-sm btn-icon" data-action="d-step" data-id="${a.id}" data-v="25" aria-label="25 euro meer">+</button>
            </div>
            <div class="quick" data-quick></div>
          </div>`).join('')}
      </div>
      <div class="modal-foot">
        <input class="input" id="dist-note" placeholder="Notitie (optioneel), bijv. 'december'" style="flex:1;min-width:180px">
        <div style="display:flex;gap:8px">
          <button class="btn" data-action="close">Annuleren</button>
          <button class="btn btn-primary" id="dist-book" data-action="d-book">Verdeling boeken</button>
        </div>
      </div>`;
    dlg.showModal();
    updateDist(true);
  }

  function updateDist(full = false) {
    const total = state.unallocated;
    const used = sum(Object.values(draft));
    const left = r2(total - used);
    const inv = investAcc();
    const segs = ordered().filter((a) => draft[a.id] > 0);
    $('#dist-summary').innerHTML = `
      <div class="nums">
        <div><div class="hint">Nog te verdelen</div><div class="left num ${left < 0 ? 'neg' : left === 0 ? 'zero' : ''}">${eur(left)}</div></div>
        <div style="text-align:right"><div class="hint">Verdeeld</div><div class="num" style="font-weight:600">${eur(used)} van ${eur(total)}</div></div>
      </div>
      <div class="seg" style="height:12px;background:var(--track);border-radius:999px" aria-hidden="true">
        ${segs.map((a) => `<div style="flex:${draft[a.id]} 0 0;background:${color(a)}" title="${esc(a.name)}: ${eur(draft[a.id])}"></div>`).join('')}
        ${left > 0 ? `<div style="flex:${left} 0 0;background:transparent"></div>` : ''}
      </div>
      <div class="dist-tools">
        <button class="chip" data-action="d-suggest">✨ Voorstel volgens afspraken</button>
        <button class="chip" data-action="d-rest" data-id="${inv.id}">Rest naar belegging</button>
        <button class="chip" data-action="d-clear">Alles op 0</button>
      </div>
      ${left < 0 ? `<div class="hint err" style="margin-top:8px">Je verdeelt ${eur(-left)} meer dan er beschikbaar is.</div>` : ''}
      ${left > 0 && used > 0 ? `<div class="hint" style="margin-top:8px">${eur(left)} blijft staan om later te verdelen.</div>` : ''}`;

    for (const row of $$('.dist-row')) {
      const a = acc(row.dataset.id);
      if (!a) { row.remove(); continue; }
      const v = draft[a.id] || 0;
      const after = r2(a.balance + v);
      row.classList.toggle('active', v > 0);
      const input = $('[data-d-input]', row);
      if (full || document.activeElement !== input) input.value = v ? String(v).replace('.', ',') : '';
      let ctx = `${eur(a.balance)}${v ? ` → <b>${eur(after)}</b>` : ''}`;
      if (hasTarget(a)) {
        const need = r2(a.target - after);
        if (a.targetType === 'goal') ctx += ` · ${pct((after / a.target) * 100)} van doel`;
        else if (need > 0) ctx += ` · nog ${eur(need)} tot ${a.targetType === 'min' ? 'minimum' : a.targetType === 'cap' ? 'dak' : 'max'}`;
        else if (need < 0 && a.targetType !== 'min') ctx += ` · <span style="color:var(--warning-ink)">${eur(-need)} boven ${a.targetType === 'cap' ? 'dak' : 'max'}</span>`;
        else ctx += a.targetType === 'min' ? ' · minimum gehaald ✓' : ' · vol ✓';
      } else if (a.monthly > 0) ctx += ` · richtbedrag ${eur(a.monthly)} p/m`;
      $('[data-ctx]', row).innerHTML = ctx;

      const q = [];
      if (hasTarget(a) && a.targetType !== 'goal') {
        const need = r2(a.target - a.balance);
        if (need > 0) q.push([`Tot ${a.targetType === 'min' ? 'minimum' : a.targetType === 'cap' ? 'dak' : 'max'} ${eur(need)}`, need]);
      }
      if (a.monthly > 0 && a.kind !== 'invest') {
        const room = hasTarget(a) && a.targetType !== 'min' ? r2(a.target - a.balance) : Infinity;
        if (room > 0) q.push([`Richtbedrag ${eur(Math.min(a.monthly, room))}`, Math.min(a.monthly, room)]);
      }
      if (!hasTarget(a) && a.kind === 'pot') q.push(['€ 50', 50], ['€ 100', 100], ['€ 250', 250]);
      if (left > 0) q.push([`+ rest ${eur(left)}`, r2(v + left)]);
      $('[data-quick]', row).innerHTML = q.map(([l, val]) => `<button class="chip" data-action="d-set" data-id="${a.id}" data-v="${val}">${esc(l)}</button>`).join('');
    }
    const book = $('#dist-book');
    book.disabled = left < 0 || used <= 0;
    book.textContent = used > 0 ? `Verdeling boeken (${eur(used)})` : 'Verdeling boeken';
  }

  function bookDistribution() {
    const deltas = {};
    for (const [id, v] of Object.entries(draft)) if (v > 0 && acc(id)) deltas[id] = r2(v);
    const used = sum(Object.values(deltas));
    if (!used) return;
    if (used > state.unallocated + 0.001) { toast(`Er staat nog maar ${eur(state.unallocated)} te verdelen (net bijgewerkt).`); updateDist(true); return; }
    const note = $('#dist-note').value.trim();
    const e = record({ type: 'distribute', title: 'Verdeling', note, deltas, unalloc: -used });
    freshCredits = [];
    $('#dlg-distribute').close();
    render();
    Object.keys(deltas).forEach((id) => { const el = $('#pot-' + id); if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); } });
    toast(`${eur(used)} verdeeld over ${Object.keys(deltas).length} ${Object.keys(deltas).length === 1 ? 'rekening' : 'rekeningen'}`, e.id);
  }

  /* ==========================================================================
     Dialoog: bedrag per rekening
     ========================================================================== */
  let amt = null;
  function openAmount(id, tab) {
    amt = { id, tab: tab || 'in', source: state.unallocated > 0 ? 'inbox' : 'extern', dest: 'spent', to: '', value: '', note: '' };
    renderAmount();
    $('#dlg-amount').showModal();
    setTimeout(() => $('#amt-value')?.focus(), 30);
  }
  function renderAmount() {
    const a = acc(amt.id);
    const isInv = a.kind === 'invest';
    const tabs = [['in', '＋ Erbij'], ['out', '− Eraf'], ['move', '⇄ Overboeken'], ['correct', isInv ? '📊 Waarde' : '✎ Corrigeren']];
    const others = ordered().filter((x) => x.id !== a.id);
    if (amt.tab === 'move' && !amt.to) amt.to = others[0]?.id || '';
    let body = '';
    if (amt.tab === 'in') {
      body = `
        <div class="field"><span class="lbl">Waar komt het vandaan?</span>
          <div class="chips">
            <button class="chip" data-action="amt-opt" data-k="source" data-v="inbox" aria-pressed="${amt.source === 'inbox'}">Uit ‘te verdelen’ (${eur(state.unallocated)})</button>
            <button class="chip" data-action="amt-opt" data-k="source" data-v="extern" aria-pressed="${amt.source === 'extern'}">Van buiten (vakantiegeld, teruggaaf, bonus…)</button>
          </div>
        </div>`;
    } else if (amt.tab === 'out') {
      body = `
        <div class="field"><span class="lbl">Waar gaat het heen?</span>
          <div class="chips">
            <button class="chip" data-action="amt-opt" data-k="dest" data-v="spent" aria-pressed="${amt.dest === 'spent'}">Uitgegeven / betaald</button>
            <button class="chip" data-action="amt-opt" data-k="dest" data-v="inbox" aria-pressed="${amt.dest === 'inbox'}">Terug naar ‘te verdelen’</button>
          </div>
        </div>`;
    } else if (amt.tab === 'move') {
      body = `
        <div class="field"><label for="amt-to">Naar</label>
          <select class="input" id="amt-to">${others.map((o) => `<option value="${o.id}" ${o.id === amt.to ? 'selected' : ''}>${esc(o.emoji)} ${esc(o.name)} (${eur(o.balance)})</option>`).join('')}</select>
        </div>`;
    }
    const isCorrect = amt.tab === 'correct';
    const label = isCorrect ? (isInv ? 'Actuele waarde volgens de bank/broker' : 'Werkelijke stand') : 'Bedrag';
    const presets = isCorrect ? '' : `<div class="chips" style="margin-top:8px">${[25, 50, 100, 250, 500].map((v) => `<button class="chip" data-action="amt-preset" data-v="${v}">${eur(v)}</button>`).join('')}
      ${amt.tab !== 'in' ? `<button class="chip" data-action="amt-preset" data-v="${a.balance}">Alles (${eur(a.balance)})</button>` : ''}
      ${amt.tab === 'in' && amt.source === 'inbox' && state.unallocated > 0 ? `<button class="chip" data-action="amt-preset" data-v="${state.unallocated}">Alles (${eur(state.unallocated)})</button>` : ''}</div>`;
    const hintIn = amt.tab === 'in' && amt.source === 'extern' && isInv ? '<div class="hint" style="margin-top:6px">💡 Teruggaaf Belastingdienst? Die gaat volgens afspraak altijd hierheen.</div>' : '';
    const hintCap = amt.tab === 'in' && hasTarget(a) && a.targetType === 'cap' && a.balance >= a.target ? `<div class="hint warn" style="margin-top:6px">⚠ Dit potje is vol (dak ${eur(a.target)}). Afspraak: potjes met een dak krijgen niets zolang ze vol zijn.</div>` : '';
    $('#dlg-amount').innerHTML = `
      <div class="modal-head"><h2>${esc(a.emoji)} ${esc(a.name)}</h2><button class="btn btn-ghost btn-icon" data-action="close" aria-label="Sluiten">✕</button></div>
      <div class="modal-body">
        <div class="seg-ctl" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-action="amt-tab" data-v="${k}" aria-pressed="${amt.tab === k}">${l}</button>`).join('')}</div>
        <div class="hint" style="margin:-6px 0 14px">Huidige stand: <b class="num">${eur(a.balance)}</b>${hasTarget(a) ? ` · ${esc(targetLabel(a))}` : ''}</div>
        ${body}
        <div class="field"><label for="amt-value">${label}</label>
          <div class="money big"><input class="input num" id="amt-value" inputmode="decimal" placeholder="${isCorrect ? String(a.balance).replace('.', ',') : '0'}" value="${esc(amt.value)}" autocomplete="off"></div>
          ${presets}${hintIn}${hintCap}
          <div class="hint" id="amt-preview" style="margin-top:8px"></div>
        </div>
        <div class="field"><label for="amt-note">Notitie (optioneel)</label><input class="input" id="amt-note" value="${esc(amt.note)}" placeholder="${amt.tab === 'out' ? 'bijv. nieuwe vaatwasser' : amt.tab === 'in' ? 'bijv. vakantiegeld mei' : ''}"></div>
      </div>
      <div class="modal-foot"><span class="hint">Geboekt door <b>${esc(currentName())}</b></span>
        <div style="display:flex;gap:8px"><button class="btn" data-action="close">Annuleren</button><button class="btn btn-primary" id="amt-save" data-action="amt-save">Opslaan</button></div>
      </div>`;
    updateAmountPreview();
  }
  function updateAmountPreview() {
    const a = acc(amt.id);
    const v = parseAmount(amt.value);
    let msg = '', ok = v > 0, err = '';
    if (amt.tab === 'in') {
      msg = `${eur(a.balance)} → <b>${eur(a.balance + v)}</b>`;
      if (amt.source === 'inbox' && v > state.unallocated) { err = `Er staat maar ${eur(state.unallocated)} te verdelen.`; ok = false; }
    } else if (amt.tab === 'out') {
      msg = `${eur(a.balance)} → <b>${eur(a.balance - v)}</b>`;
      if (v > a.balance) { err = 'Meer dan het saldo.'; ok = false; }
    } else if (amt.tab === 'move') {
      const to = acc($('#amt-to')?.value || amt.to);
      msg = to ? `${esc(a.name)} ${eur(a.balance - v)} · ${esc(to.name)} ${eur(to.balance + v)}` : '';
      if (v > a.balance) { err = 'Meer dan het saldo.'; ok = false; }
    } else {
      ok = String(amt.value).trim() !== '' && v >= 0;
      if (ok) { const d = r2(v - a.balance); msg = `Verschil: <b class="${d >= 0 ? 'pos' : 'neg'}">${signed(d)}</b>`; }
    }
    const el = $('#amt-preview');
    if (el) { el.innerHTML = err ? `<span class="err" style="color:var(--critical-ink)">${err}</span>` : msg; }
    const btn = $('#amt-save');
    if (btn) btn.disabled = !ok;
  }
  function saveAmount() {
    const a = acc(amt.id);
    const v = parseAmount(amt.value);
    const note = $('#amt-note').value.trim();
    let e;
    if (amt.tab === 'in') {
      e = record({ type: amt.source === 'inbox' ? 'distribute' : 'deposit', title: amt.source === 'inbox' ? `Naar ${a.name}` : `Storting ${a.name}`, note, deltas: { [a.id]: v }, unalloc: amt.source === 'inbox' ? -v : 0 });
    } else if (amt.tab === 'out') {
      e = record({ type: amt.dest === 'inbox' ? 'return' : 'withdraw', title: amt.dest === 'inbox' ? `Terug uit ${a.name}` : `Opname ${a.name}`, note, deltas: { [a.id]: -v }, unalloc: amt.dest === 'inbox' ? v : 0 });
    } else if (amt.tab === 'move') {
      const to = acc($('#amt-to').value);
      e = record({ type: 'transfer', title: `${a.name} → ${to.name}`, note, deltas: { [a.id]: -v, [to.id]: v } });
    } else {
      const d = r2(v - a.balance);
      if (!d) { $('#dlg-amount').close(); return; }
      e = record({ type: 'correct', title: a.kind === 'invest' ? 'Waardeverandering belegging' : `Correctie ${a.name}`, note, deltas: { [a.id]: d } });
    }
    $('#dlg-amount').close();
    render();
    const el = $('#pot-' + a.id); if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
    toast(`${e.title}: ${Object.values(e.deltas).map(signed).join(' / ')}`, e.id);
  }

  /* ==========================================================================
     Dialoog: extra binnengekomen / plannen / actiepunt
     ========================================================================== */
  function openSimple(html, onSubmit) {
    const dlg = $('#dlg-simple');
    dlg.innerHTML = html;
    dlg.showModal();
    dlg._submit = onSubmit;
    setTimeout(() => $('input', dlg)?.focus(), 30);
  }
  function openExtra() {
    const inv = investAcc();
    openSimple(`
      <div class="modal-head"><h2>Extra binnengekomen</h2><button class="btn btn-ghost btn-icon" data-action="close" aria-label="Sluiten">✕</button></div>
      <div class="modal-body">
        <div class="field"><span class="lbl">Wat is het?</span>
          <div class="chips" id="extra-kind">
            ${['Vakantiegeld', 'Bonus', 'Teruggaaf Belastingdienst', 'Overig'].map((k, i) => `<button class="chip" data-action="pick" data-v="${k}" aria-pressed="${i === 0}">${k}</button>`).join('')}
          </div>
          <div class="hint" id="extra-hint" style="margin-top:6px"></div>
        </div>
        <div class="field"><label for="extra-amt">Bedrag</label><div class="money big"><input class="input num" id="extra-amt" inputmode="decimal" placeholder="0"></div></div>
        <div class="field"><label for="extra-note">Notitie (optioneel)</label><input class="input" id="extra-note"></div>
      </div>
      <div class="modal-foot"><span class="hint">Komt bij ‘te verdelen’, tenzij anders afgesproken.</span>
        <div style="display:flex;gap:8px"><button class="btn" data-action="close">Annuleren</button><button class="btn btn-primary" data-action="submit">Toevoegen</button></div></div>`,
    () => {
      const kind = $('#extra-kind [aria-pressed="true"]').dataset.v;
      const v = parseAmount($('#extra-amt').value);
      if (!(v > 0)) { toast('Vul een bedrag in.'); return false; }
      const note = $('#extra-note').value.trim();
      let e;
      if (kind === 'Teruggaaf Belastingdienst') e = record({ type: 'deposit', title: 'Teruggaaf Belastingdienst', note: note || 'Volgens afspraak direct naar de beleggingsrekening.', deltas: { [inv.id]: v } });
      else e = record({ type: 'extra', title: kind, note, unalloc: v });
      render();
      toast(`${kind}: ${eur(v)} toegevoegd`, e.id);
      return true;
    });
    const hints = {
      'Vakantiegeld': 'Komt bij ‘te verdelen’. Tip: vul hiermee het vakantiepotje aan.',
      'Bonus': 'Komt bij ‘te verdelen’. Check jullie afspraken over een bonus voordat je hem verdeelt.',
      'Teruggaaf Belastingdienst': `Afspraak: gaat direct naar de ${inv.name}.`,
      'Overig': 'Komt bij ‘te verdelen’.',
    };
    const setHint = () => { $('#extra-hint').textContent = hints[$('#extra-kind [aria-pressed="true"]').dataset.v]; };
    setHint();
    $('#extra-kind').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-v]'); if (!b) return;
      $$('#extra-kind .chip').forEach((c) => c.setAttribute('aria-pressed', c === b)); setHint();
    });
  }

  /* ---------- planformulier: toevoegen en aanpassen ---------- */
  function destOptions(sel, exclude) {
    return ordered().filter((a) => a.id !== exclude).map((a) => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.emoji)} ${esc(a.name)}</option>`).join('') +
      `<option value="${UN}" ${sel === UN ? 'selected' : ''}>💶 Te verdelen (later verdelen)</option>`;
  }
  function splitRow(to, amount) {
    return `<div class="split-row">
      <select class="input" data-split-to aria-label="Naar rekening of potje">${destOptions(to)}</select>
      <div class="money"><input class="input num" data-split-amt inputmode="decimal" placeholder="0" value="${amount ? String(amount).replace('.', ',') : ''}" aria-label="Bedrag"></div>
      <button type="button" class="btn btn-ghost btn-icon" data-split-del aria-label="Bestemming verwijderen">✕</button>
    </div>`;
  }

  /** Formulier voor een nieuwe of bestaande planning (id = bestaande) */
  function openPendingForm(id, preset = {}) {
    const ex = id ? state.pending.find((x) => x.id === id) : null;
    const rep = ex ? ex.repeat || '' : preset.repeat || '';
    const src = ex?.source || { type: 'extern', kind: preset.kind || 'Overig' };
    const splits = ex?.splits?.length ? ex.splits : [{ to: investAcc().id, amount: '' }];
    openSimple(`
      <div class="modal-head"><h2>${ex ? 'Planning aanpassen' : 'Overboeking plannen'}</h2><button class="btn btn-ghost btn-icon" data-action="close" aria-label="Sluiten">✕</button></div>
      <div class="modal-body">
        <div class="field"><label for="p-label">Omschrijving</label><input class="input" id="p-label" value="${esc(ex?.label || preset.label || '')}" placeholder="bijv. Bonus maart"></div>
        <div class="field"><label for="p-date">Geplande datum (optioneel)</label><input class="input" type="date" id="p-date" value="${esc(ex?.date || (rep ? iso(nextCreditDate()) : ''))}">
          <div class="hint">Op en na deze datum vraagt het dashboard: <i>“Is dit gedaan?”</i></div></div>
        <div class="row2">
          <div class="field"><label for="p-repeat">Herhalen</label>
            <select class="input" id="p-repeat"><option value="">Eenmalig</option>${Object.entries(REPEATS).map(([k, v]) => `<option value="${k}" ${k === rep ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
          <div class="field" id="p-until-f"><label for="p-until">Tot en met (optioneel)</label><input class="input" type="date" id="p-until" value="${esc(ex?.until || '')}"></div>
        </div>
        <div class="hint" id="p-repeat-hint" style="margin:-6px 0 14px"></div>

        <div class="field"><span class="lbl">Waar komt het geld vandaan?</span>
          <div class="seg-ctl" id="p-srctype" style="margin-bottom:8px">
            <button type="button" data-v="extern" aria-pressed="${src.type === 'extern'}">💼 Van buiten</button>
            <button type="button" data-v="account" aria-pressed="${src.type === 'account'}">🏦 Van rekening / potje</button>
          </div>
          <div id="p-src-extern" ${src.type === 'extern' ? '' : 'hidden'}>
            <select class="input" id="p-kind" aria-label="Soort inkomsten">${SOURCE_KINDS.map((k) => `<option ${k === src.kind ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
          </div>
          <div id="p-src-account" ${src.type === 'account' ? '' : 'hidden'}>
            <select class="input" id="p-from" aria-label="Van rekening of potje">${ordered().map((a) => `<option value="${a.id}" ${a.id === src.id ? 'selected' : ''}>${esc(a.emoji)} ${esc(a.name)} (${eur(a.balance)})</option>`).join('')}</select>
          </div>
          <div class="hint" id="p-src-hint" style="margin-top:6px"></div>
        </div>

        <div class="field"><span class="lbl">Waar gaat het naartoe?</span>
          <div id="p-splits">${splits.map((x) => splitRow(x.to, x.amount)).join('')}</div>
          <button type="button" class="btn btn-sm" id="p-add-split" style="align-self:flex-start">+ Nog een rekening of potje</button>
          <div class="split-total" id="p-total"></div>
        </div>

        <div class="field"><label for="p-note">Notitie (optioneel)</label><input class="input" id="p-note" value="${esc(ex?.note || '')}"></div>
        <div class="hint">Geplande bedragen tellen mee in de fictieve stand (gearceerd in de balken). Bij <b>Gedaan — toevoegen</b> worden de bedragen direct op de juiste rekeningen en potjes gezet.</div>
      </div>
      <div class="modal-foot"><span></span><div style="display:flex;gap:8px"><button class="btn" data-action="close">Annuleren</button><button class="btn btn-primary" data-action="submit">${ex ? 'Opslaan' : 'Plannen'}</button></div></div>`,
    () => {
      const f = readPendingForm();
      if (f.error) { toast(f.error); return false; }
      const item = { id: ex?.id || uid(), label: f.label, date: f.date, source: f.source, splits: f.splits, note: f.note, repeat: f.repeat, until: f.until };
      if (ex?.repeat && f.repeat && ex.date === f.date) item.anchorDay = ex.anchorDay;
      dispatch(ex ? 'pending.update' : 'pending.add', { item });
      if (ex) localStorage.removeItem(snoozeKey(ex.id));
      render();
      if ($('#dlg-settings').open) { renderSettingsPending(); renderOverrides(); }
      toast(ex ? 'Planning bijgewerkt' : 'Overboeking gepland');
      return true;
    });

    const dlg = $('#dlg-simple');
    const update = () => {
      const r = $('#p-repeat').value;
      $('#p-until-f').hidden = !r;
      $('#p-repeat-hint').innerHTML = r
        ? `Na <b>Gedaan</b> schuift de planning door naar de volgende keer (${REPEATS[r].label.toLowerCase()}). Terugkerende bedragen tellen niet mee in de fictieve stand.`
        : '';
      const isExt = $('#p-srctype [aria-pressed="true"]').dataset.v === 'extern';
      $('#p-src-extern').hidden = !isExt;
      $('#p-src-account').hidden = isExt;
      const kind = $('#p-kind').value;
      const from = acc($('#p-from').value);
      $('#p-src-hint').textContent = isExt
        ? (kind === 'Teruggaaf Belastingdienst' ? 'Afspraak: een teruggaaf gaat naar de beleggingsrekening.' : 'Geld dat van buiten binnenkomt, zoals salaris of een bonus.')
        : `Het geld gaat van ${from?.name || '…'} af (nu ${eur(from?.balance || 0)}).`;
      const rows = $$('.split-row', dlg);
      rows.forEach((r) => { $('[data-split-del]', r).hidden = rows.length === 1; });
      const total = sum(rows, (r) => parseAmount($('[data-split-amt]', r).value));
      const clash = !isExt && rows.some((r) => $('[data-split-to]', r).value === $('#p-from').value);
      $('#p-total').innerHTML = `Totaal: <b class="num">${eur(total)}</b>${rows.length > 1 ? ` verdeeld over ${rows.length} bestemmingen` : ''}` +
        (clash ? ' · <span style="color:var(--critical-ink)">van en naar zijn hetzelfde</span>' : '') +
        (!isExt && from && total > from.balance ? ` · <span style="color:var(--warning-ink)">meer dan het huidige saldo</span>` : '');
    };
    $('#p-srctype').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-v]'); if (!b) return;
      $$('#p-srctype button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      update();
    });
    $('#p-kind').addEventListener('change', () => {
      if ($('#p-kind').value === 'Teruggaaf Belastingdienst') { const first = $('.split-row [data-split-to]', dlg); if (first) first.value = investAcc().id; }
      update();
    });
    $('#p-from').addEventListener('change', update);
    $('#p-repeat').addEventListener('change', () => {
      if ($('#p-repeat').value && !$('#p-date').value) $('#p-date').value = iso(nextCreditDate());
      update();
    });
    $('#p-add-split').addEventListener('click', () => {
      $('#p-splits').insertAdjacentHTML('beforeend', splitRow(UN, ''));
      update();
      $$('.split-row [data-split-amt]', dlg).pop().focus();
    });
    $('#p-splits').addEventListener('click', (ev) => {
      const del = ev.target.closest('[data-split-del]');
      if (del && $$('.split-row', dlg).length > 1) { del.closest('.split-row').remove(); update(); }
    });
    $('#p-splits').addEventListener('input', update);
    $('#p-splits').addEventListener('change', update);
    update();
  }

  function readPendingForm() {
    const dlg = $('#dlg-simple');
    const isExt = $('#p-srctype [aria-pressed="true"]').dataset.v === 'extern';
    const source = isExt ? { type: 'extern', kind: $('#p-kind').value } : { type: 'account', id: $('#p-from').value };
    const merged = {};
    for (const r of $$('.split-row', dlg)) {
      const to = $('[data-split-to]', r).value;
      const v = parseAmount($('[data-split-amt]', r).value);
      if (v > 0) merged[to] = r2((merged[to] || 0) + v);
    }
    const splits = Object.entries(merged).map(([to, amount]) => ({ to, amount }));
    if (!splits.length) return { error: 'Vul minstens één bedrag in.' };
    if (!isExt && splits.some((x) => x.to === source.id)) return { error: 'Van en naar zijn hetzelfde.' };
    const label = $('#p-label').value.trim() || (isExt ? source.kind : `${acc(source.id)?.name} → ${destName(splits[0].to)}`);
    const date = $('#p-date').value || null;
    const repeat = $('#p-repeat').value || null;
    const until = repeat ? $('#p-until').value || null : null;
    if (repeat && !date) return { error: 'Een terugkerende overboeking heeft een (eerste) datum nodig.' };
    if (until && until < date) return { error: '“Tot en met” ligt vóór de eerste datum.' };
    return { label, date, source, splits, note: $('#p-note').value.trim(), repeat, until };
  }

  /** Planning uitvoeren: bedragen direct op de juiste rekeningen/potjes zetten */
  function execPending(id) {
    const p = state.pending.find((x) => x.id === id);
    if (!p) return;
    const from = p.source?.type === 'account' ? acc(p.source.id) : null;
    if (from && from.balance < p.amount && !confirm(`${from.name} heeft maar ${eur(from.balance)}. Toch uitvoeren?`)) return;
    const deltas = {};
    let unalloc = 0;
    for (const x of p.splits) {
      if (x.to === UN) unalloc = r2(unalloc + x.amount);
      else if (acc(x.to)) deltas[x.to] = r2((deltas[x.to] || 0) + x.amount);
    }
    if (from) deltas[from.id] = r2((deltas[from.id] || 0) - p.amount);
    const note = [from ? '' : `Van buiten: ${p.source?.kind || 'Overig'}`, p.note].filter(Boolean).join(' · ');
    const next = nextOccurrence(p);
    const e = record({ type: from ? 'transfer' : 'deposit', title: p.label, note, deltas, unalloc, pendingRestore: clone(p), ...(next ? { pendingNext: next } : {}) });
    localStorage.removeItem(snoozeKey(p.id));
    render();
    if ($('#dlg-settings').open) { renderSettingsPending(); renderOverrides(); }
    if (!e) return;
    toast(`${p.label}: ${eur(p.amount)} toegevoegd${next ? ` · volgende keer ${fmtDate(next)}` : ''}`, e.id);
  }

  /** Lijst met planningen in Instellingen */
  function renderSettingsPending() {
    const host = $('#s-pending');
    if (!host) return;
    const items = state.pending.slice().sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
    host.innerHTML = items.length ? items.map((p) => `
      <div class="sp-row">
        <div class="sp-info">
          <b>${esc(p.label)}</b> <span class="num">${eur(p.amount)}</span>
          <div class="hint">${pendingWhen(p)}</div>
          <div class="hint">${esc(sourceLabel(p))} → ${esc(splitsText(p))}</div>
        </div>
        <div class="sp-btns">
          <button class="btn btn-sm" data-action="edit-pending" data-id="${p.id}">Aanpassen</button>
          <button class="btn btn-sm btn-ghost" data-action="del-pending" data-id="${p.id}" aria-label="Verwijderen">🗑</button>
        </div>
      </div>`).join('') : '<div class="hint">Nog geen geplande overboekingen.</div>';
  }

  function openTodoForm() {
    const cur = currentName();
    openSimple(`
      <div class="modal-head"><h2>Actiepunt toevoegen</h2><button class="btn btn-ghost btn-icon" data-action="close" aria-label="Sluiten">✕</button></div>
      <div class="modal-body">
        <div class="field"><label for="t-text">Wat moet er gebeuren?</label><input class="input" id="t-text"></div>
        <div class="row2">
          <div class="field"><label for="t-owner">Wie</label><select class="input" id="t-owner">${[...people(), 'Samen'].map((p) => `<option ${p === cur ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
          <div class="field"><label for="t-due">Uiterlijk</label><input class="input" type="date" id="t-due"></div>
        </div>
      </div>
      <div class="modal-foot"><span></span><div style="display:flex;gap:8px"><button class="btn" data-action="close">Annuleren</button><button class="btn btn-primary" data-action="submit">Toevoegen</button></div></div>`,
    () => {
      const text = $('#t-text').value.trim();
      if (!text) return false;
      dispatch('todo.add', { item: { id: uid(), text, owner: $('#t-owner').value, due: $('#t-due').value || null, done: false } });
      render();
      return true;
    });
  }

  /* ==========================================================================
     Dialoog: instellingen
     ========================================================================== */
  function openSettings() {
    const s = state.settings;
    const typeOpts = (v) => [['goal', 'Doel'], ['cap', 'Dak'], ['min', 'Minimum'], ['max', 'Maximum'], ['none', 'Geen dak']]
      .map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('');
    const rows = ordered();
    $('#dlg-settings').innerHTML = `
      <div class="modal-head"><h2>Instellingen</h2><button class="btn btn-ghost btn-icon" data-action="close" aria-label="Sluiten">✕</button></div>
      <div class="modal-body">
        ${SYNC ? `
        <div class="banner" style="margin-bottom:18px">
          <span style="font-size:20px">👤</span>
          <div class="grow">Ingelogd als <b>${esc(me.name || '')}</b><br><span class="hint">${esc(me.email || '')} · wijzigingen worden gedeeld met ${esc(members.filter((m) => m.email.toLowerCase() !== me.email).map((m) => m.name).join(' en ') || 'je partner')}</span></div>
          <button class="btn btn-sm" data-action="logout">Uitloggen</button>
        </div>` : ''}
        <h3 style="font-size:14px;margin:0 0 10px">Maandinleg &amp; afspraken</h3>
        <div class="row2">
          <div class="field"><label for="s-amount">Bedrag per maand</label><div class="money"><input class="input num" id="s-amount" inputmode="decimal" value="${s.monthlyAmount}"></div></div>
          <div class="field"><label for="s-day">Dag van de maand</label><input class="input num" id="s-day" type="number" min="1" max="31" value="${s.creditDay}"></div>
        </div>
        <div class="hint" style="margin:-6px 0 14px">Dit bedrag wordt helemaal vrij verdeeld. Een vaste inleg op de beleggingsrekening (los van dit bedrag) plan je als <b>terugkerende overboeking</b> hieronder.</div>
        <div class="row2">
          <div class="field"><label for="s-good">Groen vanaf (% van doel)</label><input class="input num" id="s-good" type="number" min="1" max="100" value="${s.good}"></div>
          <div class="field"><label for="s-warn">Oranje vanaf (% van doel)</label><input class="input num" id="s-warn" type="number" min="0" max="100" value="${s.warn}"></div>
        </div>
        ${SYNC ? '' : `
        <div class="row2">
          <div class="field"><label for="s-p1">Naam 1</label><input class="input" id="s-p1" value="${esc(s.people[0])}"></div>
          <div class="field"><label for="s-p2">Naam 2</label><input class="input" id="s-p2" value="${esc(s.people[1])}"></div>
        </div>`}

        <h3 style="font-size:14px;margin:18px 0 6px" id="s-amounts-title">💶 Bedragen aanpassen</h3>
        <div class="ov-warn">
          <span aria-hidden="true">⚠️</span>
          <div><b>Let op: een nieuw bedrag overschrijft de huidige waarde.</b> Gebruik dit als een saldo niet klopt met de bank. Totalen, kleuren, prognoses en grafieken worden automatisch opnieuw berekend. Een wijziging wordt direct doorgevoerd (ook zonder op Opslaan te klikken)${SYNC ? ' en is meteen zichtbaar voor jullie allebei' : ''}. Met <b>↶ Terug naar vorige waarde</b> maak je hem ongedaan.</div>
        </div>
        <div id="s-amounts"></div>

        <h3 style="font-size:14px;margin:18px 0 6px">🗓️ Geplande overboekingen</h3>
        <div class="hint" style="margin-bottom:8px">Plan geld dat nog binnenkomt of verschoven wordt. Kies de bron (van buiten zoals salaris of bonus, of van een rekening/potje), de datum en naar welke rekening(en) of potje(s) het gaat. Op en na de datum vraagt het dashboard <i>“Is dit gedaan?”</i>; met één klik wordt het dan goed verdeeld. Wordt direct opgeslagen.</div>
        <div id="s-pending"></div>
        <button class="btn btn-sm" data-action="s-add-pending" style="margin-top:8px">+ Overboeking plannen</button>

        <h3 style="font-size:14px;margin:18px 0 6px">Rekeningen &amp; potjes</h3>
        <div class="hint" style="margin-bottom:8px">Richtbedrag p/m: bij potjes zonder dak het vaste bedrag per maand; bij potjes met dak het maximum om per maand aan te vullen (0 = in één keer). Prioriteit: lager = eerder.</div>
        <div style="overflow:auto">
        <table class="set-table">
          <thead><tr><th></th><th>Naam</th><th>Soort</th><th>Doelbedrag</th><th>Richtbedrag p/m</th><th>Prio</th><th>Notitie</th><th></th></tr></thead>
          <tbody id="s-accounts">${rows.map((a) => `
            <tr data-id="${a.id}">
              <td class="emo" data-label="Icoon"><input class="input" data-f="emoji" value="${esc(a.emoji)}" aria-label="Icoon"></td>
              <td data-label="Naam"><input class="input" data-f="name" value="${esc(a.name)}" aria-label="Naam"></td>
              <td data-label="Soort"><select class="input" data-f="targetType" aria-label="Soort doel">${typeOpts(a.targetType)}</select></td>
              <td data-label="Doelbedrag"><input class="input num" data-f="target" inputmode="decimal" value="${a.target ?? ''}" style="width:95px" aria-label="Doelbedrag"></td>
              <td data-label="Richtbedrag p/m"><input class="input num" data-f="monthly" inputmode="decimal" value="${a.monthly || 0}" style="width:85px" aria-label="Richtbedrag per maand"></td>
              <td data-label="Prioriteit"><input class="input num" data-f="priority" type="number" value="${a.kind === 'pot' ? a.priority : ''}" ${a.kind === 'pot' ? '' : 'disabled'} style="width:58px" aria-label="Prioriteit"></td>
              <td data-label="Notitie"><input class="input" data-f="note" value="${esc(a.note || '')}" style="min-width:180px" aria-label="Notitie"></td>
              <td>${a.kind === 'pot' ? `<button class="btn btn-ghost btn-sm" data-action="s-del" data-id="${a.id}" title="Verwijderen" aria-label="Verwijderen">🗑<span class="m-only"> Potje verwijderen</span></button>` : ''}</td>
            </tr>`).join('')}</tbody>
        </table>
        </div>
        <button class="btn btn-sm" data-action="s-add" style="margin-top:8px">+ Nieuw potje</button>

        <h3 style="font-size:14px;margin:18px 0 6px">Extra afspraken</h3>
        <textarea class="input" id="s-rules" rows="4" aria-label="Afspraken, één per regel">${esc(state.rules.join('\n'))}</textarea>
        <div class="hint">Eén afspraak per regel. Maandinleg, minimum belegging en prioriteit worden automatisch getoond.</div>

        <h3 style="font-size:14px;margin:18px 0 6px">🧪 Test-dashboard</h3>
        ${SANDBOX ? `
        <div class="hint" style="margin-bottom:8px">Je zit nu in het test-dashboard. Wat je hier doet, blijft op dit apparaat en komt niet in het echte dashboard.</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm" data-action="sandbox-restart">↺ Opnieuw beginnen</button>
          <button class="btn btn-sm btn-primary" data-action="leave-sandbox">← Terug naar echt dashboard</button>
        </div>` : `
        <div class="hint" style="margin-bottom:8px">Een kopie van het dashboard om dingen uit te proberen: verdelen, potjes aanpassen, een datum vooruitzetten. Niets wat je daar doet, komt in het echte dashboard of bij je partner. Het test-dashboard begint met een kopie van de stand van nu.</div>
        <button class="btn btn-sm" data-action="open-sandbox">🧪 Open test-dashboard</button>`}

        <h3 style="font-size:14px;margin:18px 0 6px">Back-up</h3>
        <div class="hint" style="margin-bottom:8px">${SYNC
          ? 'Alles staat in de gedeelde database. Een export is een extra back-up; importeren vervangt de stand voor jullie allebei.'
          : 'De stand staat alleen in deze browser. Exporteer een back-up en importeer die op een ander apparaat.'} Het bestand bevat jullie saldi: bewaar het niet op een openbare plek.</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm" data-action="s-export">⬇ Exporteren (JSON)</button>
          <label class="btn btn-sm" for="file-import" style="cursor:pointer">⬆ Importeren</label>
          <button class="btn btn-sm" data-action="s-import-history">📥 Geschiedenis beleggingsrekening</button>
          <button class="btn btn-sm" data-action="s-reset" style="color:var(--critical-ink)">${SYNC ? 'Leegmaken' : 'Terug naar beginstand'}</button>
        </div>
      </div>
      <div class="modal-foot"><span></span><div style="display:flex;gap:8px"><button class="btn" data-action="close">Annuleren</button><button class="btn btn-primary" data-action="s-save">Opslaan</button></div></div>`;
    $('#dlg-settings').showModal();
    renderSettingsPending();
    renderOverrides();
  }

  /** Leest het instellingenformulier uit (zonder iets op te slaan) */
  function readSettingsForm() {
    const s = state.settings;
    const good = clamp(parseInt($('#s-good').value, 10) || 90, 1, 100);
    const settings = {
      monthlyAmount: parseAmount($('#s-amount').value) || s.monthlyAmount,
      creditDay: clamp(parseInt($('#s-day').value, 10) || 25, 1, 31),
      minInvest: 0,
      good,
      warn: clamp(parseInt($('#s-warn').value, 10) || 50, 0, good),
    };
    if (!SYNC) settings.people = [$('#s-p1').value.trim() || 'Persoon 1', $('#s-p2').value.trim() || 'Persoon 2'];
    const accounts = $$('#s-accounts tr').map((tr) => {
      const a = acc(tr.dataset.id);
      if (!a) return null;
      const f = (k) => $(`[data-f="${k}"]`, tr);
      let targetType = f('targetType').value;
      const target = targetType === 'none' ? null : (parseAmount(f('target').value) || null);
      if (!target) targetType = 'none';
      const m = { id: a.id, emoji: f('emoji').value.trim() || '💰', name: f('name').value.trim() || a.name, targetType, target, monthly: parseAmount(f('monthly').value), note: f('note').value.trim() };
      if (a.kind === 'pot') m.priority = parseInt(f('priority').value, 10) || 50;
      return m;
    }).filter(Boolean);
    const rules = $('#s-rules').value.split('\n').map((x) => x.trim()).filter(Boolean);
    return { settings, accounts, rules };
  }
  /* ---------- bedragen handmatig aanpassen (in Instellingen) ---------- */
  /** Alle bedragen die je kunt overschrijven, met huidige waarde en eventuele vorige waarde */
  function overrideRows() {
    const rows = ordered().map((a) => {
      const last = state.log.find((e) => e.type === 'correct' && !e.undone && e.deltas && e.deltas[a.id]);
      return { key: `acc:${a.id}`, group: 'Rekeningen & potjes', emoji: a.emoji, name: a.name, current: a.balance,
        prev: last ? r2(a.balance - last.deltas[a.id]) : null, lastId: last?.id, lastInfo: last ? `${fmtDate(last.date)} door ${last.who}` : '' };
    });
    const lastUn = state.log.find((e) => e.type === 'correct' && !e.undone && e.unalloc);
    rows.push({ key: 'un', group: 'Rekeningen & potjes', emoji: '💶', name: 'Te verdelen', current: state.unallocated,
      prev: lastUn ? r2(state.unallocated - lastUn.unalloc) : null, lastId: lastUn?.id, lastInfo: lastUn ? `${fmtDate(lastUn.date)} door ${lastUn.who}` : '' });
    for (const p of state.pending) {
      rows.push({ key: `pend:${p.id}`, group: 'Geplande overboekingen', emoji: '🗓️', name: p.label, current: p.amount,
        prev: p.prevAmount ?? null, lastInfo: p.changedAt ? `${fmtDate(p.changedAt)} door ${p.changedBy}` : '' });
    }
    return rows;
  }

  function renderOverrides() {
    const host = $('#s-amounts');
    if (!host) return;
    let group = '';
    host.innerHTML = overrideRows().map((r) => {
      const head = r.group !== group ? `<div class="ov-group">${esc(r.group)}</div>` : '';
      group = r.group;
      return `${head}
        <div class="ov-row" data-key="${esc(r.key)}">
          <div class="ov-name"><span aria-hidden="true">${esc(r.emoji)}</span> <b>${esc(r.name)}</b><span class="ov-now">Huidige waarde: <b class="num">${eur(r.current)}</b></span></div>
          <div class="ov-ctrl">
            <div class="money"><input class="input num" data-ov-input inputmode="decimal" placeholder="Nieuwe waarde" aria-label="Nieuwe waarde voor ${esc(r.name)}"></div>
            <button class="btn btn-sm" data-action="ov-ask" disabled>Bedrag wijzigen</button>
          </div>
          ${r.prev !== null ? `
          <div class="ov-prev">
            <span class="hint">Laatst handmatig gewijzigd ${esc(r.lastInfo)} · vorige waarde <b class="num">${eur(r.prev)}</b></span>
            <button class="btn btn-sm btn-ghost" data-action="ov-restore-ask">↶ Terug naar vorige waarde</button>
          </div>` : ''}
          <div class="ov-confirm" hidden></div>
        </div>`;
    }).join('');
  }

  const ovRow = (el) => el.closest('.ov-row');
  const ovFind = (key) => overrideRows().find((r) => r.key === key);

  function ovAsk(el) {
    const row = ovRow(el);
    const r = ovFind(row.dataset.key);
    const input = $('[data-ov-input]', row);
    const v = parseAmount(input.value);
    if (!r || input.value.trim() === '' || v === r.current) return;
    if (v < 0) { toast('Een bedrag kan niet negatief zijn.'); return; }
    input.disabled = true;
    $('[data-action="ov-ask"]', row).disabled = true;
    const box = $('.ov-confirm', row);
    box.dataset.mode = 'set';
    box.dataset.value = String(v);
    box.innerHTML = `
      <div><b>Weet je het zeker?</b> Het huidige bedrag van <b class="num">${eur(r.current)}</b> wordt overschreven door <b class="num">${eur(v)}</b> (${signed(r2(v - r.current))}).</div>
      <div class="ov-confirm-btns"><button class="btn btn-sm" data-action="ov-no">Nee, annuleren</button><button class="btn btn-sm btn-danger" data-action="ov-yes">Ja, wijzigen</button></div>`;
    box.hidden = false;
    $('[data-action="ov-yes"]', box).focus();
  }
  function ovRestoreAsk(el) {
    const row = ovRow(el);
    const r = ovFind(row.dataset.key);
    if (!r || r.prev === null) return;
    const box = $('.ov-confirm', row);
    box.dataset.mode = 'restore';
    box.innerHTML = `
      <div><b>Weet je het zeker?</b> <b>${esc(r.name)}</b> gaat terug van <b class="num">${eur(r.current)}</b> naar de vorige waarde <b class="num">${eur(r.prev)}</b>.</div>
      <div class="ov-confirm-btns"><button class="btn btn-sm" data-action="ov-no">Nee, annuleren</button><button class="btn btn-sm btn-danger" data-action="ov-yes">Ja, terugzetten</button></div>`;
    box.hidden = false;
  }
  function ovNo(el) {
    const row = ovRow(el);
    $('.ov-confirm', row).hidden = true;
    const input = $('[data-ov-input]', row);
    input.disabled = false;
    $('[data-action="ov-ask"]', row).disabled = input.value.trim() === '';
    input.focus();
  }
  function ovYes(el) {
    const row = ovRow(el);
    const box = $('.ov-confirm', row);
    const r = ovFind(row.dataset.key);
    if (!r) { renderOverrides(); return; }
    const [kind, id] = r.key.split(':');
    if (box.dataset.mode === 'restore') {
      if (kind === 'pend') dispatch('pending.amount', { id, amount: r.prev, prev: null, who: currentName(), date: iso(today()) });
      else if (r.lastId) dispatch('undo', { id: r.lastId, who: currentName() });
      render(); renderOverrides();
      toast(`${r.name} teruggezet naar ${eur(r.prev)}`);
      return;
    }
    const v = r2(Number(box.dataset.value));
    const note = `Handmatig gewijzigd van ${eur(r.current)} naar ${eur(v)}.`;
    let e = null;
    if (kind === 'acc') {
      const a = acc(id);
      e = record({ type: 'correct', manual: true, title: `${a.name}: bedrag gewijzigd`, note, deltas: { [id]: r2(v - r.current) } });
    } else if (kind === 'un') {
      e = record({ type: 'correct', manual: true, title: 'Te verdelen: bedrag gewijzigd', note, unalloc: r2(v - r.current) });
    } else if (kind === 'pend') {
      dispatch('pending.amount', { id, amount: v, prev: r.current, who: currentName(), date: iso(today()) });
    }
    render(); renderOverrides();
    toast(`${r.name}: nu ${eur(v)}`, e?.id);
  }

  function saveSettings(keepOpen = false) {
    const f = readSettingsForm();
    dispatch('config', { settings: f.settings, accounts: f.accounts, rules: f.rules });
    if (!keepOpen) { $('#dlg-settings').close(); toast('Instellingen opgeslagen'); }
    render();
  }
  function addPot() {
    saveSettings(true); // niets kwijtraken van wat al is ingevuld
    const used = new Set(state.accounts.map((a) => a.slot));
    let slot = 0;
    for (let i = 1; i <= 8; i++) if (!used.has(i)) { slot = i; break; }
    const maxP = Math.max(0, ...pots().map((p) => p.priority));
    dispatch('account.add', { account: { id: 'pot-' + uid().slice(0, 8), name: 'Nieuw potje', emoji: '💰', kind: 'pot', balance: 0, target: null, targetType: 'none', monthly: 0, priority: maxP + 1, slot, note: '' } });
    openSettings();
    const rowsEl = $$('#s-accounts tr');
    rowsEl[rowsEl.length - 2]?.scrollIntoView({ block: 'center' });
  }
  function delPot(id) {
    const a = acc(id);
    if (!a) return;
    if (a.balance !== 0) { alert(`${a.name} heeft nog ${eur(a.balance)}. Boek het saldo eerst over naar een andere rekening.`); return; }
    if (!confirm(`Potje “${a.name}” verwijderen?`)) return;
    saveSettings(true);
    dispatch('account.remove', { id });
    openSettings();
    render();
  }
  function exportFile() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `spaar-dashboard-backup-${iso(today())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function importFile(ev) {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const s = JSON.parse(reader.result);
        if (!s || !Array.isArray(s.accounts) || !s.settings) throw new Error('Geen geldig back-upbestand');
        const msg = SYNC
          ? 'De stand wordt voor jullie allebei vervangen door deze back-up. De oude boekingen blijven in het logboek bewaard. Doorgaan?'
          : 'De huidige stand in deze browser wordt vervangen door de back-up. Doorgaan?';
        if (!confirm(msg)) return;
        dispatch('reset', { state: normalize(s) });
        $('#dlg-settings').close();
        freshCredits = [];
        processCredits();
        render();
        toast('Back-up geïmporteerd');
      } catch (e) { alert('Importeren mislukt: ' + e.message); }
    };
    reader.readAsText(file);
  }

  /** Beginstand voor lokaal gebruik: data/beginstand.json (niet in git) of het lege sjabloon */
  async function localBeginstand() {
    try {
      const r = await fetch('data/beginstand.json', { cache: 'no-store' });
      if (r.ok) return normalize(await r.json());
    } catch { /* geen bestand: sjabloon */ }
    return normalize(templateState());
  }

  /* ---------- toast ---------- */
  let toastTimer;
  function toast(msg, undoId) {
    const t = $('#toast');
    t.innerHTML = `<span>${esc(msg)}</span>${undoId ? `<button data-action="undo" data-id="${undoId}">Ongedaan maken</button>` : ''}`;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), undoId ? 6000 : 3000);
  }

  /* ==========================================================================
     Events
     ========================================================================== */
  const actions = {
    'set-who': (el) => { localWho = el.dataset.who; localStorage.setItem(K.who, localWho); renderHeader(); },
    'open-distribute': () => openDistribute(),
    'open-extra': () => openExtra(),
    'open-settings': () => openSettings(),
    'add-pending': (el) => openPendingForm(null, el?.dataset?.repeat ? { repeat: el.dataset.repeat, label: 'Vaste inleg belegging', kind: 'Salaris' } : {}),
    's-add-pending': () => openPendingForm(),
    'add-todo': () => openTodoForm(),
    'logout': () => logout(),
    'open-sandbox': () => openSandbox(),
    'leave-sandbox': () => { location.href = location.pathname; },
    'sandbox-restart': () => restartSandbox(),
    'ov-ask': (el) => ovAsk(el),
    'ov-restore-ask': (el) => ovRestoreAsk(el),
    'ov-no': (el) => ovNo(el),
    'ov-yes': (el) => ovYes(el),
    'toggle-note': (el) => el.classList.toggle('open'),
    'dismiss-banner': () => { const c = state.log.find((e) => e.type === 'credit' && !e.undone); if (c) localStorage.setItem(K.dismissed, c.id); renderBanner(); },
    'init-empty': () => {
      if (!confirm('Beginnen met een lege stand (alleen een beleggingsrekening en spaarrekening)?')) return;
      dispatch('reset', { state: normalize(templateState()) });
      render();
    },
    'open-amount': (el) => openAmount(el.dataset.id, el.dataset.tab),
    's-import-history': () => $('#file-history')?.click(),
    'trend-range': (el) => { trendRange = el.dataset.v; renderTrend(); },
    'excess': (el) => {
      const a = acc(el.dataset.id); const inv = investAcc(); const v = r2(a.balance - a.target);
      if (v <= 0) return;
      const e = record({ type: 'transfer', title: `Overschot ${a.name} → ${inv.name}`, deltas: { [a.id]: -v, [inv.id]: v } });
      render(); if (e) toast(`${eur(v)} naar ${inv.name}`, e.id);
    },
    'undo': (el) => undo(el.dataset.id),
    'close': (el) => el.closest('dialog').close(),
    'submit': (el) => { const dlg = el.closest('dialog'); if (dlg._submit && dlg._submit() !== false) dlg.close(); },
    'pick': () => {},

    // verdelen
    'd-step': (el) => { const id = el.dataset.id; draft[id] = r2(Math.max(0, (draft[id] || 0) + Number(el.dataset.v))); updateDist(true); },
    'd-set': (el) => { draft[el.dataset.id] = r2(Number(el.dataset.v)); updateDist(true); },
    'd-rest': (el) => { const left = r2(state.unallocated - sum(Object.values(draft))); if (left > 0) draft[el.dataset.id] = r2((draft[el.dataset.id] || 0) + left); updateDist(true); },
    'd-clear': () => { draft = {}; updateDist(true); },
    'd-suggest': () => { draft = suggest(state.unallocated); updateDist(true); },
    'd-book': () => bookDistribution(),

    // bedrag
    'amt-tab': (el) => { amt.value = $('#amt-value').value; amt.note = $('#amt-note').value; amt.tab = el.dataset.v; renderAmount(); },
    'amt-opt': (el) => { amt.value = $('#amt-value').value; amt.note = $('#amt-note').value; amt[el.dataset.k] = el.dataset.v; renderAmount(); },
    'amt-preset': (el) => { amt.value = String(el.dataset.v).replace('.', ','); $('#amt-value').value = amt.value; updateAmountPreview(); },
    'amt-save': () => saveAmount(),

    // plannen & todo
    'exec-pending': (el) => execPending(el.dataset.id),
    'del-pending': (el) => { if (!confirm('Geplande overboeking verwijderen?')) return; dispatch('pending.remove', { id: el.dataset.id }); render(); if ($('#dlg-settings').open) { renderSettingsPending(); renderOverrides(); } },
    'edit-pending': (el) => openPendingForm(el.dataset.id),
    'snooze-pending': (el) => { localStorage.setItem(snoozeKey(el.dataset.id), iso(today())); renderBanner(); toast('Oké, morgen vragen we het opnieuw.'); },
    'toggle-todo': (el) => { dispatch('todo.set', { id: el.dataset.id, done: el.checked }); renderTodos(); },
    'del-todo': (el) => { dispatch('todo.remove', { id: el.dataset.id }); renderTodos(); },

    // instellingen
    's-save': () => saveSettings(),
    's-add': () => addPot(),
    's-del': (el) => delPot(el.dataset.id),
    's-export': () => exportFile(),
    's-reset': async () => {
      if (SANDBOX) { restartSandbox(); return; }
      const msg = SYNC
        ? 'De stand voor jullie allebei leegmaken? De oude boekingen blijven in het logboek staan. Tip: exporteer eerst een back-up.'
        : 'Alles terugzetten naar de beginstand? Alle boekingen in deze browser gaan verloren. Tip: exporteer eerst een back-up.';
      if (!confirm(msg)) return;
      dispatch('reset', { state: SYNC ? normalize(templateState()) : await localBeginstand() });
      $('#dlg-settings').close(); freshCredits = []; processCredits(); render(); toast(SYNC ? 'Stand leeggemaakt' : 'Beginstand hersteld');
    },
  };

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const fn = actions[el.dataset.action];
    if (!fn) return;
    if (el.type !== 'checkbox') ev.preventDefault();
    fn(el, ev);
  });

  document.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.matches('[data-d-input]')) { draft[t.dataset.dInput] = Math.max(0, parseAmount(t.value)); updateDist(false); }
    else if (t.id === 'amt-value') { amt.value = t.value; updateAmountPreview(); }
    else if (t.matches('[data-ov-input]')) {
      const row = t.closest('.ov-row'); const r = ovFind(row.dataset.key);
      $('[data-action="ov-ask"]', row).disabled = !r || t.value.trim() === '' || parseAmount(t.value) === r.current;
    }
  });
  document.addEventListener('change', (ev) => {
    if (ev.target.id === 'amt-to') { amt.to = ev.target.value; updateAmountPreview(); }
    if (ev.target.id === 'hist-filter') renderHistory();
    if (ev.target.id === 'sandbox-date' && SANDBOX) location.href = sandboxUrl(ev.target.value);
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.matches('#dlg-amount input')) { ev.preventDefault(); if (!$('#amt-save').disabled) saveAmount(); }
    if (ev.key === 'Enter' && ev.target.matches('#dlg-simple input')) { ev.preventDefault(); $('#dlg-simple [data-action="submit"]').click(); }
    if (ev.key === 'Enter' && ev.target.matches('[data-ov-input]')) { ev.preventDefault(); const b = $('[data-action="ov-ask"]', ev.target.closest('.ov-row')); if (!b.disabled) ovAsk(b); }
  });
  // klik op de achtergrond sluit een dialoog
  $$('dialog').forEach((d) => d.addEventListener('click', (ev) => { if (ev.target === d) d.close(); }));

  let rz;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (PAGE === 'hypotheek') { drawMortgage(); return; } renderTrend(); drawProjection(); }, 120); });

  /* ---------- start ---------- */
  $('#file-import')?.addEventListener('change', importFile);
  $('#file-history')?.addEventListener('change', importHistoryFile);
  window.addEventListener('online', () => { if (SYNC) catchUp(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (SYNC) catchUp(); else { processCredits(); render(); }
  });
  setInterval(() => { if (SYNC && outbox.length) flush(); }, 30000);

  async function start() {
    if (SANDBOX) {
      document.body.classList.add('sandbox');
      document.title = '🧪 Test · Spaar-dashboard';
      $('.brand h1').textContent = PAGE === 'projectie' ? 'Projectie (test)' : PAGE === 'hypotheek' ? 'Hypotheek (test)' : 'Test-dashboard';
      // Kopie van echte gegevens alleen tonen als er op dit apparaat iemand is ingelogd
      const hasSession = Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k));
      if (CFG.supabaseUrl && CFG.supabaseKey && !hasSession && !CFG.cacheNamespace) clearSandbox();
    }
    loadLocal();
    rebuild();
    if (SANDBOX) {
      // Eerste keer: beginnen met de kopie van de echte stand (klaargezet via Instellingen)
      if (!events.length) {
        let seed = null;
        try { seed = JSON.parse(localStorage.getItem(SEED_KEY) || 'null'); } catch { seed = null; }
        dispatch('reset', { state: seed ? normalize(seed) : normalize(templateState()) }, 'test-start');
      }
      processCredits();
      render();
      return;
    }
    if (SYNC) {
      render();
      await startSync();
      return;
    }
    // Lokaal: eenmalig overnemen uit de vorige versie, anders beginstand laden
    if (!events.length) {
      let old = null;
      try { old = JSON.parse(localStorage.getItem('spaar-dashboard:v1') || 'null'); } catch { old = null; }
      dispatch('reset', { state: old && Array.isArray(old.accounts) ? normalize(old) : await localBeginstand() }, 'init');
    }
    processCredits();
    render();
  }
  start();
})();
