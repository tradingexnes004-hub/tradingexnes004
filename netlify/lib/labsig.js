// 10 plan M15 tambahan untuk M15 Lab. Semua hanya simulasi paper; tidak menyentuh H1 atau akun real.
// Tiap sinyal membaca candle M15 TERTUTUP (v) dan H1 (vh), lalu mengembalikan null atau { dir, mode:'market'|'limit', entry, sl, tag, expire }.
const core = require('./core');

const last = a => a[a.length - 1];
const emaLast = (c, p) => last(core.ema(c, p));
// Arah tren H1 dari EMA20/EMA50 (independen dari God 62), dihitung dari candle H1 yang sudah tertutup.
function htfDir(vh) {
  const c = vh.slice(0, -1).map(x => x.c); if (c.length < 60) return null;
  const e20 = emaLast(c, 20), e50 = emaLast(c, 50), l = last(c);
  return e20 > e50 && l > e50 ? 'BUY' : e20 < e50 && l < e50 ? 'SELL' : null;
}
// Kondisi tren H1 (candle H1 tertutup): arah = EMA20 vs EMA50; str = jarak EMA20-EMA50 dalam ATR(H1) (makin besar makin kuat; mengecil = tren melemah);
// slopeOk = EMA50 searah arah; atr = ATR(14) H1 (dipakai sebagai satuan SL/trailing agar mengikuti volatilitas H1).
function h1Trend(vh) {
  const cl = vh.slice(0, -1); if (cl.length < 60) return null;
  const c = cl.map(x => x.c), e20 = emaLast(c, 20), e50 = emaLast(c, 50), e50p = emaLast(c.slice(0, -3), 50), A = core.atr(cl);
  if (!(A > 0) || e20 === e50) return null;
  const dir = e20 > e50 ? 'BUY' : 'SELL';
  return { dir, str: Math.abs(e20 - e50) / A, slopeOk: dir === 'BUY' ? e50 > e50p : e50 < e50p, atr: A, t: cl[cl.length - 1].t };
}
// Kekuatan volume sebuah candle terhadap rata-rata 20 candle sebelumnya.
// Memakai tick volume MT5 bila EA sudah mengirimnya (real:true); bila belum, memakai range candle sebagai pengganti (real:false).
function volRatio(v, i) {
  const prev = v.slice(Math.max(0, i - 20), i); if (prev.length < 10) return { r: 0, real: false };
  if (v[i].vol > 0 && prev.every(x => x.vol > 0)) return { r: v[i].vol / (prev.reduce((s, x) => s + x.vol, 0) / prev.length), real: true };
  const a = prev.reduce((s, x) => s + (x.h - x.l), 0) / prev.length;
  return { r: (v[i].h - v[i].l) / (a || 1e-9), real: false };
}
// Candle impuls: volume besar, badan besar, searah, dan menembus high/low 10 candle sebelumnya.
function impulse(v, i, dir, X, lb = 10) {
  const x = v[i], rng = x.h - x.l, body = Math.abs(x.c - x.o); if (!(rng > 0) || body < 0.6 * rng) return false;
  if ((dir === 'BUY') !== (x.c > x.o)) return false;
  const prev = v.slice(Math.max(0, i - lb), i); if (prev.length < lb) return false;
  if (!(dir === 'BUY' ? x.c > Math.max(...prev.map(y => y.h)) : x.c < Math.min(...prev.map(y => y.l)))) return false;
  return volRatio(v, i).r >= X;
}
// Retest: level ditembus (close melewati level +/- 0.15 ATR), harga kembali menyentuh level dan candle terakhir menolak (tutup searah).
function retest(v, A, dir, levels, K) {
  const n = v.length - 1, c = v.map(x => x.c), b = dir === 'BUY' ? 1 : -1, x = v[n];
  for (const p of levels) {
    const th = p + b * 0.15 * A; let j = -1;
    for (let k = Math.max(1, n - K); k <= n - 2; k++) { if (b > 0 ? (c[k] > th && c[k - 1] <= th) : (c[k] < th && c[k - 1] >= th)) { j = k; break; } }
    if (j < 0) continue;
    let lost = false; for (let k = j + 1; k <= n; k++) { if (b > 0 ? c[k] < p - 0.1 * A : c[k] > p + 0.1 * A) { lost = true; break; } }
    if (lost) continue;
    const touch = b > 0 ? (x.l <= p + 0.25 * A && x.l >= p - 0.5 * A) : (x.h >= p - 0.25 * A && x.h <= p + 0.5 * A);
    const conf = b > 0 ? (x.c > p && x.c > x.o) : (x.c < p && x.c < x.o);
    if (touch && conf) return { p, j };
  }
  return null;
}
const nearest = (arr, price, dir) => arr.map(o => o.p).filter(p => (dir === 'BUY' ? p < price : p > price)).sort((a, b) => Math.abs(a - price) - Math.abs(b - price)).slice(0, 6);
const rd = p => (p > 1000 ? p.toFixed(2) : p > 100 ? p.toFixed(3) : p.toFixed(5));

