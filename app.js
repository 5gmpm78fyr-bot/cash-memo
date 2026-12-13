// 現金支出メモ：画面
{
  'use strict';
  const C = window.CM, CATS = window.ME_CATEGORIES;
  const APP_VERSION = '1.1.1';
  const KEY = 'cashMemo.v1';
  const PLACE_SEEDS = ['自販機', 'スーパー'];
  const NOTE_SEEDS = ['飲み物', 'お弁当', 'うどん'];
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const WD = ['日', '月', '火', '水', '木', '金', '土'];

  // ---------- 保存 ----------
  let state = C.emptyState();
  let storageOk = true;
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) state = C.normalizeState(JSON.parse(raw));
    } catch (e) {
      storageOk = false;
      try { const raw = localStorage.getItem(KEY); if (raw) localStorage.setItem(KEY + '.broken', raw); } catch (_) {}
    }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); storageOk = true; return true; }
    catch (e) { storageOk = false; toast('この端末に保存できませんでした。空き容量を確かめてください'); return false; }
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // ---------- 共通 ----------
  let toastTimer = 0;
  function toast(msg, btnLabel, onBtn, sticky) {
    $('toastMsg').textContent = msg;
    const b = $('toastBtn');
    b.hidden = !btnLabel;
    b.textContent = btnLabel || '';
    b.onclick = () => { $('toast').hidden = true; onBtn && onBtn(); };
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(() => { $('toast').hidden = true; }, btnLabel ? 10000 : 3000);
  }
  function fmtDate(d) {
    const [y, m, dd] = d.split('-').map(Number);
    return y + '年' + m + '月' + dd + '日（' + WD[new Date(y, m - 1, dd).getDay()] + '）';
  }
  function fmtYm(ym) { return ym.slice(0, 4) + '年' + Number(ym.slice(5, 7)) + '月'; }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      const t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (_) {}
      t.remove(); return ok;
    }
  }
  function downloadBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function stamp() {
    const d = new Date();
    return C.todayStr(d) + '_' + C.pad(d.getHours()) + C.pad(d.getMinutes());
  }

  // ---------- タブ ----------
  let tab = 'input';
  function go(name) {
    tab = name;
    document.querySelectorAll('section.tab').forEach(s => s.classList.toggle('on', s.id === 'tab-' + name));
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.go === name));
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    render();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h !== tab && ['input', 'list', 'sum', 'me'].indexOf(h) >= 0) go(h); });

  // ---------- 入力 ----------
  const form = { kind: 'expense', date: C.todayStr(), calYm: C.ymOf(C.todayStr()), editingId: null };

  function fillLarge(selected) {
    const tree = C.categoryTree(CATS, state, form.kind);
    const ph = form.kind === 'expense' ? '<option value="">大項目を選ぶ</option>' : '';
    $('large').innerHTML = ph + tree.map(g => '<option>' + esc(g.L) + '</option>').join('');
    $('large').value = selected != null ? selected : (form.kind === 'income' ? '収入' : '');
    fillMiddle();
  }
  function fillMiddle(selected) {
    const tree = C.categoryTree(CATS, state, form.kind);
    const g = tree.find(x => x.L === $('large').value);
    $('middle').innerHTML = '<option value="">中項目を選ぶ</option>' + (g ? g.M.map(m => '<option>' + esc(m) + '</option>').join('') : '');
    $('middle').disabled = !g;
    if (g && g.M.length === 1) $('middle').value = g.M[0];
    if (selected != null) $('middle').value = selected;
  }
  function fillAccounts(selected) {
    const extra = [...new Set(state.entries.map(e => e.account).filter(a => a && CATS.accounts.indexOf(a) < 0))];
    $('account').innerHTML = CATS.accounts.concat(extra).map(a => '<option>' + esc(a) + '</option>').join('');
    $('account').value = selected || C.CASH;
  }
  function setKind(kind, keep) {
    form.kind = kind;
    $('kind').value = kind;
    $('accountLabel').textContent = kind === 'income' ? '入金先' : '支出元';
    $('placeLabel').textContent = kind === 'income' ? '入金元（例：給料、お祝い）' : '支出先（例：自販機、スーパー）';
    if (!keep) fillLarge();
    renderChips();
    renderCombos();
  }
  $('kind').addEventListener('change', () => setKind($('kind').value));
  ['kind', 'large', 'middle', 'amount', 'place', 'note', 'receipt'].forEach(id => $(id).addEventListener('input', () => { $('formMsg').textContent = ''; }));
  $('large').addEventListener('change', () => fillMiddle());
  $('amount').addEventListener('input', () => {
    const el = $('amount'), v = C.toHalfWidthDigits(el.value).replace(/[^0-9]/g, '');
    if (v !== el.value) el.value = v;
  });

  function renderCal() {
    const ym = form.calYm, y = +ym.slice(0, 4), m = +ym.slice(5, 7);
    $('calTitle').textContent = y + '年' + m + '月';
    const first = new Date(y, m - 1, 1).getDay(), days = new Date(y, m, 0).getDate();
    const totals = C.dayTotals(state.entries, ym), today = C.todayStr();
    let h = WD.map(w => '<div class="wd">' + w + '</div>').join('');
    for (let i = 0; i < first; i++) h += '<div class="day blank"></div>';
    for (let d = 1; d <= days; d++) {
      const ds = ym + '-' + C.pad(d), w = (first + d - 1) % 7, t = totals[ds];
      const cls = ['day', w === 0 ? 'sun' : '', w === 6 ? 'sat' : '', ds === today ? 'today' : '', ds === form.date ? 'sel' : ''].join(' ');
      h += '<button class="' + cls + '" data-d="' + ds + '" aria-label="' + esc(fmtDate(ds)) + '"' + (ds === form.date ? ' aria-pressed="true"' : '') + '><span class="n">' + d + '</span>' +
        (t && t.expense ? '<span class="t">-' + t.expense.toLocaleString('ja-JP') + '</span>' : '') +
        (t && t.income ? '<span class="ti">+' + t.income.toLocaleString('ja-JP') + '</span>' : '') + '</button>';
    }
    $('calGrid').innerHTML = h;
    $('dateLabel').textContent = fmtDate(form.date);
  }
  $('calGrid').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-d]');
    if (!b) return;
    form.date = b.dataset.d; renderCal();
  });
  $('calPrev').addEventListener('click', () => { form.calYm = C.addMonths(form.calYm, -1); renderCal(); });
  $('calNext').addEventListener('click', () => { form.calYm = C.addMonths(form.calYm, 1); renderCal(); });
  $('calToday').addEventListener('click', () => { form.date = C.todayStr(); form.calYm = C.ymOf(form.date); renderCal(); });

  function renderChips() {
    const ents = state.entries.filter(e => e.kind === form.kind);
    const places = C.suggestions(ents, 'place', form.kind === 'expense' ? PLACE_SEEDS : []);
    const notes = C.suggestions(ents, 'note', form.kind === 'expense' ? NOTE_SEEDS : []);
    $('placeList').innerHTML = places.map(p => '<option value="' + esc(p) + '">').join('');
    $('noteList').innerHTML = notes.map(p => '<option value="' + esc(p) + '">').join('');
    $('placeChips').innerHTML = places.slice(0, 6).map(p => '<button type="button" data-v="' + esc(p) + '">' + esc(p) + '</button>').join('');
    $('noteChips').innerHTML = notes.slice(0, 6).map(p => '<button type="button" data-v="' + esc(p) + '">' + esc(p) + '</button>').join('');
  }
  $('placeChips').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) $('place').value = b.dataset.v; });
  $('noteChips').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) $('note').value = b.dataset.v; });

  let combos = [];
  function renderCombos() {
    combos = C.frequentCombos(state.entries.filter(e => e.kind === form.kind), 4);
    $('comboWrap').hidden = !combos.length || !!form.editingId;
    $('combos').innerHTML = combos.map((c, i) =>
      '<button type="button" data-i="' + i + '"><b>' + esc([c.place, c.note].filter(Boolean).join('・') || c.middle) + '</b><small>' + esc(c.middle) + '　' + esc(C.yen(c.amount)) + '</small></button>').join('');
  }
  $('combos').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-i]');
    if (!b) return;
    const c = combos[+b.dataset.i];
    fillLarge(c.large); fillMiddle(c.middle);
    $('amount').value = c.amount; $('place').value = c.place; $('note').value = c.note;
    $('formMsg').textContent = '';
  });

  function resetForm(keepDate) {
    form.editingId = null;
    $('editBanner').hidden = true; $('editBtns').hidden = true;
    $('save').textContent = '保存する';
    $('amount').value = ''; $('place').value = ''; $('note').value = ''; $('receipt').value = 'なし';
    $('formMsg').textContent = '';
    if (!keepDate) { form.date = C.todayStr(); form.calYm = C.ymOf(form.date); }
    setKind(form.kind);
    fillAccounts();
    renderCal();
  }
  function startEdit(id) {
    const e = state.entries.find(x => x.id === id);
    if (!e) return;
    go('input');
    form.editingId = id;
    setKind(e.kind, true);
    fillLarge(e.large); fillMiddle(e.middle);
    fillAccounts(e.account);
    $('amount').value = e.amount; $('place').value = e.place; $('note').value = e.note; $('receipt').value = e.receipt ? 'あり' : 'なし';
    form.date = e.date; form.calYm = C.ymOf(e.date);
    $('editBanner').hidden = false; $('editBtns').hidden = false;
    $('comboWrap').hidden = true;
    $('save').textContent = '直した内容で保存する';
    $('formMsg').textContent = '';
    renderCal();
  }
  $('cancelEdit').addEventListener('click', () => resetForm(true));

  $('save').addEventListener('click', () => {
    const amount = C.parseAmount($('amount').value);
    const large = $('large').value, middle = $('middle').value;
    const err = !large ? '大項目を選んでください' : !middle ? '中項目を選んでください' : isNaN(amount) ? '金額を半角の数字（1以上）で入れてください' : '';
    $('formMsg').textContent = err;
    if (err) { (!large ? $('large') : !middle ? $('middle') : $('amount')).focus(); return; }
    const fields = { kind: form.kind, large, middle, amount, date: form.date, account: $('account').value, place: $('place').value, note: $('note').value, receipt: $('receipt').value === 'あり' };
    if (form.editingId) {
      const e = state.entries.find(x => x.id === form.editingId);
      if (e) {
        const before = JSON.stringify([e.kind, e.large, e.middle, e.amount, e.date, e.account, e.place, e.note]);
        Object.assign(e, C.makeEntry(Object.assign({}, e, fields)));
        if (e.origin === 'memo' && e.meDone && before !== JSON.stringify([e.kind, e.large, e.middle, e.amount, e.date, e.account, e.place, e.note])) {
          toast('直しました。ME 側も同じように直してください');
        } else toast('直しました');
      }
      save(); resetForm(true); go('list');
      return;
    }
    const e = C.makeEntry(fields);
    state.entries.push(e);
    if (!save()) { state.entries.pop(); return; }
    toast('保存しました　' + C.yen(amount) + (e.place ? '　' + e.place : ''), '取り消す', () => {
      state.entries = state.entries.filter(x => x.id !== e.id); save(); render();
    });
    const keepKind = form.kind;
    resetForm(true);
    setKind(keepKind);
    renderCal();
    renderBackupBanner();
  });

  $('delete').addEventListener('click', () => {
    const e = state.entries.find(x => x.id === form.editingId);
    if (!e) return;
    removeEntry(e);
    resetForm(true); go('list');
  });
  function removeEntry(e) {
    const now = Date.now();
    state.entries = state.entries.filter(x => x.id !== e.id);
    state.deleted[e.id] = now;
    save();
    toast('削除しました', '元に戻す', () => {
      delete state.deleted[e.id];
      e.updatedAt = Date.now();
      state.entries.push(e); save(); render();
    });
  }

  function renderBackupBanner() {
    const last = state.lastExportAt || 0;
    const changed = state.entries.some(e => e.updatedAt > last) || Object.values(state.deleted).some(t => t > last);
    const days = last ? Math.floor((Date.now() - last) / 86400000) : null;
    const show = changed && state.entries.length > 0 && (days === null || days >= 7);
    $('backupBanner').hidden = !show;
    if (show) $('backupMsg').textContent = days === null ? 'まだ一度も書き出していません。この端末が壊れると記録が消えます。' : '最後の書き出しから' + days + '日たちました。';
  }

  // ---------- 一覧 ----------
  let listYm = C.ymOf(C.todayStr());
  function entryLine(e) {
    const tags = (e.origin === 'me' ? '<span class="tag">ME から</span>' : (e.meDone ? '<span class="tag">ME 入力済み</span>' : '<span class="tag todo">ME 未入力</span>')) +
      (e.transfer ? '<span class="tag">振替</span>' : '') + (!e.calc ? '<span class="tag">計算対象外</span>' : '') + (e.receipt ? '<span class="tag">領収書あり</span>' : '');
    const title = [e.place, e.note].filter(Boolean).join('・') || e.middle;
    return '<button class="item" data-id="' + esc(e.id) + '"><span class="c">' + esc(e.large) + ' ＞ ' + esc(e.middle) + '　' + esc(e.account || 'なし') + tags + '</span>' +
      '<span class="p">' + esc(title) + '</span><span class="a ' + (e.kind === 'income' ? 'in">+' : 'out">-') + esc(e.amount.toLocaleString('ja-JP')) + '</span></button>';
  }
  function renderList() {
    $('listTitle').textContent = fmtYm(listYm);
    const scope = $('listScope').value, q = $('listSearch').value.trim();
    let list = state.entries.filter(e => C.ymOf(e.date) === listYm);
    if (scope === 'cash') list = list.filter(e => e.account === C.CASH);
    if (scope === 'memo') list = list.filter(e => e.origin === 'memo');
    if (scope === 'todo') list = list.filter(e => e.origin === 'memo' && !e.meDone);
    if (scope === 'receipt') list = list.filter(e => e.receipt);
    if (q) list = list.filter(e => (e.place + ' ' + e.note + ' ' + e.middle).indexOf(q) >= 0);
    list.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt);
    let inc = 0, out = 0;
    list.forEach(e => { if (e.calc && !e.transfer) { if (e.kind === 'income') inc += e.amount; else out += e.amount; } });
    $('listTotals').textContent = list.length + '件　収入 ' + C.yen(inc) + '　支出 ' + C.yen(out);
    if (!list.length) { $('listBody').innerHTML = '<div class="empty">この月の記録はありません</div>'; return; }
    const groups = new Map();
    list.forEach(e => { (groups.get(e.date) || groups.set(e.date, []).get(e.date)).push(e); });
    $('listBody').innerHTML = [...groups].map(([d, es]) => {
      const t = es.filter(e => e.kind === 'expense' && e.calc && !e.transfer).reduce((s, e) => s + e.amount, 0);
      return '<div class="daygrp"><div class="dayh"><span>' + esc(fmtDate(d)) + '</span><span>' + (t ? '支出 ' + esc(C.yen(t)) : '') + '</span></div>' + es.map(entryLine).join('') + '</div>';
    }).join('');
  }
  $('listBody').addEventListener('click', ev => { const b = ev.target.closest('.item'); if (b) startEdit(b.dataset.id); });
  $('listPrev').addEventListener('click', () => { listYm = C.addMonths(listYm, -1); renderList(); });
  $('listNext').addEventListener('click', () => { listYm = C.addMonths(listYm, 1); renderList(); });
  $('listScope').addEventListener('change', renderList);
  $('listSearch').addEventListener('input', renderList);

  // ---------- 集計 ----------
  let sumYm = C.ymOf(C.todayStr()), sumScope = 'all', openLarge = new Set();
  function bar(label, value, max, cls, attrs, valueText) {
    const w = max && value > 0 ? Math.max(2, Math.round(value / max * 100)) : 0;
    return '<button class="bar ' + (cls || '') + '" ' + (attrs || '') + '><span class="lab">' + esc(label) + '</span><span class="track"><span class="fill" style="width:' + w + '%;display:block"></span></span><span class="v">' + esc(valueText || C.yen(value)) + '</span></button>';
  }
  function renderSum() {
    $('sumTitle').textContent = fmtYm(sumYm);
    document.querySelectorAll('#sumScope button').forEach(b => b.classList.toggle('on', b.dataset.v === sumScope));
    const s = C.monthSummary(state.entries, sumYm, sumScope);
    $('sumCards').innerHTML =
      '<div class="card"><small>収入</small><b class="in">' + esc(C.yen(s.income)) + '</b></div>' +
      '<div class="card"><small>支出</small><b class="out">' + esc(C.yen(s.expense)) + '</b></div>' +
      '<div class="card"><small>収支</small><b class="' + (s.balance < 0 ? 'out' : 'in') + '">' + (s.balance > 0 ? '+' : '') + esc(C.yen(s.balance)) + '</b></div>';
    const maxL = s.byLarge.length ? s.byLarge[0].total : 0;
    $('sumLarge').innerHTML = s.byLarge.length ? s.byLarge.map(g => {
      const open = openLarge.has(g.large);
      const sub = open ? '<div class="subbars">' + g.middles.map(m => bar(m.middle, m.total, g.total, '', 'tabindex="-1"')).join('') + '</div>' : '';
      return bar((open ? '▾ ' : '▸ ') + g.large, g.total, maxL, '', 'data-l="' + esc(g.large) + '" aria-expanded="' + open + '"') + sub;
    }).join('') : '<div class="empty">支出の記録はありません</div>';
    const maxI = s.incomeBy.length ? s.incomeBy[0].total : 0;
    $('sumIncome').innerHTML = s.incomeBy.length ? s.incomeBy.map(m => bar(m.middle, m.total, maxI, 'inc', 'tabindex="-1"')).join('') : '<div class="empty">収入の記録はありません</div>';
    $('sumPlace').innerHTML = s.byPlace.length ? '<tr><th>支出先</th><th>回数</th><th>合計</th><th>平均</th></tr>' +
      s.byPlace.slice(0, 15).map(p => '<tr><td>' + esc(p.place) + '</td><td>' + p.count + '回</td><td>' + esc(C.yen(p.total)) + '</td><td>' + esc(C.yen(Math.round(p.total / p.count))) + '</td></tr>').join('') : '<tr><td class="empty">支出の記録はありません</td></tr>';
    // 支出先の推移
    const places = C.suggestions(state.entries.filter(e => e.kind === 'expense'), 'place', PLACE_SEEDS);
    const cur = $('seriesPlace').value || '自販機';
    $('seriesPlace').innerHTML = places.map(p => '<option>' + esc(p) + '</option>').join('');
    $('seriesPlace').value = places.indexOf(cur) >= 0 ? cur : places[0] || '';
    const ser = C.placeSeries(state.entries, $('seriesPlace').value, sumYm, 12, sumScope);
    const maxS = Math.max(0, ...ser.map(x => x.total));
    $('seriesBody').innerHTML = ser.map(x => bar(x.ym.slice(2, 4) + '年' + Number(x.ym.slice(5, 7)) + '月', x.total, maxS, '', 'tabindex="-1"', C.yen(x.total) + (x.count ? '・' + x.count + '回' : ''))).join('');
    // 年間
    const year = sumYm.slice(0, 4);
    $('yearTitle').textContent = year + '年の収支';
    const rows = C.yearTable(state.entries, year, sumScope);
    const tot = rows.reduce((a, r) => ({ income: a.income + r.income, expense: a.expense + r.expense }), { income: 0, expense: 0 });
    $('yearBody').innerHTML = '<tr><th>月</th><th>収入</th><th>支出</th><th>収支</th></tr>' +
      rows.map(r => '<tr><td>' + Number(r.ym.slice(5)) + '月</td><td class="in">' + esc(C.yen(r.income)) + '</td><td class="out">' + esc(C.yen(r.expense)) + '</td><td>' + esc(C.yen(r.balance)) + '</td></tr>').join('') +
      '<tr><td><b>合計</b></td><td class="in"><b>' + esc(C.yen(tot.income)) + '</b></td><td class="out"><b>' + esc(C.yen(tot.expense)) + '</b></td><td><b>' + esc(C.yen(tot.income - tot.expense)) + '</b></td></tr>';
  }
  $('sumLarge').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-l]');
    if (!b) return;
    const l = b.dataset.l;
    openLarge.has(l) ? openLarge.delete(l) : openLarge.add(l);
    renderSum();
  });
  $('sumScope').addEventListener('click', ev => { const b = ev.target.closest('button[data-v]'); if (b) { sumScope = b.dataset.v; renderSum(); } });
  $('sumPrev').addEventListener('click', () => { sumYm = C.addMonths(sumYm, -1); renderSum(); });
  $('sumNext').addEventListener('click', () => { sumYm = C.addMonths(sumYm, 1); renderSum(); });
  $('seriesPlace').addEventListener('change', renderSum);

  // ---------- ME → このメモ ----------
  let pendingPlan = null;
  $('csvFile').addEventListener('change', async () => {
    const files = [...$('csvFile').files];
    if (!files.length) return;
    const rows = [], problems = [], encs = new Set();
    for (const f of files) {
      const dec = C.decodeCsvBuffer(await f.arrayBuffer());
      encs.add(dec.encoding);
      const p = C.parseMeCsv(dec.text);
      if (!p.rows.length) problems.push(f.name + '：' + (p.errors[0] || '明細がありません'));
      else if (p.missing.length) problems.push(f.name + '：見つからない列 ' + p.missing.join('、'));
      p.errors.slice(0, 3).forEach(m => problems.push(f.name + '：' + m));
      rows.push(...p.rows);
    }
    pendingPlan = C.planImport(state, rows);
    const pl = pendingPlan;
    const sample = pl.add.slice(0, 8).map(r => '<tr><td>' + esc(r.date.slice(5).replace('-', '/')) + '</td><td>' + esc(r.content) + '</td><td>' + esc(r.middle) + '</td><td class="' + (r.amount < 0 ? 'out' : 'in') + '">' + esc(r.amount.toLocaleString('ja-JP')) + '</td></tr>').join('');
    $('importPreview').innerHTML =
      '<p><b>' + rows.length + '件</b>を読みました（' + esc([...encs].join('・')) + '）。</p>' +
      '<ul><li>新しく入る：<b>' + pl.add.length + '件</b></li>' +
      '<li>このメモで入力済みの記録と同じ明細（ME 入力済みにします）：<b>' + pl.link.length + '件</b>' + (pl.link.some(l => !l.exact) ? '（うち項目が違うもの ' + pl.link.filter(l => !l.exact).length + '件）' : '') + '</li>' +
      '<li>前に取り込み済み：<b>' + pl.already.length + '件</b></li></ul>' +
      (problems.length ? '<p class="msg">' + problems.map(esc).join('<br>') + '</p>' : '') +
      (sample ? '<div class="scroll preview"><table><tr><th>日付</th><th>内容</th><th>中項目</th><th>金額</th></tr>' + sample + '</table></div>' + (pl.add.length > 8 ? '<div class="note">ほか ' + (pl.add.length - 8) + '件</div>' : '') : '') +
      '<div class="btns"><button class="pri" id="importDo"' + (pl.add.length + pl.link.length ? '' : ' disabled') + '>取り込む</button><button id="importCancel">やめる</button></div>';
  });
  $('importPreview').addEventListener('click', ev => {
    if (ev.target.id === 'importCancel') { pendingPlan = null; $('importPreview').innerHTML = ''; $('csvFile').value = ''; }
    if (ev.target.id === 'importDo' && pendingPlan) {
      const r = C.applyImport(CATS, state, pendingPlan);
      save();
      pendingPlan = null; $('csvFile').value = '';
      $('importPreview').innerHTML = '<p>取り込みました：新しく ' + r.added + '件、ME 入力済みにした記録 ' + r.linked + '件。</p>';
      render();
    }
  });

  // ---------- このメモ → ME ----------
  function renderToMe() {
    const list = state.entries.filter(e => e.origin === 'memo' && !e.meDone).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt);
    $('toMeCount').textContent = list.length ? '（未入力 ' + list.length + '件）' : '';
    $('toMeList').innerHTML = list.length ? list.map(e =>
      '<div class="tome" data-id="' + esc(e.id) + '">' +
      '<div class="kind ' + (e.kind === 'income' ? 'in' : 'out') + '">' + (e.kind === 'income' ? '収入' : '支出') + '　' + esc(e.date.replace(/-/g, '/')) + (e.receipt ? '<span class="tag">領収書あり</span>' : '') + '</div>' +
      '<dl>' +
      '<dt>金額</dt><dd>' + esc(e.amount) + '円</dd><dd><button class="small" data-copy="' + esc(e.amount) + '">コピー</button></dd>' +
      '<dt>' + (e.kind === 'income' ? '入金先' : '支出元') + '</dt><dd>' + esc(e.account || 'なし') + '</dd><dd></dd>' +
      '<dt>項目</dt><dd>' + esc(e.large) + ' ＞ ' + esc(e.middle) + '</dd><dd></dd>' +
      '<dt>内容</dt><dd>' + esc(e.place || '（空）') + '</dd><dd>' + (e.place ? '<button class="small" data-copy="' + esc(e.place) + '">コピー</button>' : '') + '</dd>' +
      '<dt>メモ</dt><dd>' + esc(e.note || '（空）') + '</dd><dd>' + (e.note ? '<button class="small" data-copy="' + esc(e.note) + '">コピー</button>' : '') + '</dd>' +
      '</dl><div class="btns"><button class="pri small" data-done="' + esc(e.id) + '">ME 入力済みにする</button><button class="small" data-edit="' + esc(e.id) + '">直す</button></div></div>'
    ).join('') : '<div class="empty">ME に写していない記録はありません</div>';
  }
  $('toMeList').addEventListener('click', async ev => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.copy != null) { toast(await copyText(b.dataset.copy) ? '「' + b.dataset.copy + '」をコピーしました' : 'コピーできませんでした'); }
    if (b.dataset.edit) startEdit(b.dataset.edit);
    if (b.dataset.done) {
      const e = state.entries.find(x => x.id === b.dataset.done);
      if (!e) return;
      e.meDone = true; e.updatedAt = Date.now(); save(); renderToMe();
      toast('ME 入力済みにしました', '元に戻す', () => { e.meDone = false; e.updatedAt = Date.now(); save(); render(); });
    }
  });
  $('meCsvExport').addEventListener('click', () => {
    downloadBlob(new Blob([C.toMeCsv(state.entries)], { type: 'text/csv' }), '現金支出メモ_ME形式_' + stamp() + '.csv');
  });

  // ---------- 端末間・バックアップ ----------
  function exportJson() {
    return JSON.stringify(Object.assign({}, state, { exportedAt: Date.now(), appVersion: APP_VERSION }));
  }
  function markExported() { state.lastExportAt = Date.now(); save(); renderBackupBanner(); renderMe(); }
  const canShareFiles = (() => {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.json', { type: 'application/json' })] })); } catch (e) { return false; }
  })();
  $('exportShare').hidden = !canShareFiles;
  $('exportShare').addEventListener('click', async () => {
    const file = new File([exportJson()], '現金支出メモ_' + stamp() + '.json', { type: 'application/json' });
    try { await navigator.share({ files: [file], title: '現金支出メモ' }); markExported(); toast('送りました'); }
    catch (e) { if (e && e.name !== 'AbortError') toast('共有できませんでした。「ファイルに書き出す」を使ってください'); }
  });
  $('exportFile').addEventListener('click', () => {
    downloadBlob(new Blob([exportJson()], { type: 'application/json' }), '現金支出メモ_' + stamp() + '.json');
    markExported();
  });
  $('exportCopy').addEventListener('click', async () => {
    if (await copyText(exportJson())) { markExported(); toast('コピーしました。もう一方の端末で貼り付けてください'); }
    else toast('コピーできませんでした');
  });
  function importText(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { toast('読み込めませんでした（形式が違います）'); return; }
    if (!data || data.app !== 'cash-memo') { toast('現金支出メモの書き出しファイルではありません'); return; }
    const m = C.mergeStates(state, data);
    m.state.lastExportAt = state.lastExportAt;
    state = m.state; save(); render();
    toast('読み込みました：追加 ' + m.result.added + '件・更新 ' + m.result.updated + '件・削除 ' + m.result.removed + '件');
  }
  $('importFile').addEventListener('change', async () => {
    const f = $('importFile').files[0];
    if (!f) return;
    importText(await f.text());
    $('importFile').value = '';
  });
  $('pasteDo').addEventListener('click', () => {
    const t = $('pasteText').value.trim();
    if (!t) { toast('先に貼り付けてください'); return; }
    importText(t); $('pasteText').value = '';
  });

  // ---------- 中項目を足す ----------
  function fillCmLarge() {
    const k = $('cmKind').value;
    $('cmLarge').innerHTML = C.categoryTree(CATS, state, k).map(g => '<option>' + esc(g.L) + '</option>').join('');
  }
  function renderCm() {
    const items = [];
    ['expense', 'income'].forEach(k => Object.keys(state.customMiddles[k]).forEach(L => state.customMiddles[k][L].forEach(m => items.push((k === 'income' ? '収入' : '支出') + '：' + L + ' ＞ ' + m))));
    $('cmList').textContent = items.length ? '足した中項目：' + items.join('、') : '';
  }
  $('cmKind').addEventListener('change', fillCmLarge);
  $('cmAdd').addEventListener('click', () => {
    if (C.addCustomMiddle(CATS, state, $('cmKind').value, $('cmLarge').value, $('cmName').value)) {
      save(); toast('足しました'); $('cmName').value = ''; renderCm();
      if ($('cmKind').value === form.kind) fillMiddle($('middle').value);
    } else toast('名前が空か、もうある名前です');
  });

  // ---------- この端末のデータ ----------
  let wipeArmed = 0;
  $('wipe').addEventListener('click', () => {
    if (Date.now() - wipeArmed > 5000) { wipeArmed = Date.now(); $('wipe').textContent = 'もう一度押すとすべて消えます（元に戻せません）'; return; }
    state = C.emptyState(); save(); wipeArmed = 0;
    $('wipe').textContent = 'この端末のデータをすべて消す';
    toast('すべて消しました'); render();
  });
  function renderMe() {
    renderToMe(); renderCm();
    $('lastExport').textContent = state.lastExportAt ? '最後に書き出した日時：' + new Date(state.lastExportAt).toLocaleString('ja-JP') : 'まだ一度も書き出していません。';
    const memo = state.entries.filter(e => e.origin === 'memo').length;
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    $('appInfo').textContent = '記録 ' + state.entries.length + '件（このメモで入力 ' + memo + '件・ME から ' + (state.entries.length - memo) + '件）。' +
      (storageOk ? '' : '【この端末に保存できない状態です】') +
      (standalone ? 'ホーム画面のアプリとして動いています。' : 'ブラウザで開いています（iPhone はホーム画面のアイコンから開いた方が記録が消えにくくなります）。') +
      '　版 ' + APP_VERSION;
  }

  // ---------- 全体 ----------
  function render() {
    $('hdrInfo').textContent = fmtYm(C.ymOf(C.todayStr()));
    if (tab === 'input') { renderCal(); renderChips(); renderCombos(); renderBackupBanner(); fillAccounts($('account').value); }
    if (tab === 'list') renderList();
    if (tab === 'sum') renderSum();
    if (tab === 'me') { renderMe(); fillCmLarge(); }
  }
  // ほかのタブ（同じ端末で開いた別の画面）で保存されたら読み直す
  window.addEventListener('storage', ev => { if (ev.key === KEY) { load(); render(); } });

  load();
  setKind('expense');
  fillAccounts();
  const start = (location.hash || '').slice(1);
  go(['input', 'list', 'sum', 'me'].indexOf(start) >= 0 ? start : 'input');

  // オフラインでも開けるようにする
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    let reloading = false;
    const hadController = !!navigator.serviceWorker.controller;   // 初めて開いたときは読み直さない
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js').then(reg => {
      if (reg.waiting && navigator.serviceWorker.controller) toast('新しい版があります', '更新する', () => reg.waiting && reg.waiting.postMessage('skipWaiting'), true);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) toast('新しい版があります', '更新する', () => w.postMessage('skipWaiting'), true);
        });
      });
    }).catch(() => {});
  }
}
