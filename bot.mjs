// bot.mjs — Cumulus Momentum: live intraday momentum desk for predicted-stocks-week-01.
// Runs on Node 22+, stdlib only. Long-only basket of liquid leveraged ETFs and high-beta US
// equities, ranked every cycle by a blended 10m/30m/since-open momentum score, built in
// ~24%-of-equity tranches, exited on a leverage-scaled trailing stop or momentum flip, with a
// portfolio profit lock, daily loss brake and end-of-day flatten tuned for MPPM(gamma = 10).
//
// Env: CT_API_KEY (required), RACE_COMMIT8 (required), PREDICTED_API_URL, BOT_STATE,
//      BOT_CONTROL, SEQ_FILE, BOT_POLL_MS, BOT_ONCE=1, GROSS_CAP (default 1.5)
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY || '';
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const STATE_FILE = resolve(process.env.BOT_STATE || '.bot-state.json');
const CONTROL_FILE = resolve(process.env.BOT_CONTROL || '.bot-control.json');
const SEQ_FILE = resolve(process.env.SEQ_FILE || '.bot-seq.txt');
const POLL_MS = Math.max(10000, Number(process.env.BOT_POLL_MS || 25000));
const MAX_GROSS = Number(process.env.GROSS_CAP || 1.5); // target gross notional / equity
const TRANCHE = 24000; // one order = 24% of the 100k book (venue cap is 25%)
const MAX_NAME_USD = 60000;
const MAX_NAMES = 3;

// [symbol, leverage factor] — leveraged/inverse ETFs first, then liquid single names.
const UNIVERSE = [
  ['SOXL', 3], ['SOXS', 3], ['NVDL', 2], ['TQQQ', 3], ['SQQQ', 3], ['TECL', 3], ['UPRO', 3], ['SPXL', 3],
  ['USD', 2], ['FNGU', 3], ['LABU', 3], ['TNA', 3], ['TSLL', 2], ['TSLQ', 2], ['TSDD', 2], ['MSTZ', 2],
  ['SNDQ', 2], ['MSTR', 1], ['IBIT', 1], ['PLTR', 1], ['MU', 1], ['ARM', 1], ['AMD', 1], ['AVGO', 1],
  ['NVDA', 1], ['SMCI', 1], ['COIN', 1], ['HOOD', 1], ['PANW', 1], ['CRWD', 1], ['NET', 1], ['APP', 1],
  ['TSLA', 1], ['AAPL', 1], ['MSFT', 1], ['META', 1], ['AMZN', 1], ['GOOGL', 1], ['RIVN', 1], ['SHOP', 1],
  ['SNOW', 1], ['WULF', 1], ['CLSK', 1], ['SOFI', 1], ['DKNG', 1], ['UBER', 1], ['NFLX', 1], ['TSM', 1],
  ['ASML', 1], ['QCOM', 1], ['INTC', 1], ['ORCL', 1], ['BABA', 1], ['SPY', 1], ['QQQ', 1], ['IWM', 1],
];
const LEV = new Map(UNIVERSE);

function logLine(msg) {
  const line = '[' + new Date().toISOString() + '] ' + msg;
  console.log(line);
  try { appendFileSync(STATE_FILE.replace(/\.json$/, '') + '.log', line + '\n'); } catch {}
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, init = {}) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: 'Bearer ' + KEY, ...(init.headers || {}) },
  });
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = { raw: text }; }
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + path + ' ' + text.slice(0, 240));
  return j;
}

function loadState() {
  const base = { dayKey: '', dayStartEquity: 100000, seq: 0, pos: {}, lockAt: 3.0, grossCap: MAX_GROSS, pausedUntil: 0, orders: 0 };
  if (existsSync(STATE_FILE)) {
    try { return { ...base, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) }; } catch {}
  }
  return base;
}
function saveState(s) { writeFileSync(STATE_FILE, JSON.stringify(s, null, 1)); }

function nextSeq(state) {
  let onDisk = 0;
  if (existsSync(SEQ_FILE)) { try { onDisk = Number(readFileSync(SEQ_FILE, 'utf8').trim()) || 0; } catch {} }
  state.seq = Math.max(state.seq || 0, onDisk) + 1;
  try { writeFileSync(SEQ_FILE, String(state.seq)); } catch {}
  return state.seq;
}

async function placeOrder(state, side, symbol, { notional, qty }, why) {
  const n = nextSeq(state);
  const coid = 'mf1.' + COMMIT8 + '.' + n;
  const body = { client_order_id: coid, symbol, asset_class: 'stock', side, type: 'market', time_in_force: 'day' };
  if (notional != null) body.notional = Number(notional).toFixed(2); else body.qty = String(qty);
  state.orders = (state.orders || 0) + 1;
  saveState(state);
  try {
    const j = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
    const o = j.order || j;
    logLine('ORDER ' + coid + ' ' + side + ' ' + symbol + ' ' + (notional != null ? '$' + notional : qty + 'sh') + ' -> ' + (o.status || '?') + ' (' + why + ')');
    return { ok: true, order: o, coid };
  } catch (e) {
    logLine('ORDER-ERR ' + coid + ' ' + side + ' ' + symbol + ': ' + e.message);
    return { ok: false, error: e.message, coid };
  }
}