const SIGS = {
  // 1) Break level swing M15 lalu retest dengan candle konfirmasi (level lawan menjadi dukungan/hambatan).
  rt15: ({ v, g, A, price }) => {
    const dir = g.dir; if (!dir) return null;
    const pv = core.pivots(v.slice(-90), 3), lv = nearest(dir === 'BUY' ? pv.H : pv.L, price, dir), r = retest(v, A, dir, lv, 16); if (!r) return null;
    const x = last(v);
    return { dir, mode: 'market', entry: x.c, sl: dir === 'BUY' ? Math.min(x.l, r.p) - 0.3 * A : Math.max(x.h, r.p) + 0.3 * A, tag: 'rt15|' + dir + '|' + rd(r.p) };
  },
  // 2) Sama, tetapi levelnya swing H1 (lebih signifikan), retest dicari di M15.
  rth1: ({ v, vh, g, A, price }) => {
    const dir = g.dir; if (!dir || vh.length < 30) return null;
    const pv = core.pivots(vh.slice(0, -1).slice(-80), 3), lv = nearest(dir === 'BUY' ? pv.H : pv.L, price, dir), r = retest(v, A, dir, lv, 24); if (!r) return null;
    const x = last(v);
    return { dir, mode: 'market', entry: x.c, sl: dir === 'BUY' ? Math.min(x.l, r.p) - 0.3 * A : Math.max(x.h, r.p) + 0.3 * A, tag: 'rth1|' + dir + '|' + rd(r.p) };
  },
  // 3) Pin bar (ekor panjang) menolak support/resistance M15 atau H1, searah tren H1.
  srrej: ({ v, vh, g, A }) => {
    const dir = g.dir; if (!dir) return null;
    const x = last(v), rng = x.h - x.l, body = Math.abs(x.c - x.o); if (rng < 0.8 * A) return null;
    const m = core.pivots(v.slice(-90), 3), h = vh.length > 30 ? core.pivots(vh.slice(0, -1).slice(-60), 3) : { H: [], L: [] };
    const buy = dir === 'BUY', lv = (buy ? m.L : m.H).concat(buy ? h.L : h.H).map(o => o.p);
    const wick = buy ? Math.min(x.o, x.c) - x.l : x.h - Math.max(x.o, x.c);
    if (wick < 2 * Math.max(body, 0.1 * A)) return null;
    if (buy ? x.c < x.l + 0.6 * rng : x.c > x.h - 0.6 * rng) return null;
    const hit = lv.find(p => buy ? (x.l <= p + 0.3 * A && x.l >= p - 0.6 * A && x.c > p) : (x.h >= p - 0.3 * A && x.h <= p + 0.6 * A && x.c < p)); if (hit == null) return null;
    return { dir, mode: 'market', entry: x.c, sl: buy ? x.l - 0.3 * A : x.h + 0.3 * A, tag: 'srrej|' + dir + '|' + x.t };
  },
  // 4) Ikut candle volume besar yang menembus 10 candle terakhir, searah tren H1.
  vfol: ({ v, g, P }) => {
    const dir = g.dir, n = v.length - 1; if (!dir || !impulse(v, n, dir, P.volX || 1.8)) return null;
    const x = v[n]; return { dir, mode: 'market', entry: x.c, sl: dir === 'BUY' ? x.l : x.h, tag: 'vfol|' + x.t, _atrPad: 0.2 };
  },
  // 5) Candle volume besar lalu LIMIT di 50% range candle impuls (menunggu koreksi), kedaluwarsa 8 candle.
  vret: ({ v, g, P, price }) => {
    const dir = g.dir, n = v.length - 1; if (!dir) return null;
    for (let i = n; i >= n - 5; i--) {
      if (!impulse(v, i, dir, P.volX || 1.8)) continue;
      const x = v[i], en = (x.h + x.l) / 2, buy = dir === 'BUY';
      if (buy ? en >= price : en <= price) return null; // harga sudah di bawah/atas level entry
      if (v.slice(i + 1).some(y => (buy ? y.l <= en : y.h >= en))) return null; // koreksi sudah lewat
      return { dir, mode: 'limit', entry: en, sl: buy ? x.l : x.h, tag: 'vret|' + x.t, expire: 8, _atrPad: 0.2 };
    }
    return null;
  },
  // 6) Candle volume besar saat harga berada di zona plan H1.
  vzon: ({ v, g, A, P }) => {
    const dir = g.dir, n = v.length - 1, pl = g.m && g.m.plan; if (!dir || !pl || pl.entry == null) return null;
    const x = v[n], rng = x.h - x.l, buy = dir === 'BUY'; if (!(rng > 0) || Math.abs(x.c - x.o) < 0.5 * rng || buy !== (x.c > x.o)) return null;
    const inZone = buy ? (x.l <= pl.entry + 0.6 * A && x.c > pl.entry) : (x.h >= pl.entry - 0.6 * A && x.c < pl.entry); if (!inZone) return null;
    if (volRatio(v, n).r < (P.volX || 1.8)) return null;
    return { dir, mode: 'market', entry: x.c, sl: buy ? Math.min(x.l, pl.entry) : Math.max(x.h, pl.entry), tag: 'vzon|' + x.t, _atrPad: 0.3 };
  },
  // 7) Pullback ke EMA20 M15 searah tren EMA H1 (arah dari EMA, bukan God 62).
  emap: ({ v, vh, A }) => {
    const dir = htfDir(vh); if (!dir) return null;
    const c = v.map(x => x.c), e20 = emaLast(c, 20), e50 = emaLast(c, 50), x = last(v), buy = dir === 'BUY';
    if (buy ? !(e20 > e50 && x.l <= e20 + 0.1 * A && x.c > e20 && x.c > x.o && x.l >= e50 - 0.5 * A) : !(e20 < e50 && x.h >= e20 - 0.1 * A && x.c < e20 && x.c < x.o && x.h <= e50 + 0.5 * A)) return null;
    const t3 = v.slice(-3);
    return { dir, mode: 'market', entry: x.c, sl: buy ? Math.min(...t3.map(y => y.l)) : Math.max(...t3.map(y => y.h)), tag: 'emap|' + x.t, _atrPad: 0.3 };
  },
  // 8) Breakout 20 candle searah tren EMA H1, SL 1.5 ATR.
  dcb: ({ v, vh, A }) => {
    const dir = htfDir(vh); if (!dir) return null;
    const x = last(v), prev = v.slice(-21, -1), buy = dir === 'BUY', rng = x.h - x.l; if (prev.length < 20 || !(rng > 0) || Math.abs(x.c - x.o) < 0.5 * rng) return null;
    if (buy ? !(x.c > Math.max(...prev.map(y => y.h)) + 0.1 * A) : !(x.c < Math.min(...prev.map(y => y.l)) - 0.1 * A)) return null;
    return { dir, mode: 'market', entry: x.c, sl: buy ? x.c - 1.5 * A : x.c + 1.5 * A, tag: 'dcb|' + x.t };
  }
};

