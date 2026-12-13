// 現金支出メモ：画面に依存しない処理（保存形式・ME の CSV・集計・端末間の統合）
(function (global) {
  'use strict';

  const ME_COLUMNS = ['計算対象', '日付', '内容', '金額（円）', '保有金融機関', '大項目', '中項目', 'メモ', '振替', 'ID'];
  const CASH = '現金出納帳';

  // ---------- 小物 ----------
  const pad = n => String(n).padStart(2, '0');
  function todayStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function ymOf(dateStr) { return dateStr.slice(0, 7); }
  function addMonths(ym, n) {
    let y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + '-' + pad(m + 1);
  }
  function uid() {
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  // 全角数字・カンマ・円記号などを取り除いて半角の数字だけにする
  function toHalfWidthDigits(s) {
    return String(s == null ? '' : s)
      .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/[，,、\s円¥￥]/g, '')
      .replace(/[－ー−]/g, '-');
  }
  // 金額：正の整数だけを受け付ける。だめなら NaN
  function parseAmount(s) {
    const t = toHalfWidthDigits(s);
    if (!/^\d+$/.test(t)) return NaN;
    const n = parseInt(t, 10);
    return n > 0 && n <= 99999999 ? n : NaN;
  }
  function yen(n) { return Number(n).toLocaleString('ja-JP') + '円'; }

  // ---------- 状態 ----------
  function emptyState() {
    return { app: 'cash-memo', version: 1, entries: [], deleted: {}, customMiddles: { expense: {}, income: {} }, lastExportAt: null };
  }
  function normalizeState(s) {
    const e = emptyState();
    if (!s || typeof s !== 'object') return e;
    e.entries = Array.isArray(s.entries) ? s.entries.filter(x => x && x.id && x.date && x.amount > 0) : [];
    e.deleted = s.deleted && typeof s.deleted === 'object' ? s.deleted : {};
    if (s.customMiddles) {
      e.customMiddles.expense = s.customMiddles.expense || {};
      e.customMiddles.income = s.customMiddles.income || {};
    }
    e.lastExportAt = s.lastExportAt || null;
    return e;
  }
  function makeEntry(f, now) {
    now = now || Date.now();
    return {
      id: f.id || uid(),
      kind: f.kind === 'income' ? 'income' : 'expense',
      large: f.large, middle: f.middle,
      amount: f.amount,
      date: f.date,
      account: f.account || CASH,
      place: (f.place || '').trim(),
      note: (f.note || '').trim(),
      origin: f.origin || 'memo',
      meId: f.meId || '',
      meDone: !!f.meDone,
      calc: f.calc !== false,
      transfer: !!f.transfer,
      receipt: !!f.receipt,
      createdAt: f.createdAt || now,
      updatedAt: now
    };
  }

  // カテゴリ（ME の一覧＋自分で足した中項目）
  function categoryTree(cats, state, kind) {
    const base = kind === 'income' ? cats.income : cats.expense;
    const extra = (state.customMiddles && state.customMiddles[kind]) || {};
    return base.map(g => ({ L: g.L, M: g.M.concat((extra[g.L] || []).filter(m => g.M.indexOf(m) < 0)) }));
  }
  function addCustomMiddle(cats, state, kind, large, middle) {
    middle = (middle || '').trim();
    if (!middle) return false;
    const tree = categoryTree(cats, state, kind);
    const g = tree.find(x => x.L === large);
    if (!g || g.M.indexOf(middle) >= 0) return false;
    const box = state.customMiddles[kind];
    (box[large] = box[large] || []).push(middle);
    return true;
  }

  // ---------- CSV ----------
  function decodeCsvBuffer(buf) {
    const bytes = new Uint8Array(buf);
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, ''), encoding: 'UTF-8' };
    } catch (e) {
      return { text: new TextDecoder('shift_jis').decode(bytes), encoding: 'Shift_JIS' };
    }
  }
  function parseCsv(text) {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); rows.push(row); row = []; f = '';
      } else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.filter(r => r.some(v => v.trim() !== ''));
  }
  function csvCell(v) {
    v = v == null ? '' : String(v);
    return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function normDate(s) {
    const m = String(s || '').trim().match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})/);
    if (!m) return '';
    const y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    return y + '-' + pad(mo) + '-' + pad(d);
  }
  // ME の入出金 CSV を読む。列は ME 公式の「計算対象、日付、内容、金額（円）、保有金融機関、大項目、中項目、メモ、振替、ID」
  function parseMeCsv(text) {
    const rows = parseCsv(text);
    const norm = h => String(h).trim().replace(/\(/g, '（').replace(/\)/g, '）');
    const hi = rows.findIndex(r => r.map(norm).indexOf('日付') >= 0 && r.map(norm).some(h => h.indexOf('金額') === 0));
    if (hi < 0) return { rows: [], errors: ['ME の入出金 CSV の見出し（日付・金額など）が見つかりません'], missing: ME_COLUMNS };
    const head = rows[hi].map(norm);
    const col = name => head.indexOf(name);
    const idx = {};
    ME_COLUMNS.forEach(n => { idx[n] = col(n); });
    if (idx['金額（円）'] < 0) idx['金額（円）'] = head.findIndex(h => h.indexOf('金額') === 0);
    const missing = ME_COLUMNS.filter(n => idx[n] < 0);
    const out = [], errors = [];
    rows.slice(hi + 1).forEach((r, k) => {
      const g = n => idx[n] >= 0 ? String(r[idx[n]] == null ? '' : r[idx[n]]).trim() : '';
      const date = normDate(g('日付'));
      const amt = parseInt(toHalfWidthDigits(g('金額（円）')), 10);
      if (!date || !isFinite(amt) || amt === 0) { errors.push((hi + k + 2) + '行目を読めませんでした'); return; }
      out.push({
        calc: g('計算対象') !== '0',
        date, content: g('内容'), amount: amt,
        account: g('保有金融機関'), large: g('大項目'), middle: g('中項目'),
        memo: g('メモ'), transfer: g('振替') === '1', meId: g('ID')
      });
    });
    return { rows: out, errors, missing };
  }
  function entryFromMe(r, now) {
    return makeEntry({
      kind: r.amount < 0 ? 'expense' : 'income',
      large: r.large || '未分類', middle: r.middle || '未分類',
      amount: Math.abs(r.amount), date: r.date,
      account: r.account, place: r.content, note: r.memo,
      origin: 'me', meId: r.meId, meDone: true, calc: r.calc, transfer: r.transfer
    }, now);
  }
  // 取り込み計画：ME の ID で重複を避け、手入力した記録で ME に写したものは紐付ける
  function planImport(state, meRows) {
    const byMeId = new Map();
    state.entries.forEach(e => { if (e.meId) byMeId.set(e.meId, e); });
    const free = state.entries.filter(e => e.origin === 'memo' && !e.meId);
    const used = new Set();
    const plan = { add: [], link: [], already: [], seen: new Set() };
    meRows.forEach(r => {
      if (r.meId && (byMeId.has(r.meId) || plan.seen.has(r.meId))) { plan.already.push(r); return; }
      if (r.meId) plan.seen.add(r.meId);
      const kind = r.amount < 0 ? 'expense' : 'income', amount = Math.abs(r.amount);
      const same = e => !used.has(e.id) && e.kind === kind && e.date === r.date && e.amount === amount && (e.account || '') === (r.account || '');
      const strict = free.filter(e => same(e) && e.large === r.large && e.middle === r.middle);
      const hit = strict.find(e => e.place === r.content) || strict[0] || free.find(same);
      if (hit && !r.transfer) { used.add(hit.id); plan.link.push({ entryId: hit.id, row: r, exact: strict.indexOf(hit) >= 0 }); }
      else plan.add.push(r);
    });
    delete plan.seen;
    return plan;
  }
  function applyImport(cats, state, plan, now) {
    now = now || Date.now();
    plan.link.forEach(l => {
      const e = state.entries.find(x => x.id === l.entryId);
      if (e) { e.meId = l.row.meId; e.meDone = true; e.updatedAt = now; }
    });
    plan.add.forEach(r => {
      const e = entryFromMe(r, now);
      state.entries.push(e);
      // ME 側で増えた中項目は、自分の一覧にも足す
      const tree = categoryTree(cats, state, e.kind);
      const g = tree.find(x => x.L === e.large);
      if (g && g.M.indexOf(e.middle) < 0) addCustomMiddle(cats, state, e.kind, e.large, e.middle);
    });
    return { added: plan.add.length, linked: plan.link.length, already: plan.already.length };
  }
  // ME と同じ列の CSV（Excel などで見るため。ME 自体は CSV を取り込めない）
  function toMeCsv(entries) {
    const lines = [ME_COLUMNS.join(',')];
    entries.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0).forEach(e => {
      lines.push([
        e.calc ? 1 : 0, e.date.replace(/-/g, '/'), e.place,
        (e.kind === 'expense' ? -1 : 1) * e.amount, e.account,
        e.large, e.middle, e.note, e.transfer ? 1 : 0, e.meId || ''
      ].map(csvCell).join(','));
    });
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  // ---------- 集計 ----------
  function counts(e) { return e.calc && !e.transfer; }
  function inScope(e, scope) {
    if (scope === 'cash') return e.account === CASH;
    if (scope === 'memo') return e.origin === 'memo';
    return true;
  }
  function monthSummary(entries, ym, scope) {
    const list = entries.filter(e => ymOf(e.date) === ym && inScope(e, scope) && counts(e));
    let income = 0, expense = 0;
    const large = new Map(), place = new Map(), incomeBy = new Map();
    list.forEach(e => {
      if (e.kind === 'income') {
        income += e.amount;
        incomeBy.set(e.middle, (incomeBy.get(e.middle) || 0) + e.amount);
        return;
      }
      expense += e.amount;
      let g = large.get(e.large);
      if (!g) { g = { large: e.large, total: 0, mids: new Map() }; large.set(e.large, g); }
      g.total += e.amount;
      g.mids.set(e.middle, (g.mids.get(e.middle) || 0) + e.amount);
      const p = e.place || '（支出先なし）';
      const q = place.get(p) || { place: p, total: 0, count: 0 };
      q.total += e.amount; q.count++; place.set(p, q);
    });
    const byLarge = [...large.values()].map(g => ({
      large: g.large, total: g.total,
      middles: [...g.mids].map(([middle, total]) => ({ middle, total })).sort((a, b) => b.total - a.total)
    })).sort((a, b) => b.total - a.total);
    return {
      ym, income, expense, balance: income - expense, count: list.length,
      byLarge,
      byPlace: [...place.values()].sort((a, b) => b.total - a.total),
      incomeBy: [...incomeBy].map(([middle, total]) => ({ middle, total })).sort((a, b) => b.total - a.total)
    };
  }
  function placeSeries(entries, place, endYm, n, scope) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const ym = addMonths(endYm, -i);
      let total = 0, count = 0;
      entries.forEach(e => {
        if (e.kind === 'expense' && counts(e) && inScope(e, scope) && ymOf(e.date) === ym && e.place === place) { total += e.amount; count++; }
      });
      out.push({ ym, total, count });
    }
    return out;
  }
  function yearTable(entries, year, scope) {
    const rows = [];
    for (let m = 1; m <= 12; m++) {
      const s = monthSummary(entries, year + '-' + pad(m), scope);
      rows.push({ ym: s.ym, income: s.income, expense: s.expense, balance: s.balance });
    }
    return rows;
  }
  function dayTotals(entries, ym) {
    const map = {};
    entries.forEach(e => {
      if (ymOf(e.date) !== ym || !counts(e)) return;
      const d = map[e.date] || (map[e.date] = { income: 0, expense: 0 });
      d[e.kind] += e.amount;
    });
    return map;
  }
  // よく使う組み合わせ（自販機・飲み物 130円 など）
  function frequentCombos(entries, limit) {
    const map = new Map();
    entries.filter(e => e.origin === 'memo').forEach(e => {
      const k = [e.kind, e.large, e.middle, e.place, e.note].join('\u0001');
      const c = map.get(k) || { kind: e.kind, large: e.large, middle: e.middle, place: e.place, note: e.note, count: 0, last: '', amount: 0 };
      c.count++;
      const t = e.date + String(e.createdAt).padStart(15, '0');
      if (t > c.last) { c.last = t; c.amount = e.amount; }
      map.set(k, c);
    });
    return [...map.values()].sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : -1)).slice(0, limit || 4);
  }
  function suggestions(entries, field, seeds) {
    const count = new Map();
    entries.forEach(e => { const v = e[field]; if (v) count.set(v, (count.get(v) || 0) + 1); });
    const ranked = [...count].sort((a, b) => b[1] - a[1]).map(x => x[0]);
    return ranked.concat((seeds || []).filter(s => !count.has(s)));
  }

  // ---------- 端末間の統合（書き出したファイルを別の端末で読み込む） ----------
  function mergeStates(local, incoming) {
    const out = normalizeState(JSON.parse(JSON.stringify(local)));
    const inc = normalizeState(incoming);
    const res = { added: 0, updated: 0, removed: 0 };
    Object.keys(inc.deleted).forEach(id => {
      out.deleted[id] = Math.max(out.deleted[id] || 0, inc.deleted[id]);
    });
    const byId = new Map(out.entries.map(e => [e.id, e]));
    inc.entries.forEach(e => {
      if ((out.deleted[e.id] || 0) >= e.updatedAt) return;
      const cur = byId.get(e.id);
      if (!cur) { byId.set(e.id, e); res.added++; }
      else if (e.updatedAt > cur.updatedAt) { byId.set(e.id, e); res.updated++; }
    });
    let list = [...byId.values()].filter(e => {
      const gone = (out.deleted[e.id] || 0) >= e.updatedAt;
      if (gone && local.entries.some(x => x.id === e.id)) res.removed++;
      return !gone;
    });
    // 同じ ME の明細を両方の端末で取り込んでいた場合は1件にまとめる
    const byMe = new Map();
    list.forEach(e => {
      if (!e.meId) return;
      const o = byMe.get(e.meId);
      if (!o) { byMe.set(e.meId, e); return; }
      const [keep, drop] = (e.origin === 'memo' && o.origin !== 'memo') || (e.origin === o.origin && e.updatedAt > o.updatedAt) ? [e, o] : [o, e];
      byMe.set(e.meId, keep);
      out.deleted[drop.id] = Math.max(out.deleted[drop.id] || 0, drop.updatedAt);
    });
    list = list.filter(e => !((out.deleted[e.id] || 0) >= e.updatedAt));
    out.entries = list;
    ['expense', 'income'].forEach(k => {
      const box = out.customMiddles[k];
      Object.keys(inc.customMiddles[k] || {}).forEach(L => {
        box[L] = box[L] || [];
        inc.customMiddles[k][L].forEach(m => { if (box[L].indexOf(m) < 0) box[L].push(m); });
      });
    });
    return { state: out, result: res };
  }

  global.CM = {
    ME_COLUMNS, CASH, pad, todayStr, ymOf, addMonths, uid, toHalfWidthDigits, parseAmount, yen,
    emptyState, normalizeState, makeEntry, categoryTree, addCustomMiddle,
    decodeCsvBuffer, parseCsv, csvCell, normDate, parseMeCsv, entryFromMe, planImport, applyImport, toMeCsv,
    inScope, monthSummary, placeSeries, yearTable, dayTotals, frequentCombos, suggestions, mergeStates
  };
})(typeof window !== 'undefined' ? window : globalThis);