// Quote snapshot from an external daily intraday feed (Yahoo chart, 1-minute bars).
async function fetchBars(symbol) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/' + symbol + '?range=1d&interval=1m&includePrePost=false', { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); const rs = j.chart && j.chart.result && j.chart.result[0];
      if (!rs) throw new Error('no result');
      const ts = rs.timestamp || []; const q = rs.indicators.quote[0];
      const bars = [];
      for (let i = 0; i < ts.length; i++) if (q.close[i] != null) bars.push({ t: ts[i], o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i] });
      if (bars.length >= 3) return bars;
    } catch (e) { if (attempt) return null; await sleep(250); }
  }
  return null;
}

function metricsFromBars(bars) {
  const lastT = bars[bars.length - 1].t, last = bars[bars.length - 1].c;
  const closeAt = (mins) => { const cut = lastT - mins * 60; for (const b of bars) if (b.t > cut) return b.c; return bars[0].o; };
  const open = bars[0].o;
  let hi = -1e9, lo = 1e9;
  for (const b of bars) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  const pct = (a, b) => (a / b - 1) * 100;
  const lastBar = bars[bars.length - 1];
  return {
    last, hi, lo,
    retOpen: pct(last, open), ret60: pct(last, closeAt(60)), ret30: pct(last, closeAt(30)),
    ret10: pct(last, closeAt(10)), ret3: pct(last, closeAt(3)),
    posRange: hi > lo ? ((last - lo) / (hi - lo)) * 100 : 50,
    minuteHi: lastBar.h,
  };
}

function scoreOf(m) {
  // Blended momentum, in %: recent burst weighted with the session trend, tilted to names near the day high.
  return 0.42 * m.ret10 + 0.24 * m.ret30 + 0.22 * m.retOpen + 0.12 * (m.posRange - 50) / 10;
}
function trailPct(sym) { const k = LEV.get(sym) || 1; return k >= 3 ? 1.55 : k === 2 ? 1.15 : 0.85; }

async function snapshot() {
  const out = new Map();
  for (let i = 0; i < UNIVERSE.length; i += 12) {
    const batch = UNIVERSE.slice(i, i + 12);
    const res = await Promise.all(batch.map(async ([sym]) => [sym, await fetchBars(sym)]));
    for (const [sym, bars] of res) if (bars) { const m = metricsFromBars(bars); m.score = scoreOf(m); out.set(sym, m); }
    await sleep(120);
  }
  return out;
}

function readControl() {
  if (!existsSync(CONTROL_FILE)) return {};
  try { return JSON.parse(readFileSync(CONTROL_FILE, 'utf8')); } catch { return {}; }
}
function writeControl(c) { try { writeFileSync(CONTROL_FILE, JSON.stringify(c)); } catch {} }

async function flattenAll(state, apiPos, why) {
  for (const p of apiPos) {
    if (Number(p.qty) > 0) await placeOrder(state, 'sell', p.symbol, { qty: p.qty }, why);
  }
}