const base = { on: true, hMin: 5, mMin: 0, exit: 'tp', tpR: 2, beR: 1, room: false, sess: [7, 20], cool: 4, reject: false, maxOpen: 3 };
const EXTRA = {
  rt15: { ...base, name: 'M15-RETEST', desc: 'Level swing M15 ditembus lalu di-retest; masuk di candle penolakan, searah H1. TP 2R + BE.', entry: 'sig', sig: 'rt15' },
  rth1: { ...base, name: 'M15-RETEST-H1', desc: 'Level swing H1 ditembus lalu di-retest di M15 dengan candle penolakan. TP 2R + BE.', entry: 'sig', sig: 'rth1' },
  srrej: { ...base, name: 'M15-PINBAR-SR', desc: 'Pin bar menolak support/resistance M15 atau H1, searah H1. TP 2R + BE.', entry: 'sig', sig: 'srrej' },
  vfol: { ...base, name: 'M15-VOL-IKUT', desc: 'Ikut candle volume besar yang menembus 10 candle terakhir, searah H1. TP 2R + BE.', entry: 'sig', sig: 'vfol', volX: 1.8 },
  vret: { ...base, name: 'M15-VOL-RETEST', desc: 'Candle volume besar, lalu LIMIT di 50% candle impuls (menunggu koreksi). TP 2R + BE.', entry: 'sig', sig: 'vret', volX: 1.8 },
  vzon: { ...base, name: 'M15-VOL-ZONA', desc: 'Candle volume besar saat harga berada di zona plan H1. TP 2R + BE.', entry: 'sig', sig: 'vzon', volX: 1.8 },
  emap: { ...base, name: 'M15-EMA-PULLBACK', desc: 'Pullback ke EMA20 M15 searah tren EMA H1 (tanpa God 62). TP 2R + BE.', entry: 'sig', sig: 'emap', hMin: 0 },
  dcb: { ...base, name: 'M15-BREAKOUT20', desc: 'Breakout 20 candle searah tren EMA H1 (tanpa God 62), SL 1.5 ATR. TP 2R + BE.', entry: 'sig', sig: 'dcb', hMin: 0 },
  tp15: { ...base, name: 'M15-ASIS-TP1.5', desc: 'Entry ASIS (market 6/7), tetapi TP 1.5R dan BE di +0.8R. Menguji target yang lebih dekat.', entry: 'market', sig: null, mMin: 6, tpR: 1.5, beR: 0.8, sess: null, cool: 0 },
  trail: { ...base, name: 'M15-ASIS-TRAIL', desc: 'Entry ASIS, tanpa TP tetap: SL mengekor 1.5 ATR setelah +1R; keluar bila SL mengekor kena atau God 62 berbalik.', entry: 'market', sig: null, mMin: 6, exit: 'g62', tpR: 0, beR: 0, trail: 1.5, trailAt: 1, sess: null, cool: 0 }
};

// Uji Trading God62 Baru: stop-and-reverse seperti strategy TradingView "God 62 PERSONAL" (selalu ada posisi; masuk saat God 62 M15x8 berbalik, keluar saat berbalik lagi).
// 1R virtual = riskAtr x ATR(14) M15, hanya untuk membandingkan dengan plan lain. Varian tanpa SL meniru TradingView apa adanya.
const flipBase = { on: true, entry: 'flip', sig: null, hMin: 0, mMin: 0, exit: 'g62', tpR: 0, beR: 0, room: false, sess: null, cool: 0, reject: false, maxOpen: 6, riskAtr: 3, hardSl: false, trendFilter: false };
Object.assign(EXTRA, {
  g62tv: { ...flipBase, name: 'GOD62-BARU', desc: 'Persis seperti trade TradingView: masuk di harga saat God 62 (M15 x 8) berbalik, keluar saat berbalik lagi, tanpa SL dan tanpa filter. 1R virtual = 3 ATR.' },
  g62sl: { ...flipBase, name: 'GOD62-BARU+SL', hardSl: true, desc: 'Sama, tetapi ada SL keras 3 ATR (versi yang aman dipakai di MT5). Menunjukkan harga perlindungan SL.' },
  g62tf: { ...flipBase, name: 'GOD62-BARU+TREN-H1', trendFilter: true, desc: 'Sama, tetapi hanya masuk bila arah flip searah tren EMA20/50 H1. Menguji apakah filter H1 membantu atau malah mengurangi hasil.' }
});

// ---- Varian God62 Baru lanjutan. Dua varian terbaik uji sebelumnya dijadikan acuan (TRAIL dan TP1.5R, tidak diubah);
// 8 varian yang tidak lolos (SL2, BE, TP3R, KONFIRMASI, TREN-KUAT, SESI, VOLUME, KOMBO) dihapus dan diganti 30 varian turunan:
//  - Keluarga TRAIL (15): variasi jarak trailing, titik mulai trailing, lebar SL, dan satu filter/penambah per varian.
//  - Keluarga TARGET (15): variasi TP, lebar SL, dan satu filter/penambah per varian.
// Semuanya SL keras (EA MT5 mewajibkan SL); 1R virtual = riskAtr x ATR(14) M15. Varian baru mulai dari nol (tanpa history).
const NEWF = { ...flipBase, hardSl: true, riskAtr: 3, tpR: 0, beR: 0, trail: 0, trailAt: 1, confirmN: 0, erMin: 0, volX: 0, fam: 'ref' };
EXTRA.g62tr = { ...NEWF, name: 'GOD62-BARU+TRAIL', trail: 1.5, trailAt: 1, desc: 'ACUAN. SL 3 ATR; setelah +1R SL mengekor 1.5 ATR di belakang harga. Mengunci sebagian untung bila harga balik sebelum God 62 berbalik.' };
EXTRA.g62t15 = { ...NEWF, name: 'GOD62-BARU+TP1.5R', riskAtr: 2, tpR: 1.5, desc: 'ACUAN. SL 2 ATR, TP 1.5R. Keluar mana yang lebih dulu: TP, SL, atau God 62 berbalik.' };
const flags = (p, fam) => (p.beR ? ` +BE${p.beR}` : '') + (p.trendFilter ? ' +H1' : '') + (p.erMin ? ' +ER' : '') + (fam === 'trail' && p.tpR ? ` +TP${p.tpR}R` : '') + (fam === 'target' && p.trail ? ` +TR${p.trail}x@${p.trailAt}R` : '');
const addFam = (id, fam, p) => {
  const q = { ...NEWF, fam, ...p }, nm = fam === 'trail' ? `G62-TR ${q.trail}x@${q.trailAt}R SL${q.riskAtr}${flags(q, fam)}` : `G62-TP ${q.tpR}R SL${q.riskAtr}${flags(q, fam)}`;
  const ds = fam === 'trail'
    ? `Turunan TRAIL: SL ${q.riskAtr} ATR; trailing ${q.trail} ATR mulai setelah +${q.trailAt}R${q.beR ? `; impas di +${q.beR}R` : ''}${q.trendFilter ? '; hanya searah tren EMA H1' : ''}${q.erMin ? '; lewati pasar sideways' : ''}${q.tpR ? `; TP ${q.tpR}R` : ''}. Keluar juga saat God 62 berbalik.`
    : `Turunan TP1.5R: SL ${q.riskAtr} ATR; TP ${q.tpR}R${q.beR ? `; impas di +${q.beR}R` : ''}${q.trail ? `; trailing ${q.trail} ATR setelah +${q.trailAt}R` : ''}${q.trendFilter ? '; hanya searah tren EMA H1' : ''}${q.erMin ? '; lewati pasar sideways' : ''}. Keluar juga saat God 62 berbalik.`;
  EXTRA[id] = { ...q, name: nm, desc: ds };
};
// keluarga TRAIL (acuan: SL3, trail 1.5x mulai 1R)
[
  { riskAtr: 3, trail: 1.0, trailAt: 1 }, { riskAtr: 3, trail: 1.25, trailAt: 1 }, { riskAtr: 3, trail: 2.0, trailAt: 1 },
  { riskAtr: 3, trail: 1.5, trailAt: 0.5 }, { riskAtr: 3, trail: 1.5, trailAt: 0.75 }, { riskAtr: 3, trail: 1.5, trailAt: 1.5 },
  { riskAtr: 2.5, trail: 1.5, trailAt: 1 }, { riskAtr: 2, trail: 1.5, trailAt: 1 }, { riskAtr: 2, trail: 1.0, trailAt: 0.75 },
  { riskAtr: 2, trail: 1.25, trailAt: 1 }, { riskAtr: 4, trail: 2.0, trailAt: 1 },
  { riskAtr: 3, trail: 1.5, trailAt: 1, beR: 0.7 }, { riskAtr: 3, trail: 1.5, trailAt: 1, trendFilter: true },
  { riskAtr: 3, trail: 1.5, trailAt: 1, erMin: 0.25 }, { riskAtr: 3, trail: 1.5, trailAt: 1, tpR: 4 }
].forEach((p, i) => addFam('g62T' + String(i + 1).padStart(2, '0'), 'trail', p));
// keluarga TARGET (acuan: SL2, TP 1.5R)
[
  { riskAtr: 2, tpR: 1.2 }, { riskAtr: 2, tpR: 1.8 }, { riskAtr: 2, tpR: 2 }, { riskAtr: 2, tpR: 2.5 },
  { riskAtr: 1.5, tpR: 1.5 }, { riskAtr: 1.5, tpR: 2 }, { riskAtr: 2.5, tpR: 1.5 }, { riskAtr: 2.5, tpR: 1.2 },
  { riskAtr: 3, tpR: 1 }, { riskAtr: 3, tpR: 1.5 }, { riskAtr: 1.75, tpR: 1.5 },
  { riskAtr: 2, tpR: 1.5, beR: 0.8 }, { riskAtr: 2, tpR: 1.5, trendFilter: true }, { riskAtr: 2, tpR: 1.5, erMin: 0.25 },
  { riskAtr: 2, tpR: 2, trail: 1.5, trailAt: 1 }
].forEach((p, i) => addFam('g62P' + String(i + 1).padStart(2, '0'), 'target', p));
// tiga varian awal ditandai sebagai pembanding
['g62tv', 'g62sl', 'g62tf'].forEach(id => { EXTRA[id].fam = 'base'; });
// Rasio efisiensi Kaufman: 1 = bergerak lurus, mendekati 0 = bolak-balik (sideways).
function effRatio(v, n = 20) {
  if (v.length < n + 1) return 1;
  const s = v.slice(-(n + 1)).map(x => x.c); let path = 0; for (let i = 1; i < s.length; i++) path += Math.abs(s[i] - s[i - 1]);
  return path > 0 ? Math.abs(s[s.length - 1] - s[0]) / path : 0;
}