async function cycle() {
  const state = loadState();
  const now = new Date();
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  const dayKey = now.toISOString().slice(0, 10);
  const acct = await api('/v1/account');
  const equity = Number(acct.equity);
  if (state.dayKey !== dayKey) {
    state.dayKey = dayKey; state.dayStartEquity = equity; state.lockAt = 3.0; state.grossCap = Number(process.env.GROSS_CAP || MAX_GROSS); state.pausedUntil = 0;
    logLine('NEW DAY ' + dayKey + ' start equity ' + equity);
  }
  const pjson = await api('/v1/positions');
  const apiPos = (pjson.items || []).filter((p) => Number(p.qty) > 0);
  const held = new Map(apiPos.map((p) => [p.symbol, p]));
  const dayGain = (equity / state.dayStartEquity - 1) * 100;
  const gross = apiPos.reduce((a, p) => a + Number(p.market_value || 0), 0) / equity;

  const ctl = readControl();
  const q = await snapshot();
  // refresh peaks with live quotes
  for (const [sym, p] of held) {
    const m = q.get(sym); const px = m ? Math.max(m.last, m.minuteHi) : Number(p.mark_price);
    const st = state.pos[sym] || { peak: Number(p.avg_cost) || px, opened: Date.now() };
    st.peak = Math.max(st.peak || 0, px); st.qty = Number(p.qty); st.avg = Number(p.avg_cost) || st.avg || px;
    state.pos[sym] = st;
  }
  for (const sym of Object.keys(state.pos)) if (!held.has(sym)) delete state.pos[sym];

  // ---- risk gates -------------------------------------------------------
  const EOD_FLAT = 20 * 60 + 50;   // 15:50 ET (winter UTC-5) — flatten before the close
  const NO_ENTRY = 20 * 60 + 34;   // no new risk after 15:34 ET
  const rank = [...q.entries()].map(([sym, m]) => ({ sym, ...m })).sort((a, b) => b.score - a.score);

  if (ctl.flatten || nowMin >= EOD_FLAT) {
    if (apiPos.length) await flattenAll(state, apiPos, ctl.flatten ? 'manual-flatten' : 'eod-flatten');
    if (ctl.flatten) { ctl.flatten = false; writeControl(ctl); }
    saveState(state);
    logLine('FLAT dayGain ' + dayGain.toFixed(2) + '% equity ' + equity.toFixed(2));
    return;
  }

  if (dayGain <= -1.5 && (state.pausedUntil || 0) <= Date.now() - 60000) {
    if (apiPos.length) await flattenAll(state, apiPos, 'loss-brake');
    state.pausedUntil = Date.now() + 12 * 60 * 1000; state.grossCap = Math.min(state.grossCap || MAX_GROSS, 0.95);
    state.lossDay = true; saveState(state);
    logLine('LOSS-BRAKE dayGain ' + dayGain.toFixed(2) + '% -> flat, pause 12m');
    return;
  }

  if (dayGain >= state.lockAt) {
    if (apiPos.length) await flattenAll(state, apiPos, 'profit-lock ' + dayGain.toFixed(2) + '%');
    state.lockAt = Math.max(state.lockAt + 0.8, dayGain + 0.5);
    state.grossCap = Math.min(state.grossCap || MAX_GROSS, 0.75);
    state.pausedUntil = Date.now() + 4 * 60 * 1000; saveState(state);
    logLine('PROFIT-LOCK dayGain ' + dayGain.toFixed(2) + '% -> flat; next lock ' + state.lockAt.toFixed(2) + '%');
    return;
  }

  // ---- momentum exits ---------------------------------------------------
  for (const [sym, p] of held) {
    const m = q.get(sym); if (!m) continue;
    const st = state.pos[sym];
    const draw = (st.peak / m.last - 1) * 100;
    const flip = m.ret10 < -0.15 && m.ret3 < 0;
    if (draw >= trailPct(sym) || flip || m.score < -0.25) {
      await placeOrder(state, 'sell', sym, { qty: p.qty }, 'exit ' + (draw >= trailPct(sym) ? 'trail ' + draw.toFixed(2) + '%' : 'momentum-flip'));
    }
  }

  // ---- entries / top-ups ------------------------------------------------
  if (nowMin < NO_ENTRY && Date.now() >= (state.pausedUntil || 0) && dayGain > -1.2) {
    const after = await api('/v1/positions'); const posNow = (after.items || []).filter((x) => Number(x.qty) > 0);
    const heldNow = new Map(posNow.map((p) => [p.symbol, p]));
    let grossNow = posNow.reduce((a, p) => a + Number(p.market_value || 0), 0) / equity;
    const cap = Math.min(state.grossCap || MAX_GROSS, MAX_GROSS);
    const leaders = rank.filter((r) => r.score >= 0.22 && r.ret3 > -0.12 && r.last >= 3 && r.posRange >= 55 && !/^(SPY|QQQ|IWM)$/.test(r.sym)).slice(0, MAX_NAMES + 4);
    // keep held leaders first if they still rank; then top newcomers
    let picks = [...leaders];
    let placed = 0;
    for (const c of picks) {
      if (placed >= 1) break; // pace: one new tranche per cycle
      if (grossNow + TRANCHE / equity > cap + 0.02) break;
      const p = heldNow.get(c.sym);
      if (p && Number(p.market_value) >= MAX_NAME_USD) continue;
      if (!p && heldNow.size >= MAX_NAMES) continue;
      if (!p && heldNow.size >= MAX_NAMES) break;
      const r = await placeOrder(state, 'buy', c.sym, { notional: TRANCHE }, 'entry score ' + c.score.toFixed(2));
      if (r.ok) { placed++; grossNow += TRANCHE / equity; }
    }
  }

  saveState(state);
  const top = rank.slice(0, 5).map((r) => r.sym + ' ' + r.score.toFixed(2) + ' (' + r.ret10.toFixed(1) + '/' + r.ret30.toFixed(1) + '/' + r.retOpen.toFixed(1) + ')').join(' | ');
  logLine('tick gain ' + dayGain.toFixed(2) + '% eq ' + equity.toFixed(0) + ' gross ' + (gross * 100).toFixed(0) + '% held ' + [...held.keys()].join(',') + ' || top: ' + top);
}

if (!KEY) { console.error('CT_API_KEY is required'); process.exit(1); }
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) { console.error('RACE_COMMIT8 must be 8 hex chars'); process.exit(1); }
const once = process.env.BOT_ONCE === '1';
logLine('Cumulus Momentum bot starting (commit8 ' + COMMIT8 + ', poll ' + POLL_MS + 'ms, cap ' + MAX_GROSS + ')');
while (true) {
  try { await cycle(); } catch (e) { logLine('cycle-error ' + (e && e.message ? e.message : String(e))); }
  if (once) break;
  await sleep(POLL_MS);
}