// Jaga SL tidak terlalu rapat (<0.8 ATR) atau terlalu lebar (>3 ATR). Mengembalikan SL yang disesuaikan atau null bila tidak layak.
function guardSl(dir, entry, sl, A, pad = 0) {
  const buy = dir === 'BUY'; let s = buy ? sl - pad * A : sl + pad * A, risk = Math.abs(entry - s);
  if (!(A > 0) || !(risk > 0)) return null;
  if (risk < 0.8 * A) { s = buy ? entry - 0.8 * A : entry + 0.8 * A; risk = 0.8 * A; }
  if (risk > 3 * A) return null;
  if (buy ? s >= entry : s <= entry) return null;
  return s;
}
// ---- Keluarga TREN-H1: IKUT TREN H1, bukan membalik tiap God 62 berbalik. Gagasan: arah ditentukan tren H1 (EMA20/EMA50); God 62 M15 hanya menentukan WAKTU masuk
// (pullback selesai dan berbalik searah tren). Saat tren H1 berbalik, posisi ditutup dan sistem IKUT arah baru (jual saat tren berbalik turun).
// Keluar: SL (satuan ATR H1), tren H1 berbalik, dan penyaring dini 'akan rugi' (tren melemah / posisi tidak bergerak dan menekan).
// Counter-flip God 62 M15 TIDAK menutup posisi (itu kebisingan di arah tren).
const TRB = { on: true, entry: 'trend', fam: 'trend', hardSl: true, sig: 'both', riskAtr: 1, strMin: 0.3, slope: true, erMin: 0, trail: 0, trailAt: 1, beR: 0, tpR: 0, weak: 0, early: null, sess: null };
const addTr = (id, name, desc, p) => { EXTRA[id] = { ...TRB, name, desc, ...p }; };
addTr('trPB', 'TREN-H1 PULLBACK', 'Masuk searah tren H1 saat pullback selesai (God 62 M15 berbalik searah tren). SL 1 ATR(H1). Keluar saat tren H1 berbalik atau kena SL. Tanpa membalik arah.', { sig: 'pb' });
addTr('trRV', 'TREN-H1 IKUT BERBALIK', 'Hanya mengikuti pembalikan tren H1: saat EMA20/EMA50 H1 berbalik, tutup posisi lama dan langsung ikut arah baru (jual saat tren berbalik turun). SL 1 ATR(H1).', { sig: 'rev' });
addTr('trBO', 'TREN-H1 PULLBACK+BALIK', 'Gabungan: masuk di pullback searah tren dan ikut berbalik saat tren H1 berbalik. SL 1 ATR(H1). Dasar keluarga ini.', {});
addTr('trTR', 'TREN-H1 +TRAIL', 'Dasar + trailing 1 ATR(H1) setelah untung +1R.', { trail: 1, trailAt: 1 });
addTr('trWK', 'TREN-H1 +DETEKSI-MELEMAH', 'Dasar + keluar dini saat tren H1 melemah (jarak EMA20-EMA50 menyusut di bawah 0.15 ATR setelah sebelumnya kuat) sebelum benar-benar berbalik.', { weak: 0.15 });
addTr('trEA', 'TREN-H1 +DETEKSI-RUGI', 'Dasar + keluar dini bila setelah 8 candle M15 posisi belum pernah untung >= 0.3R dan sudah rugi >= 0.6R (setup gagal), sebelum SL penuh.', { early: { bars: 8, mfe: 0.3, adv: 0.6 } });
addTr('trER', 'TREN-H1 +ANTI-SIDEWAYS', 'Dasar + hanya masuk bila pasar M15 bergerak searah (efisiensi harga 20 candle >= 0.30).', { erMin: 0.3 });
addTr('trST', 'TREN-H1 +TREN-KUAT', 'Dasar + masuk pullback hanya bila tren H1 kuat (jarak EMA >= 0.6 ATR dan EMA50 searah).', { strMin: 0.6 });
addTr('trBE', 'TREN-H1 +BE', 'Dasar + SL digeser ke impas setelah untung +1R.', { beR: 1 });
addTr('trT2', 'TREN-H1 +TP2R', 'Dasar + TP 2R (ambil untung) selain keluar saat tren berbalik.', { tpR: 2 });
addTr('trS15', 'TREN-H1 SL1.5', 'Dasar dengan SL lebih lebar: 1.5 ATR(H1).', { riskAtr: 1.5 });
addTr('trS07', 'TREN-H1 SL0.7', 'Dasar dengan SL lebih rapat: 0.7 ATR(H1).', { riskAtr: 0.7 });
addTr('trAD', 'TREN-H1 ADAPTIF', 'Gabungan semua penyaring: trailing 1 ATR(H1) + deteksi tren melemah + deteksi setup rugi dini + anti-sideways + impas +1R. Paling responsif terhadap kondisi pasar; trade lebih sedikit.', { trail: 1, trailAt: 1, weak: 0.15, early: { bars: 8, mfe: 0.3, adv: 0.6 }, erMin: 0.25, beR: 1 });
// ---- Keluarga 3 ACUAN (God 62 di tiga timeframe): H4 = TREN (arah), H1 = SINYAL siap (God 62 H1 searah H4), M15 = PEMICU entry (God 62 M15 berbalik searah).
// Satu gagasan per varian: definisi siap (searah / baru berbalik), pemicu, aturan keluar (H1, H4, M15), SL dalam ATR(H1) atau ATR(H4), trailing, TP, impas, penyaring.
const MTB = { on: true, entry: 'mtf', fam: 'mtf', hardSl: true, ready: 'aligned', freshBars: 3, trigger: 'm15', exit: 'h1', reverse: false, unit: 'h1', riskAtr: 1, alt4: 240, alt1: 60, alt15: 15, trail: 0, trailAt: 1, beR: 0, tpR: 0, erMin: 0, early: null, sess: null };
const addMt = (id, name, desc, p) => { EXTRA[id] = { ...MTB, name, desc, ...p }; };
const EARLY = { bars: 8, mfe: 0.3, adv: 0.6 };
addMt('m3a01', '3A H4-H1-M15 DASAR', 'H4 = arah tren; H1 siap bila God 62 H1 searah H4; entry saat God 62 M15 berbalik searah. Keluar saat God 62 H1 berbalik. SL 1 ATR(H1).', {});
addMt('m3a02', '3A KELUAR-H4', 'Dasar, tetapi keluar hanya saat tren H4 berbalik (menahan lebih lama). SL 1.5 ATR(H1).', { exit: 'h4', riskAtr: 1.5 });
addMt('m3a03', '3A KELUAR-M15', 'Dasar, tetapi keluar cepat saat God 62 M15 berbalik melawan. SL 1 ATR(H1).', { exit: 'm15' });
addMt('m3a04', '3A H1-BARU-BALIK3', 'H1 dianggap siap hanya bila baru berbalik searah H4 dalam 3 candle H1 terakhir (awal gelombang). Keluar saat H1 berbalik.', { ready: 'fresh', freshBars: 3 });
addMt('m3a05', '3A H1-BARU-BALIK6+H4', 'H1 siap bila berbalik searah H4 dalam 6 candle H1 terakhir; keluar saat tren H4 berbalik. SL 1.5 ATR(H1).', { ready: 'fresh', freshBars: 6, exit: 'h4', riskAtr: 1.5 });
addMt('m3a06', '3A +TRAIL', 'Dasar + trailing 1 ATR(H1) setelah untung +1R.', { trail: 1, trailAt: 1 });
addMt('m3a07', '3A +TP2R', 'Dasar + TP 2R.', { tpR: 2 });
addMt('m3a08', '3A +BE', 'Dasar + SL ke impas setelah untung +1R.', { beR: 1 });
addMt('m3a09', '3A SL0.7', 'Dasar dengan SL rapat 0.7 ATR(H1).', { riskAtr: 0.7 });
addMt('m3a10', '3A SL1.5', 'Dasar dengan SL 1.5 ATR(H1).', { riskAtr: 1.5 });
addMt('m3a11', '3A SL2', 'Dasar dengan SL lebar 2 ATR(H1).', { riskAtr: 2 });
addMt('m3a12', '3A IKUT-BERBALIK-H4', 'Keluar saat tren H4 berbalik dan langsung ikut arah baru bila H1 sudah searah (jual saat tren H4 berbalik turun). SL 1.5 ATR(H1).', { exit: 'h4', reverse: true, riskAtr: 1.5 });
addMt('m3a13', '3A +ANTI-SIDEWAYS', 'Dasar + hanya masuk bila M15 bergerak searah (efisiensi 20 candle >= 0.30).', { erMin: 0.3 });
addMt('m3a14', '3A +DETEKSI-RUGI', 'Dasar + keluar dini bila setelah 8 candle M15 belum pernah untung 0.3R dan sudah rugi 0.6R.', { early: EARLY });
addMt('m3a15', '3A H4-8JAM', 'Tren memakai God 62 pada candle 8 jam (lebih lambat dan stabil), keluar saat tren berbalik. SL 1.5 ATR(H1).', { alt4: 480, exit: 'h4', riskAtr: 1.5 });
addMt('m3a16', '3A PEMICU-H1', 'Masuk saat H1 baru berbalik searah H4 dan M15 sudah searah (pemicu ada di H1, bukan M15). Keluar saat H1 berbalik.', { trigger: 'h1' });
addMt('m3a17', '3A M15-HALUS', 'Pemicu M15 memakai God 62 candle 30 menit (lebih halus, sinyal palsu lebih sedikit). Keluar saat H1 berbalik.', { alt15: 30 });
addMt('m3a18', '3A SL-ATR-H4', 'SL dan trailing memakai ATR(H4): SL 0.5 ATR(H4), trailing 0.5 ATR(H4) setelah +1R; keluar saat tren H4 berbalik.', { unit: 'h4', riskAtr: 0.5, trail: 0.5, trailAt: 1, exit: 'h4' });
addMt('m3a19', '3A ADAPTIF', 'Gabungan: trailing 1 ATR(H1) + impas +1R + deteksi rugi dini + anti-sideways. Keluar saat H1 berbalik. Trade sedikit, paling responsif.', { trail: 1, trailAt: 1, beR: 1, early: EARLY, erMin: 0.25 });
addMt('m3a20', '3A KETAT', 'Syarat paling ketat: H1 baru berbalik (2 candle), anti-sideways, TP 3R, impas +1R. Keluar saat H1 berbalik.', { ready: 'fresh', freshBars: 2, erMin: 0.3, tpR: 3, beR: 1 });
// ---- Keluarga ADAPTIF (30 varian): metode BERUBAH menurut kondisi pasar. Dasar = 3 acuan (H4 tren, H1 siap, M15 pemicu).
// Tiap candle M15 sistem mengukur: (1) lonjakan volatilitas vx = rata-rata true range 4 candle M15 terakhir / rata-rata 40 candle sebelumnya,
// (2) sesi (jam data broker ~UTC: ASIA 0-7, LDN 7-12, OVL 12-16, NY 16-21, LATE 21-24), (3) spread terhadap jarak SL.
// Regime: HIGH (vx >= vxHigh), HOT (sesi panas dan vx >= vxHot), LOW (vx <= vxLow), NORMAL. Tiap regime/sesi bisa mengubah: jeda, lebar SL, ukuran posisi (sizeMul),
// pemicu (flip M15 atau breakout), trailing, impas, TP, aturan keluar. Regime dan sesi dicatat di tiap trade supaya hasilnya bisa dipelajari.
const AD = { on: true, entry: 'adapt', fam: 'adapt', hardSl: true, ready: 'aligned', freshBars: 3, riskAtr: 1, slSrc: 'h1', alt4: 240, alt1: 60, alt15: 15, vxHigh: 1.5, vxHot: 1.25, vxLow: 0.7, hot: [], blackout: null, erMin: 0, sprMaxR: 0, sprWiden: 0, sesSize: null,
  base: { slMul: 1, sizeMul: 1, trail: 0, trailAt: 1, beR: 0, tpR: 0, exit: 'h1', trigger: 'm15', breakN: 8, early: null, skip: false }, modes: {}, sesModes: {} };
const addAd = (id, name, desc, p) => { EXTRA[id] = { ...AD, name, desc, ...p, base: { ...AD.base, ...(p.base || {}) } }; };
const DEF = { slMul: 1.5, sizeMul: 0.67, beR: 0.8 }, HOTS = ['LDN', 'OVL', 'NY'], SKIP = { skip: true }, EARLY2 = { bars: 6, mfe: 0.3, adv: 0.6 };
addAd('ad01', 'ADAPT JEDA-VOL1.5', 'Dasar 3 acuan; saat lonjakan volatilitas (vx >= 1.5) tidak membuka posisi baru (jeda).', { modes: { HIGH: SKIP } });
addAd('ad02', 'ADAPT JEDA-VOL1.8', 'Jeda hanya saat lonjakan besar (vx >= 1.8).', { vxHigh: 1.8, modes: { HIGH: SKIP } });
addAd('ad03', 'ADAPT JEDA-VOL1.3', 'Jeda lebih sering (vx >= 1.3).', { vxHigh: 1.3, modes: { HIGH: SKIP } });
addAd('ad04', 'ADAPT JEDA-SESI-PANAS', 'Jeda di sesi LDN/OVL/NY bila vx >= 1.2, dan di semua sesi bila vx >= 1.6.', { hot: HOTS, vxHot: 1.2, vxHigh: 1.6, modes: { HOT: SKIP, HIGH: SKIP } });
addAd('ad05', 'ADAPT JEDA-BUKA-SESI', 'Tidak masuk 45 menit pertama sesi London (07:00) dan New York (13:30) jam data, saat spike dan spread melebar.', { blackout: [[420, 465], [810, 855]] });
addAd('ad06', 'ADAPT VOL-SL1.5', 'Saat volatil (vx >= 1.5): SL 1.5x lebih lebar dan ukuran posisi 0.67x (risiko per trade turun).', { modes: { HIGH: { slMul: 1.5, sizeMul: 0.67 } } });
addAd('ad07', 'ADAPT VOL-SL2', 'Saat volatil: SL 2x lebih lebar dan ukuran posisi 0.5x. Dasar SL 0.7 ATR(H1) seperti varian 3A SL0.7.', { riskAtr: 0.7, modes: { HIGH: { slMul: 2, sizeMul: 0.5 } } });
addAd('ad08', 'ADAPT VOL-SL1.5+BE', 'Saat volatil: SL 1.5x, ukuran 0.5x, impas di +0.8R.', { modes: { HIGH: { slMul: 1.5, sizeMul: 0.5, beR: 0.8 } } });
addAd('ad09', 'ADAPT SESI-PANAS-LEBAR', 'Sesi panas (LDN/OVL/NY, vx >= 1.2): SL 1.5x dan ukuran 0.67x; lonjakan besar (vx >= 1.6) di semua sesi: SL 2x dan ukuran 0.5x.', { hot: HOTS, vxHot: 1.2, vxHigh: 1.6, modes: { HOT: { slMul: 1.5, sizeMul: 0.67 }, HIGH: { slMul: 2, sizeMul: 0.5 } } });
addAd('ad10', 'ADAPT SL-IKUT-VOL', 'SL mengikuti volatilitas saat ini: satuan = maksimum(ATR H1, 2.2 x ATR M15), 0.8 satuan; saat volatil ukuran posisi 0.67x.', { slSrc: 'max', riskAtr: 0.8, modes: { HIGH: { sizeMul: 0.67 } } });
addAd('ad11', 'ADAPT VOL-CEPAT-1R', 'Saat volatil: ambil untung cepat TP 1R dan impas di +0.5R (lonjakan sering berbalik).', { modes: { HIGH: { tpR: 1, beR: 0.5 } } });
addAd('ad12', 'ADAPT VOL-TP1.5+TRAIL', 'Saat volatil: TP 1.5R dengan trailing 0.7 ATR(H1) setelah +0.7R.', { modes: { HIGH: { tpR: 1.5, trail: 0.7, trailAt: 0.7 } } });
addAd('ad13', 'ADAPT VOL-KELUAR-M15', 'Saat volatil: keluar cepat saat God 62 M15 berbalik, TP 1.5R.', { modes: { HIGH: { exit: 'm15', tpR: 1.5 } } });
addAd('ad14', 'ADAPT SESI-PANAS-CEPAT', 'Sesi panas (vx >= 1.2): TP 1.2R dan keluar dini bila setelah 6 candle belum pernah untung 0.3R dan sudah rugi 0.6R.', { hot: HOTS, vxHot: 1.2, modes: { HOT: { tpR: 1.2, early: EARLY2 } } });
addAd('ad15', 'ADAPT VOL-BREAKOUT8', 'Saat volatil: tidak memakai flip M15 (rawan palsu), masuk hanya bila harga menembus high/low 8 candle M15 searah tren H4.', { modes: { HIGH: { trigger: 'break', breakN: 8 } } });
addAd('ad16', 'ADAPT VOL-BREAKOUT12', 'Saat volatil: pemicu breakout 12 candle, SL 1.5x.', { modes: { HIGH: { trigger: 'break', breakN: 12, slMul: 1.5 } } });
addAd('ad17', 'ADAPT PANAS-BREAKOUT', 'Sesi panas atau volatil: pemicu breakout 8 candle dan ukuran 0.67x.', { hot: HOTS, vxHot: 1.2, modes: { HOT: { trigger: 'break', breakN: 8, sizeMul: 0.67 }, HIGH: { trigger: 'break', breakN: 8, sizeMul: 0.67 } } });
addAd('ad18', 'ADAPT SELALU-BREAKOUT', 'Pembanding: pemicu breakout 8 candle di semua kondisi (tanpa flip M15).', { base: { trigger: 'break', breakN: 8 } });
addAd('ad19', 'ADAPT SESI-LDN-JEDA', 'London pagi dijeda; OVL dan NY dengan SL 1.5x dan ukuran 0.67x; ASIA dan LATE metode dasar (tahan sampai H1 berbalik).', { sesModes: { LDN: SKIP, OVL: DEF, NY: DEF } });
addAd('ad20', 'ADAPT SESI-ASIA-NY', 'Hanya masuk di sesi ASIA, NY, dan LATE (jeda di LDN dan OVL).', { sesModes: { LDN: SKIP, OVL: SKIP } });
addAd('ad21', 'ADAPT SESI-LDN-HATI2', 'Hanya London pagi yang dibuat berhati-hati: SL 1.5x, ukuran 0.67x, impas +0.8R; lainnya dasar.', { sesModes: { LDN: DEF } });
addAd('ad22', 'ADAPT SESI-NY-HATI2', 'Hanya New York yang dibuat berhati-hati: SL 1.5x, ukuran 0.67x, impas +0.8R; lainnya dasar.', { sesModes: { NY: DEF } });
addAd('ad23', 'ADAPT UKURAN-SESI', 'Ukuran posisi menurut sesi: ASIA 1, LDN 0.5, OVL 0.5, NY 0.75, LATE 1 (metode sama).', { sesSize: { ASIA: 1, LDN: 0.5, OVL: 0.5, NY: 0.75, LATE: 1 } });
addAd('ad24', 'ADAPT SPREAD<=0.10R', 'Dasar SL 0.7 ATR(H1); tidak masuk bila spread > 10% dari jarak SL (spread melebar saat volatil).', { riskAtr: 0.7, sprMaxR: 0.1 });
addAd('ad25', 'ADAPT SPREAD-LEBARKAN', 'Bila spread melebar, SL dilebarkan agar spread maksimal 8% dari SL; tidak masuk bila tetap > 15%.', { sprMaxR: 0.15, sprWiden: 0.08 });
addAd('ad26', 'ADAPT SPREAD+JEDA-VOL', 'Spread maks 10% dari SL dan jeda saat vx >= 1.5.', { sprMaxR: 0.1, modes: { HIGH: SKIP } });
addAd('ad27', 'ADAPT SPREAD+PANAS', 'Spread maks 20% dari SL; sesi panas (vx >= 1.2) SL 1.5x dan ukuran 0.67x.', { sprMaxR: 0.2, hot: HOTS, vxHot: 1.2, modes: { HOT: { slMul: 1.5, sizeMul: 0.67 } } });
addAd('ad28', 'ADAPT LENGKAP', 'Volatilitas rendah: trailing 1 ATR(H1) setelah +1R. Normal: impas +1R. Sesi panas: SL 1.5x dan ukuran 0.67x. Lonjakan: jeda.', { hot: HOTS, vxHot: 1.2, vxHigh: 1.6, modes: { LOW: { trail: 1, trailAt: 1 }, NORMAL: { beR: 1 }, HOT: { slMul: 1.5, sizeMul: 0.67, beR: 0.8 }, HIGH: SKIP } });
addAd('ad29', 'ADAPT LENGKAP+SPREAD', 'Seperti ADAPT LENGKAP dengan SL dasar 0.8 ATR(H1) dan spread maks 15% dari SL.', { riskAtr: 0.8, sprMaxR: 0.15, hot: HOTS, vxHot: 1.2, vxHigh: 1.6, modes: { LOW: { trail: 1, trailAt: 1 }, NORMAL: { beR: 1 }, HOT: { slMul: 1.5, sizeMul: 0.67, beR: 0.8 }, HIGH: SKIP } });
addAd('ad30', 'ADAPT LENGKAP-TAHAN', 'Volatilitas rendah: tahan sampai tren H4 berbalik dengan trailing. Normal: keluar dini bila setup gagal. Sesi panas: berhati-hati. Lonjakan: jeda. Spread maks 15%, anti-sideways.', { sprMaxR: 0.15, erMin: 0.25, hot: HOTS, vxHot: 1.2, vxHigh: 1.6, modes: { LOW: { exit: 'h4', trail: 1, trailAt: 1 }, NORMAL: { early: { bars: 8, mfe: 0.3, adv: 0.6 } }, HOT: { slMul: 1.5, sizeMul: 0.67, beR: 0.8 }, HIGH: SKIP } });

// ===== 150 varian generasi baru (masing-masing 50), diturunkan dari 3 pemenang uji mundur sebelumnya:
//  ADAPT SPREAD<=0.10R, ADAPT SESI-ASIA-NY, dan 3A SL0.7. Dipilih dari pola yang paling kuat di seluruh log lama:
//  (1) sesi OVL (jam 12-16 data) adalah sumber kerugian terbesar -> dilarang di semua 150 varian ini;
//  (2) vx (lonjakan volatilitas) 1.5-2.0 adalah "sweet spot"; <1.0 (sepi) dan >=3.0 (spike berita) sama-sama buruk;
//  (3) keluarga 3A (mtf) dulu buta sesi -> sekarang dicangkok larangan sesi yang sama.
// Semua tetap paper-only (on:true di M15 Lab) sampai dipilih manual sebagai Varian Live di Control Tower -> baru dieksekusi EA MT5.

// ---- Keluarga 1: ADAPT SPREAD-VX (50) — turunan ADAPT SPREAD<=0.10R + pita vx dua sisi + larangan sesi OVL.
const VXB1 = [
  { lo: 1.5, hi: 2.0, tag: 'VX1.5-2.0' }, { lo: 1.2, hi: 2.2, tag: 'VX1.2-2.2' }, { lo: 1.3, hi: 2.5, tag: 'VX1.3-2.5' },
  { lo: 1.0, hi: 2.0, tag: 'VX1.0-2.0' }, { lo: 1.5, hi: 3.0, tag: 'VX1.5-3.0' }
];
const SPC1 = [0.06, 0.08, 0.10, 0.12, 0.15];
const SES1 = [
  { tag: 'ASIA-NY-LATE', m: { LDN: SKIP, OVL: SKIP } },
  { tag: 'NY-LATE', m: { ASIA: SKIP, LDN: SKIP, OVL: SKIP } }
];
(() => { let n = 1; for (const sp of SPC1) for (const vb of VXB1) for (const so of SES1) {
  const id = 'asx' + String(n).padStart(2, '0'), nm = `ADAPT SPREAD-VX ${String(n).padStart(2, '0')} (SPR${sp}/${vb.tag}/${so.tag})`;
  addAd(id, nm, `Turunan ADAPT SPREAD<=0.10R (SL dasar 0.7 ATR H1): tidak masuk bila spread > ${Math.round(sp * 100)}% dari SL; hanya masuk bila vx di ${vb.lo}-${vb.hi} (di luar itu dijeda); hanya sesi ${so.tag} (OVL selalu dilarang, terbukti sumber kerugian terbesar di uji sebelumnya).`,
    { riskAtr: 0.7, sprMaxR: sp, vxLow: vb.lo, vxHigh: vb.hi, modes: { LOW: SKIP, HIGH: SKIP }, sesModes: so.m });
  n++;
} })();

// ---- Keluarga 2: ADAPT SESI-PRIME (50) — turunan ADAPT SESI-ASIA-NY (WR 86% tapi baru 7 trade) + batas vx atas + pemicu M15/H1.
const SES2 = [
  { tag: 'ASIA-NY', m: { LDN: SKIP, OVL: SKIP, LATE: SKIP } },
  { tag: 'NY-LATE', m: { ASIA: SKIP, LDN: SKIP, OVL: SKIP } },
  { tag: 'ASIA-NY-LATE', m: { LDN: SKIP, OVL: SKIP } },
  { tag: 'ASIA-LATE', m: { LDN: SKIP, OVL: SKIP, NY: SKIP } },
  { tag: 'LDN-NY-LATE', m: { ASIA: SKIP, OVL: SKIP } }
];
const VXCAP2 = [1.8, 2.0, 2.2, 2.5, 3.0];
const TRIG2 = [{ tag: 'M15', base: { trigger: 'm15' } }, { tag: 'H1', base: { trigger: 'h1' } }];
(() => { let n = 1; for (const so of SES2) for (const vc of VXCAP2) for (const tg of TRIG2) {
  const id = 'asp' + String(n).padStart(2, '0'), nm = `ADAPT SESI-PRIME ${String(n).padStart(2, '0')} (${so.tag}/VX<=${vc}/${tg.tag})`;
  addAd(id, nm, `Turunan ADAPT SESI-ASIA-NY: hanya masuk di sesi ${so.tag}; dijeda bila vx >= ${vc} (lonjakan/berita); pemicu entry ${tg.tag === 'H1' ? 'H1 baru searah H4 (lebih awal)' : 'M15 berbalik searah (seperti semula)'}.`,
    { riskAtr: 0.8, vxHigh: vc, modes: { HIGH: SKIP }, sesModes: so.m, base: tg.base });
  n++;
} })();

// ---- Keluarga 3: 3A SL-REGIME (50) — turunan 3A SL0.7 + ambang 'siap' H1 lebih ketat + larangan sesi LDN/OVL dicangkok dari keluarga ADAPT.
const READY3 = [
  { tag: 'ALIGNED', p: { ready: 'aligned' } },
  { tag: 'FRESH2', p: { ready: 'fresh', freshBars: 2 } },
  { tag: 'FRESH3', p: { ready: 'fresh', freshBars: 3 } },
  { tag: 'FRESH6', p: { ready: 'fresh', freshBars: 6 } },
  { tag: 'FRESH8', p: { ready: 'fresh', freshBars: 8 } }
];
const SL3 = [0.5, 0.6, 0.7, 0.8, 0.9];
const TRIG3 = [{ tag: 'M15', trigger: 'm15' }, { tag: 'H1', trigger: 'h1' }];
(() => { let n = 1; for (const sl of SL3) for (const rd of READY3) for (const tg of TRIG3) {
  const id = 'm3r' + String(n).padStart(2, '0'), nm = `3A SL-REGIME ${String(n).padStart(2, '0')} (SL${sl}/${rd.tag}/${tg.tag})`;
  addMt(id, nm, `Turunan 3A SL0.7: SL ${sl} ATR(H1); H1 dianggap 'siap' ${rd.tag === 'ALIGNED' ? 'bila searah H4 (longgar, seperti semula)' : 'bila baru berbalik searah H4 dalam ' + rd.p.freshBars + ' candle (lebih awal/ketat)'}; pemicu di ${tg.tag}. TAMBAHAN baru: hanya sesi ASIA/NY/LATE (LDN & OVL dilarang -- sumber kerugian terbesar di seluruh log lama; keluarga 3A dulu tidak punya filter ini sama sekali).`,
    { riskAtr: sl, trigger: tg.trigger, sess: [16, 7], ...rd.p });
  n++;
} })();

module.exports = { SIGS, EXTRA, guardSl, htfDir, h1Trend, volRatio, impulse, retest, effRatio };
