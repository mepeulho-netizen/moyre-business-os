/* MOYRE OS · 주차별 매출 v5  (9월~현재 전체 · 1~7일 월 스타트 통일)
 * ------------------------------------------------------------------
 *  1) 경영 대시보드 「주차별 매출」
 *     - 기본 보기 「전체(9월~현재)」: 2026-09 ~ 현재의 모든 월을 표·막대그래프에 한 번에 올리고,
 *       표 영역에 세로/가로 스크롤바를 둔다.
 *     - 일별 daily 가 있는 구간(11/30~)은 1-7 / 8-14 / 15-21 / 22-말일 4구간으로 합산.
 *     - 일별이 없는 과거 구간은 직접 입력(state.records)의 주차 합계를 「직접 입력」 배지로 올린다.
 *       (주차 합계를 날짜별로 쪼개거나 추정치를 만들지 않는다. 기준일이 속한 구간에 그대로 배치)
 *     - 「월별」 보기, 「날짜 직접 지정」 보기도 유지.
 *  2) 「매출·광고 실적」 탭
 *     - 기존 월~일 주차 표를 숨기고, 같은 1~7일 기준 표로 통일한다(광고비는 직접 입력 행에서 바로 수정).
 *  3) 표기·중복 합산 보정
 *     - 일별 카드 제목을 실제 합산 범위(전체 일별 자료)와 맞춘다.
 *     - 같은 주차 버킷에 일별 자료와 직접 입력 주차가 함께 있으면(예: 11월 4주차 · 11/30),
 *       표에는 둘 다 그대로 두되 합산 카드(광고비율·추정 공헌이익·공헌이익률)에서는
 *       직접 입력 주차 값을 쓰고 겹친 날의 일별 값을 뺀다(중복 합산 방지).
 *  Apps Script 수정 없이 GitHub Pages(index.html)가 대시보드 HTML 에 주입한다.
 */
(function () {
  'use strict';
  if (window.__MOYRE_W5__) return;
  window.__MOYRE_W5__ = 1;

  var START = '2026-09';                       // 표에 올리는 첫 달
  var CH = [
    { key: '자사몰 일반', label: '자사몰', short: '자사몰', color: '#425be8' },
    { key: '태원빠 공구', label: '태원빠 공구', short: '공구', color: '#c58327' },
    { key: '쿠팡', label: '쿠팡', short: '쿠팡', color: '#e5542b' },
    { key: '스마트스토어', label: '스마트스토어', short: '스마트', color: '#0b986c' },
    { key: '기타', label: '기타', short: '기타', color: '#9aa7bb' }
  ];
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];

  /* 주차별 광고비 직접 입력(네이버 · 쿠팡 · 카페24) — state.settings.adWeeks에 저장된다 */
  var ADCAT = [
    { key: 'naver', label: '네이버', ch: '스마트스토어' },
    { key: 'coupang', label: '쿠팡', ch: '쿠팡' },
    { key: 'cafe24', label: '카페24', ch: '자사몰 일반' }
  ];
  function catByCh(ch) { for (var i = 0; i < ADCAT.length; i++) if (ADCAT[i].ch === ch) return ADCAT[i]; return null; }
  function adStore() {
    var st = null; try { st = (typeof state !== 'undefined') ? state : null; } catch (e) { st = null; }
    if (!st) return {};
    if (!st.settings || typeof st.settings !== 'object') st.settings = {};
    if (!st.settings.adWeeks || typeof st.settings.adWeeks !== 'object') return {};
    return st.settings.adWeeks;
  }
  function adKey(mk, b) { return mk + '|' + b; }
  function adGet(mk, b, cat) {
    var o = adStore()[adKey(mk, b)];
    if (!o) return null;
    var v = o[cat];
    if (v === undefined || v === null || v === '') return null;
    var n = num(v);
    return isFinite(n) ? n : null;
  }

  /* ── 도우미 ─────────────────────────────────────────── */
  function pad2(n) { return (Number(n) < 10 ? '0' : '') + Number(n); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function ymd(d) { return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }
  function parseYmd(s) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(s || ''));
    if (!m) return null;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  }
  function addDays(s, n) { var d = parseYmd(s); if (!d) return ''; return ymd(new Date(d.getTime() + n * 86400000)); }
  function lastDayOf(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function dowOf(s) { var d = parseYmd(s); return d ? DOW[d.getUTCDay()] : ''; }
  function comma(n) { var s = String(Math.round(Number(n) || 0)); return s.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function won(n) {
    if (n === null || n === undefined || n === '' || isNaN(Number(n))) return '—';
    return comma(n) + '원';
  }
  function won0(n) { return comma(n) + '원'; }
  function manwon(n) {
    var v = num(n);
    if (!v) return '0';
    if (Math.abs(v) >= 100000000) return (v / 100000000).toFixed(2) + '억';
    if (Math.abs(v) >= 10000) return comma(v / 10000) + '만';
    return comma(v);
  }
  function esc2(x) { return String(x == null ? '' : x).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function $(id) { return document.getElementById(id); }
  function chanKeyOf(c) {
    var s = String(c == null ? '' : c).trim();
    try { if (typeof chanKey === 'function') return chanKey(s); } catch (e) { }
    var map = { '자사몰': '자사몰 일반', '자사몰 일반': '자사몰 일반', '자사몰(일반)': '자사몰 일반', '태원빠 공구': '태원빠 공구', '공구': '태원빠 공구', '네이버': '스마트스토어', '스마트스토어': '스마트스토어', '네이버(스마트스토어)': '스마트스토어', '쿠팡': '쿠팡', '기타': '기타', '기타채널': '기타' };
    return map[s] || s || '기타';
  }
  function chMeta(key) {
    for (var i = 0; i < CH.length; i++) if (CH[i].key === key) return CH[i];
    return { key: key || '기타', label: key || '기타', short: key || '기타', color: '#9aa7bb' };
  }
  function monthKeyOf(y, m) { return y + '-' + pad2(m); }
  function monthLabel(mk) { var p = String(mk).split('-'); return (+p[0]) + '년 ' + (+p[1]) + '월'; }
  function monthShort(mk) { return (+String(mk).split('-')[1]) + '월'; }

  /* ── 1~7일 구간 ─────────────────────────────────────── */
  function bucketSpans(mk) {
    var p = String(mk).split('-'), y = +p[0], m = +p[1], last = lastDayOf(y, m);
    var spans = [[1, 7], [8, 14], [15, 21], [22, last]];   // 4주차 = 22일~말일 (29~31일 포함)
    var out = [];
    spans.forEach(function (s, i) {
      if (s[0] > last) return;
      var to = Math.min(s[1], last);
      out.push({
        idx: i,
        from: mk + '-' + pad2(s[0]),
        to: mk + '-' + pad2(to),
        days: to - s[0] + 1,
        short: s[0] + '-' + to,
        label: m + '월 ' + s[0] + '일-' + to + '일',
        full: monthLabel(mk) + ' ' + s[0] + '일-' + to + '일'
      });
    });
    return out;
  }
  function bucketIdxOfDay(day) { var d = Number(day); return d <= 7 ? 0 : (d <= 14 ? 1 : (d <= 21 ? 2 : 3)); }

  /* ── 자료 모으기 ────────────────────────────────────── */
  function collect() {
    var out = { byDay: {}, min: '', max: '', today: '', rate: {}, autoRows: [], ledger: [] };
    var st = null;
    try { st = (typeof state !== 'undefined') ? state : null; } catch (e) { st = null; }
    if (!st || !Array.isArray(st.records)) return out;

    var fees = (st.settings && st.settings.channelFees) || {};
    Object.keys(fees).forEach(function (k) { var v = Number(fees[k]); if (isFinite(v) && v >= 0) out.rate[chanKeyOf(k)] = v; });

    st.records.forEach(function (r) {
      if (!r) return;
      if (r.autoSync && r.daily) {                                   // 자동연동 일별 행
        var k = chanKeyOf(r.channel);
        var rt = Number(r.feeRate);
        if (isFinite(rt) && rt >= 0) out.rate[k] = rt;
        var rowRev = 0, keys = Object.keys(r.daily || {});
        keys.forEach(function (d) { rowRev += num((r.daily[d] || {}).revenue); });
        out.autoRows.push({ id: r.id, ch: k, ads: num(r.adSpend), rev: rowRev, daily: r.daily, weekStart: r.weekStart || '', weekEnd: r.weekEnd || '' });
        keys.forEach(function (d) {
          var v = r.daily[d] || {};
          var day = out.byDay[d] || (out.byDay[d] = {});
          var e = day[k] || (day[k] = { revenue: 0, orders: 0, qty: 0 });
          e.revenue += num(v.revenue); e.orders += num(v.orders); e.qty += num(v.qty);
          if (!out.min || d < out.min) out.min = d;
          if (!out.max || d > out.max) out.max = d;
        });
        return;
      }
      if (r.autoSync) return;
      // revenue 가 null·빈값·숫자 아님 = 매출이 저장되지 않은 행(예전 addRecord 콤마 버그).
      // 0원으로 합산하지 않도록 따로 표시하고, 일별 자료와 겹침 판정에서도 뺀다.
      var revRaw = r.revenue;
      var revMissing = revRaw === null || revRaw === undefined || String(revRaw).trim() === '' || !isFinite(Number(revRaw));
      var rev = revMissing ? 0 : num(revRaw), ads = num(r.adSpend);
      if (!rev && !ads && !num(r.orders)) return;                     // 사람이 넣은 주차/월 합계
      var ck = chanKeyOf(r.channel);
      var fee = (r.feeCost !== undefined && r.feeCost !== null) ? num(r.feeCost) : Math.round(rev * rateOf(out, ck) / 100);
      var goods, ship, co;
      if (r.detailCost) { goods = num(r.goodsCost); ship = num(r.shippingCost); }
      else { var est = estimate(rev, ads); goods = est.goods; ship = est.ship; }
      co = rev - goods - ship - fee - ads;
      out.ledger.push({
        id: r.id, period: String(r.period || ''), date: r.date ? String(r.date) : '',
        ch: ck, rev: rev, ads: ads, orders: num(r.orders), ord: num(r.orders), units: num(r.units),
        fee: fee, goods: goods, ship: ship, co: co, detailCost: !!r.detailCost,
        source: String(r.source || ''), revMissing: revMissing
      });
    });
    out.today = out.max;
    return out;
  }

  function rateOf(src, ch) { var v = Number(src.rate[ch]); return isFinite(v) && v >= 0 ? v : 0; }

  function estimate(rev, ads) {
    var goods = 0, ship = 0;
    try {
      if (typeof calculate === 'function') {
        var c = calculate(rev, ads);
        goods = num(c.goods); ship = num(c.ship);
      }
    } catch (e) { }
    return { goods: goods, ship: ship };
  }

  function monthKeys(src) {
    var set = {};
    if (START) set[START] = 1;
    var end = src.max || '';
    if (end) set[end.slice(0, 7)] = 1;
    (src.ledger || []).forEach(function (w) { var mk = ledgerMonth(w); if (mk) set[mk] = 1; });
    var today = new Date();
    var tm = monthKeyOf(today.getFullYear(), today.getMonth() + 1);
    if (!end || tm > end.slice(0, 7)) set[tm] = 1;
    var list = [];
    // START 부터 (END 또는 이번 달) 까지 빈 달 없이
    var first = START, lastKey = end ? end.slice(0, 7) : tm;
    Object.keys(set).forEach(function (k) { if (k > lastKey) lastKey = k; });
    var y = +first.slice(0, 4), m = +first.slice(5, 7);
    var guard = 0;
    while (guard < 60) {
      var mk = monthKeyOf(y, m);
      list.push(mk);
      if (mk >= lastKey) break;
      m++; if (m > 12) { m = 1; y++; }
      guard++;
    }
    return list;
  }

  function ledgerMonth(w) {
    if (w.date && /^\d{4}-\d{2}/.test(w.date)) return w.date.slice(0, 7);
    var m = /(\d{4})?\s*(\d{1,2})\s*월/.exec(w.period || '');
    if (m) return (m[1] ? +m[1] : 2026) + '-' + pad2(+m[2]);
    return '';
  }
  function ledgerBucketIdx(w) {
    var day = null;
    if (w.date && /^\d{4}-\d{2}-\d{2}/.test(w.date)) day = +w.date.slice(8, 10);
    if (!day) {
      var m = /(\d{1,2})\s*월\s*(\d{1,2})\s*주차/.exec(w.period || '');
      if (m) return Math.max(0, Math.min(3, (+m[2]) - 1));   // 5주차로 적힌 과거 값도 4주차로 모은다
      return 0;
    }
    return bucketIdxOfDay(day);
  }

  /* ── 달 단위 집계 ───────────────────────────────────── */
  function emptyAgg() { return { rev: 0, ord: 0, qty: 0, fee: 0, ads: 0, goods: 0, ship: 0, co: 0 }; }
  function newBucket(sp) {
    var b = {
      idx: sp.idx, from: sp.from, to: sp.to, days: sp.days, short: sp.short, label: sp.label, full: sp.full,
      coveredDays: 0, ch: {}, tot: emptyAgg()
    };
    CH.forEach(function (c) { b.ch[c.key] = { rev: 0, ord: 0, qty: 0, fee: 0, ads: 0, goods: 0, ship: 0, co: 0, rate: 0 }; });
    return b;
  }

  function monthModel(mk, src) {
    src = src || collect();
    var p = String(mk).split('-'), y = +p[0], m = +p[1];
    var spans = bucketSpans(mk);
    var buckets = spans.map(newBucket);
    var ls = src.min, le = src.max;

    // 0) 주차별 광고비 직접 입력값과, 같은 구간·카테고리에 남아 있는 주차 기록 수
    var store = adStore(), adsTyped = {}, ledN = {};
    buckets.forEach(function (b) {
      var o = store[adKey(mk, b.idx)];
      if (!o) return;
      var t = {};
      ADCAT.forEach(function (a) {
        var v = o[a.key];
        if (v === undefined || v === null || v === '') return;
        var n = num(v);
        if (isFinite(n) && n >= 0) t[a.key] = n;
      });
      if (Object.keys(t).length) adsTyped[b.idx] = t;
    });
    (src.ledger || []).forEach(function (w) {
      if (ledgerMonth(w) !== mk) return;
      var cat = catByCh(w.ch); if (!cat) return;
      var k = ledgerBucketIdx(w) + '|' + cat.key;
      ledN[k] = (ledN[k] || 0) + 1;
    });

    // 1) 일별 합산
    var last = lastDayOf(y, m);
    for (var d = 1; d <= last; d++) {
      var day = mk + '-' + pad2(d);
      if (!(ls && le && day >= ls && day <= le)) continue;
      var b = buckets[bucketIdxOfDay(d)];
      if (!b) continue;
      b.coveredDays++;
      var row = src.byDay[day] || {};
      CH.forEach(function (c) {
        var v = row[c.key];
        if (!v) return;
        var e = b.ch[c.key];
        e.rev += num(v.revenue); e.ord += num(v.orders); e.qty += num(v.qty);
      });
    }

    // 2) 광고비: 자동연동 행의 주 단위 입력값을 구간 매출 비중으로 안분
    (src.autoRows || []).forEach(function (r) {
      if (!r.ads || !r.rev) return;
      buckets.forEach(function (b) {
        var inRange = 0;
        Object.keys(r.daily).forEach(function (d) { if (d >= b.from && d <= b.to) inRange += num((r.daily[d] || {}).revenue); });
        if (!inRange) return;
        var share = Math.min(1, inRange / r.rev);
        var e = b.ch[r.ch] || (b.ch[r.ch] = { rev: 0, ord: 0, qty: 0, fee: 0, ads: 0, goods: 0, ship: 0, co: 0, rate: 0 });
        e.ads += r.ads * share;
      });
    });

    // 2-b) 주차별 광고비 직접 입력값(네이버·쿠팡·카페24)이 있으면 그 구간 광고비를 덮어쓴다
    buckets.forEach(function (b) {
      var t = adsTyped[b.idx]; if (!t) return;
      ADCAT.forEach(function (a) {
        if (t[a.key] === undefined) return;
        var e = b.ch[a.ch]; if (!e) return;
        if (ledN[b.idx + '|' + a.key]) { e.ads = 0; return; }   // 그 구간에 주차 기록이 있으면 그 행에 담는다
        e.ads = t[a.key];
      });
    });

    // 3) 수수료·공헌이익 확정
    buckets.forEach(function (b) {
      var bt = emptyAgg();
      CH.forEach(function (c) {
        var e = b.ch[c.key];
        e.rate = rateOf(src, c.key);
        e.fee = Math.round(e.rev * e.rate / 100);
        e.ads = Math.round(e.ads);
        var est = estimate(e.rev, e.ads);
        e.goods = Math.round(est.goods); e.ship = Math.round(est.ship);
        e.co = e.rev - e.goods - e.ship - e.fee - e.ads;
        bt.rev += e.rev; bt.ord += e.ord; bt.qty += e.qty; bt.fee += e.fee; bt.ads += e.ads;
        bt.goods += e.goods; bt.ship += e.ship; bt.co += e.co;
      });
      b.tot = bt;
      b.hasDaily = b.coveredDays > 0;
    });

    // 4) 직접 입력 주차 기록 (날짜를 쪼개지 않고 기준일이 속한 구간에 배치)
    var ledgers = (src.ledger || []).filter(function (w) { return ledgerMonth(w) === mk; }).map(function (w) {
      var w2 = {}; for (var k in w) w2[k] = w[k];
      w2.bidx = ledgerBucketIdx(w2);
      return w2;
    }).sort(function (a, b) { return (a.date || '') < (b.date || '') ? -1 : 1; });

    // 4-b) 주차별 광고비 직접 입력값을 주차 기록 행에 나누어 넣는다(합계 = 입력값, 공헌이익도 다시 계산)
    var usedAd = {};
    ledgers.forEach(function (w) {
      var cat = catByCh(w.ch); if (!cat) return;
      var t = adsTyped[w.bidx]; if (!t || t[cat.key] === undefined) return;
      var k = w.bidx + '|' + cat.key;
      var n = Math.max(1, ledN[k] || 1);
      var cnt = usedAd[k] || 0;
      var share = Math.round(t[cat.key] / n);
      var val = (cnt === n - 1) ? Math.max(0, t[cat.key] - share * (n - 1)) : share;
      usedAd[k] = cnt + 1;
      w.ads = val;
      w.fee = Math.round(num(w.fee)); w.goods = Math.round(num(w.goods)); w.ship = Math.round(num(w.ship));
      w.co = num(w.rev) - w.goods - w.ship - w.fee - w.ads;
    });

    // 4-c) 같은 구간에 일별 자료와 직접 입력 주차가 함께 있으면(예: 11월 4주차 · 11/30)
    //      표에는 각각 그대로 두되, 합산 카드의 매출·광고비율·공헌이익률에서는 한 번만 반영한다.
    //      기준은 직접 입력 주차(그 구간 전체의 주 단위 합계)이고, 그 구간의 일별 값을 뺀다.
    //      (직접 입력이 기타 채널로 합쳐 들어온 경우도 있어 채널 대신 구간(주차) 단위로 판단한다)
    var overlap = emptyAgg(); overlap.days = [];
    buckets.forEach(function (b) {
      if (!b.hasDaily) return;
      var hasWeek = ledgers.some(function (w) { return w.bidx === b.idx && !w.revMissing && (num(w.rev) > 0 || num(w.orders) > 0); });
      if (!hasWeek) return;
      ['rev', 'ord', 'qty', 'fee', 'ads', 'goods', 'ship', 'co'].forEach(function (k) { overlap[k] += b.tot[k]; });
      b.overlap = true;
      Object.keys(src.byDay).forEach(function (day) {
        if (day >= b.from && day <= b.to && overlap.days.indexOf(day) < 0) overlap.days.push(day);
      });
    });
    overlap.days.sort();

    var dailyTot = emptyAgg(), ledTot = emptyAgg();
    buckets.forEach(function (b) { ['rev', 'ord', 'qty', 'fee', 'ads', 'goods', 'ship', 'co'].forEach(function (k) { dailyTot[k] += b.tot[k]; }); });
    ledgers.forEach(function (w) { ['rev', 'ord', 'qty', 'fee', 'ads', 'goods', 'ship', 'co'].forEach(function (k) { ledTot[k] += num(w[k]); }); });

    return {
      mk: mk, y: y, m: m, label: monthLabel(mk), short: monthShort(mk),
      buckets: buckets, ledgers: ledgers, dailyTot: dailyTot, ledTot: ledTot, overlap: overlap,
      hasAny: (dailyTot.rev > 0 || ledgers.length > 0), hasDaily: dailyTot.rev > 0 || buckets.some(function (b) { return b.coveredDays > 0; })
    };
  }

  /* ── 날짜 직접 지정 집계 ────────────────────────────── */
  function dayList(from, to) {
    var out = [], d = from, guard = 0;
    while (d && d <= to && guard < 4000) { out.push(d); d = addDays(d, 1); guard++; }
    return out;
  }
  function aggRange(from, to, src) {
    src = src || collect();
    var res = { from: from, to: to, days: 0, coveredDays: 0, ch: {}, dayRows: [], tot: emptyAgg() };
    CH.forEach(function (c) { res.ch[c.key] = { rev: 0, ord: 0, qty: 0, fee: 0, ads: 0, goods: 0, ship: 0, co: 0, rate: rateOf(src, c.key) }; });
    var days = dayList(from, to);
    res.days = days.length;
    days.forEach(function (d) {
      var day = src.byDay[d];
      var inScope = !!(src.min && d >= src.min && d <= src.max);
      if (inScope) res.coveredDays++;
      var row = { d: d, ch: {}, rev: 0, ord: 0, qty: 0, covered: inScope };
      CH.forEach(function (c) {
        var v = day && day[c.key];
        if (v) { res.ch[c.key].rev += v.revenue; res.ch[c.key].ord += v.orders; res.ch[c.key].qty += v.qty; row.ch[c.key] = v.revenue; row.rev += v.revenue; row.ord += v.orders; row.qty += v.qty; }
      });
      res.dayRows.push(row);
    });
    (src.autoRows || []).forEach(function (r) {
      var inRange = 0;
      Object.keys(r.daily || {}).forEach(function (d) { if (d >= from && d <= to) inRange += num((r.daily[d] || {}).revenue); });
      if (!inRange || !r.ads) return;
      var share = r.rev > 0 ? Math.min(1, inRange / r.rev) : 1;
      var t = res.ch[r.ch]; if (t) t.ads += r.ads * share;
    });
    CH.forEach(function (c) {
      var e = res.ch[c.key];
      e.fee = Math.round(e.rev * e.rate / 100); e.ads = Math.round(e.ads);
      var est = estimate(e.rev, e.ads);
      e.goods = Math.round(est.goods); e.ship = Math.round(est.ship);
      e.co = e.rev - e.goods - e.ship - e.fee - e.ads;
      ['rev', 'ord', 'qty', 'fee', 'ads', 'goods', 'ship', 'co'].forEach(function (k) { res.tot[k] += e[k]; });
    });
    return res;
  }

  /* ── 스타일 ─────────────────────────────────────────── */
  function css() {
    if ($('w5css')) return;
    var st = document.createElement('style');
    st.id = 'w5css';
    st.textContent = [
      '#weekly5Wrap .w5bar{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end;justify-content:space-between;margin-bottom:14px}',
      '#weekly5Wrap .w5side{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}',
      '#weekly5Wrap .w5kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin:0 0 14px}',
      '#weekly5Wrap .w5kpi{background:#f7f9fc;border:1px solid #e8edf5;border-radius:13px;padding:13px 15px;min-width:0}',
      '#weekly5Wrap .w5kpi .l{font-size:12.5px;color:#5d6d86;font-weight:800;line-height:1.35}',
      '#weekly5Wrap .w5kpi .v{font-size:25px;font-weight:900;margin-top:6px;letter-spacing:-.02em;line-height:1.15}',
      '#weekly5Wrap .w5kpi .v small{font-size:13px;font-weight:800;margin-left:2px}',
      '#weekly5Wrap .w5kpi .s{font-size:11.5px;color:#7b8aa3;margin-top:5px;line-height:1.5}',
      '#weekly5Wrap .w5kpi.hl{background:#12203a;border-color:#12203a}',
      '#weekly5Wrap .w5kpi.hl .l{color:#9fb4d6}#weekly5Wrap .w5kpi.hl .v,#weekly5Wrap .w5kpi.hl .s{color:#fff}',
      '#weekly5Wrap .w5chart{display:flex;gap:5px;align-items:flex-end;height:196px;padding:8px 2px 2px;border-bottom:1px solid #e9edf2;margin-bottom:8px;overflow-x:auto;overflow-y:hidden}',
      '#weekly5Wrap .w5grp{display:flex;gap:4px;align-items:flex-end;height:100%;flex:0 0 auto;padding:0 6px 0 8px;border-left:1px solid #eef1f6}',
      '#weekly5Wrap .w5grp:first-child{border-left:0}',
      '#weekly5Wrap .w5glab{display:none}',
      '#weekly5Wrap .w5col{flex:0 0 46px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:4px;min-width:0}',
      '#weekly5Wrap .w5box{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;width:100%}',
      '#weekly5Wrap .w5top{font-size:10px;font-weight:800;color:#33466a;white-space:nowrap;margin-bottom:2px}',
      '#weekly5Wrap .w5cb{width:66%;max-width:26px;min-height:2px;border-radius:5px 5px 0 0;background:#425be8}',
      '#weekly5Wrap .w5cb.led{background:#e0a13a}',
      '#weekly5Wrap .w5cap{font-size:10px;color:#6d7c93;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}',
      '#weekly5Wrap .w5none{flex:0 0 46px;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;font-size:10.5px;color:#a5b1c4;text-align:center;line-height:1.4}',
      '#weekly5Wrap .w5scroll{max-height:440px;overflow:auto;border:1px solid #e1e7f1;border-radius:12px;background:#fff;scrollbar-width:auto;scrollbar-color:#93a6c2 #f1f4f9}',
      '#weekly5Wrap .w5scroll::-webkit-scrollbar{width:13px;height:13px}',
      '#weekly5Wrap .w5scroll::-webkit-scrollbar-track{background:#f1f4f9;border-radius:8px}',
      '#weekly5Wrap .w5scroll::-webkit-scrollbar-thumb{background:#93a6c2;border-radius:8px;border:3px solid #f1f4f9}',
      '#weekly5Wrap .w5scroll::-webkit-scrollbar-thumb:hover{background:#7b90af}',
      '#weekly5Wrap .w5tb{width:100%;border-collapse:separate;border-spacing:0;font-size:13px}',
      '#weekly5Wrap .w5tb th{position:sticky;top:0;z-index:3;background:#eef2f9;color:#3f4d63;font-size:12px;font-weight:800;padding:10px 9px;text-align:right;white-space:nowrap;border-bottom:1px solid #dfe6f1}',
      '#weekly5Wrap .w5tb th:first-child,#weekly5Wrap .w5tb td:first-child{text-align:left}',
      '#weekly5Wrap .w5tb td{padding:9px;border-bottom:1px solid #eef1f6;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '#weekly5Wrap .w5tb tr.w5mh td{background:#e7edf8;font-size:13px;font-weight:900;color:#1d2c47;padding:9px 10px;border-top:2px solid #cdd8ea}',
      '#weekly5Wrap .w5tb tr.w5mh td span{font-weight:700;font-size:12px;color:#4f6079;margin-left:8px}',
      '#weekly5Wrap .w5tb tr.w5b td{background:#fff}',
      '#weekly5Wrap .w5tb tr.w5b:hover td{background:#f7faff}',
      '#weekly5Wrap .w5tb tr.w5led td{background:#fffaf0}',
      '#weekly5Wrap .w5tb tr.w5tot td{background:#f2f5fb;font-weight:900;border-top:2px solid #d5deee}',
      '#weekly5Wrap .w5tb tr.w5empty td{color:#a3aebf}',
      '#weekly5Wrap .w5lb{font-weight:800;color:#1b2637}',
      '#weekly5Wrap .w5sub{display:block;font-weight:600;font-size:11px;color:#7b8aa3;margin-top:2px}',
      '#weekly5Wrap .w5pill{display:inline-block;border-radius:999px;padding:3px 8px;font-size:11px;font-weight:800;white-space:nowrap}',
      '#weekly5Wrap .w5pill.d{background:#e6f0ff;color:#1c4f9c}',
      '#weekly5Wrap .w5pill.l{background:#fff1d9;color:#9a5b00}',
      '#weekly5Wrap .w5pill.n{background:#eef0f4;color:#7a8698}',
      '#weekly5Wrap .w5pill.on{background:#fff3e0;color:#a5670f}',
      '#weekly5Wrap .w5cap2{font-size:11.5px;color:#6d7c93;line-height:1.75;margin:10px 0 0}',
      '#weekly5Wrap .w5hintbox{font-size:12px;color:#5c6a80;background:#f7f9fc;border:1px dashed #dbe3ef;border-radius:10px;padding:10px 12px;margin-top:10px;line-height:1.7}',
      '@media(max-width:1250px){#weekly5Wrap .w5kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}',
      /* 매출·광고 실적 탭 */
      '#w5Sales .w5bar{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end;justify-content:space-between;margin-bottom:14px}',
      '#w5Sales .w5side{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}',
      '#w5Sales .w5cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:0 0 14px}',
      '#w5Sales .w5kpi{background:#f7f9fc;border:1px solid #e8edf5;border-radius:13px;padding:13px 15px;min-width:0}',
      '#w5Sales .w5kpi .l{font-size:12.5px;color:#5d6d86;font-weight:800}',
      '#w5Sales .w5kpi .v{font-size:24px;font-weight:900;margin-top:6px;letter-spacing:-.02em}',
      '#w5Sales .w5kpi .s{font-size:11.5px;color:#7b8aa3;margin-top:5px;line-height:1.5}',
      '#w5Sales .w5kpi.hl{background:#12203a;border-color:#12203a}',
      '#w5Sales .w5kpi.hl .l{color:#9fb4d6}#w5Sales .w5kpi.hl .v,#w5Sales .w5kpi.hl .s{color:#fff}',
      '#w5Sales .w5scroll{max-height:520px;overflow:auto;border:1px solid #e1e7f1;border-radius:12px;background:#fff;scrollbar-width:auto;scrollbar-color:#93a6c2 #f1f4f9}',
      '#w5Sales .w5scroll::-webkit-scrollbar{width:13px;height:13px}',
      '#w5Sales .w5scroll::-webkit-scrollbar-track{background:#f1f4f9;border-radius:8px}',
      '#w5Sales .w5scroll::-webkit-scrollbar-thumb{background:#93a6c2;border-radius:8px;border:3px solid #f1f4f9}',
      '#w5Sales .w5tb{width:100%;border-collapse:separate;border-spacing:0;font-size:13px}',
      '#w5Sales .w5tb th{position:sticky;top:0;z-index:3;background:#eef2f9;color:#3f4d63;font-size:12px;font-weight:800;padding:10px 9px;text-align:right;white-space:nowrap;border-bottom:1px solid #dfe6f1}',
      '#w5Sales .w5tb th:first-child,#w5Sales .w5tb td:first-child{text-align:left}',
      '#w5Sales .w5tb td{padding:9px;border-bottom:1px solid #eef1f6;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '#w5Sales .w5tb tr.w5mh td{background:#e7edf8;font-size:13px;font-weight:900;color:#1d2c47;padding:9px 10px;border-top:2px solid #cdd8ea}',
      '#w5Sales .w5tb tr.w5mh td span{font-weight:700;font-size:12px;color:#4f6079;margin-left:8px}',
      '#w5Sales .w5tb tr.w5led td{background:#fffaf0}',
      '#w5Sales .w5tb tr.w5b:hover td{background:#f7faff}',
      '#w5Sales .w5tb tr.w5tot td{background:#f2f5fb;font-weight:900;border-top:2px solid #d5deee}',
      '#w5Sales .w5lb{font-weight:800;color:#1b2637}',
      '#w5Sales .w5sub{display:block;font-weight:600;font-size:11px;color:#7b8aa3;margin-top:2px}',
      '#w5Sales .w5pill{display:inline-block;border-radius:999px;padding:3px 8px;font-size:11px;font-weight:800;white-space:nowrap}',
      '#w5Sales .w5pill.d{background:#e6f0ff;color:#1c4f9c}',
      '#w5Sales .w5pill.l{background:#fff1d9;color:#9a5b00}',
      '#w5Sales .w5pill.n{background:#eef0f4;color:#7a8698}',
      '#w5Sales .w5pill.on{background:#fff3e0;color:#a5670f}',
      '#w5Sales .w5cap2{font-size:11.5px;color:#6d7c93;line-height:1.75;margin:10px 0 0}',
      /* 주차별 광고비 입력 표 */
      '#w5Sales .w5adspanel{margin:0 0 16px;padding:14px 16px;background:#fbfcfe;border:1px solid #e3eaf5;border-radius:14px}',
      '#w5Sales .w5adsHead{display:flex;gap:8px 12px;flex-wrap:wrap;align-items:baseline;margin-bottom:10px}',
      '#w5Sales .w5adsHead b{font-size:14.5px;color:#12203a;font-weight:900}',
      '#w5Sales .w5adsHead span{font-size:11.5px;color:#6d7c93;font-weight:700;line-height:1.6}',
      '#w5Sales .w5adswrap{max-height:280px;overflow:auto;border:1px solid #e6ecf6;border-radius:11px;background:#fff}',
      '#w5Sales .w5adstb{width:100%;border-collapse:separate;border-spacing:0;font-size:13px}',
      '#w5Sales .w5adstb th{position:sticky;top:0;z-index:2;background:#eef2f9;color:#3f4d63;font-size:11.5px;font-weight:800;text-align:right;padding:8px 10px;border-bottom:1px solid #dfe6f1;white-space:nowrap}',
      '#w5Sales .w5adstb td{padding:7px 10px;text-align:right;border-bottom:1px solid #eef1f6;white-space:nowrap}',
      '#w5Sales .w5adstb th:first-child,#w5Sales .w5adstb td:first-child{text-align:left}',
      '#w5Sales .w5adIn{width:118px;border:1px solid #d8e0ec;border-radius:8px;padding:8px 10px;font-size:13.5px;font-weight:800;text-align:right;color:#12203a;background:#fff;font-variant-numeric:tabular-nums}',
      '#w5Sales .w5adIn:focus{outline:2px solid #9fb4d6;outline-offset:1px;border-color:#425be8}',
      '#w5Sales input.w5ad{width:112px;text-align:right;font-size:12.5px;padding:5px 7px;border:1px solid #d7deeb;border-radius:7px;font-variant-numeric:tabular-nums}'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* ── 공통 표 ────────────────────────────────────────── */
  function statusPill(b, today) {
    if (today && b.from > today) return '<span class="w5pill n">예정</span>';
    if (!b.coveredDays) return '<span class="w5pill n">자료 없음</span>';
    if (today && b.from <= today && b.to >= today) return '<span class="w5pill on">진행 ' + b.coveredDays + '/' + b.days + '일</span>';
    if (b.coveredDays >= b.days) return '<span class="w5pill d">일별 ' + b.days + '/' + b.days + '일</span>';
    return '<span class="w5pill on">일별 ' + b.coveredDays + '/' + b.days + '일</span>';
  }
  function cell(v, has) { return '<td>' + (has ? won(v) : '—') + '</td>'; }
  /* 일별 행과 직접 입력 행이 같은 주차에서 겹칠 때, 표의 일별 행에만 짧은 안내를 붙인다(값은 그대로) */
  function dupBadge(b) {
    return b.overlap ? ' · 직접 입력과 겹침(합계 제외)' : '';
  }

  function tableHtml(models, opts) {
    opts = opts || {};
    var chFilter = opts.channelFilter && opts.channelFilter !== '전체' ? opts.channelFilter : '';
    var today = opts.today || '';
    var cols = chFilter ? CH.filter(function (c) { return c.key === chFilter; }) : CH;
    var del = !!opts.adInput;                       // 매출·광고 실적 탭에서만 관리(삭제) 열을 둔다
    var span = 2 + cols.length + 5 + (del ? 1 : 0);
    var head = '<tr><th>구간</th><th>자료</th>' + cols.map(function (c) { return '<th>' + esc2(c.label) + '</th>'; }).join('')
      + '<th>매출 합계</th><th>주문</th><th>수수료</th><th>광고비</th><th>공헌이익</th>' + (del ? '<th>관리</th>' : '') + '</tr>';
    var body = '';

    // 표는 최신순: 최신 월이 맨 위, 그 안에서도 최신 주차(4주차)가 맨 위.
    // (막대그래프는 시간 흐름대로 왼쪽→오른쪽이므로 chartHtml에서는 models를 그대로 쓴다)
    var viewModels = models.slice().reverse();

    viewModels.forEach(function (mo) {
      var d = mo.dailyTot, l = mo.ledTot;
      var head2 = '<b>' + mo.label + '</b>';
      var bits = [];
      bits.push(mo.hasDaily ? '일별 ' + comma(d.rev) + '원' : '일별 자료 없음');
      var badN = mo.ledgers.filter(function (w) { return w.revMissing; }).length;
      bits.push(mo.ledgers.length ? '직접 입력 ' + mo.ledgers.length + '행 ' + comma(l.rev) + '원' + (badN ? ' · 매출 미입력 ' + badN + '행' : '') : '직접 입력 없음');
      // 주차별로 묶어 최신 주차(4주차) → 1주차 순으로 올린다.
      // 같은 주차 안에서는 「일별」 행 바로 아래에 그 주차의 「직접 입력」 행을 붙인다.
      var byBucket = {};
      function bucketBox(i) { if (!byBucket[i]) byBucket[i] = { daily: '', leds: [] }; return byBucket[i]; }

      mo.buckets.forEach(function (b) {
        var has = b.hasDaily;
        var cells = cols.map(function (c) { return cell(b.ch[c.key] ? b.ch[c.key].rev : 0, has); }).join('');
        var totRev = cols.reduce(function (s, c) { return s + (b.ch[c.key] ? b.ch[c.key].rev : 0); }, 0);
        var totOrd = cols.reduce(function (s, c) { return s + (b.ch[c.key] ? b.ch[c.key].ord : 0); }, 0);
        var totFee = cols.reduce(function (s, c) { return s + (b.ch[c.key] ? b.ch[c.key].fee : 0); }, 0);
        var totAds = cols.reduce(function (s, c) { return s + (b.ch[c.key] ? b.ch[c.key].ads : 0); }, 0);
        var totCo = cols.reduce(function (s, c) { return s + (b.ch[c.key] ? b.ch[c.key].co : 0); }, 0);
        bucketBox(b.idx).daily = '<tr class="w5b' + (has ? '' : ' w5empty') + '">'
          + '<td><div class="w5lb">' + esc2(b.label) + '</div><span class="w5sub">' + b.from + ' ~ ' + b.to + ' (' + b.days + '일)' + dupBadge(b) + '</span></td>'
          + '<td>' + statusPill(b, today) + '</td>'
          + cells
          + '<td><b>' + (has ? won(totRev) : '—') + '</b></td>'
          + '<td>' + (has ? comma(totOrd) + '건' : '—') + '</td>'
          + '<td>' + (has ? won(totFee) : '—') + '</td>'
          + '<td>' + (has ? won(totAds) : '—') + '</td>'
          + '<td><b>' + (has ? won(totCo) : '—') + '</b></td>' + (del ? '<td></td>' : '') + '</tr>';
      });

      var ledRows;
      if (opts.adInput) {
        ledRows = mo.ledgers.map(function (w) { return { period: w.period, date: w.date, bidx: w.bidx, recs: [w], rev: w.rev, fee: w.fee, ads: w.ads, co: w.co, ord: w.orders, bad: !!w.revMissing, ch: (function () { var o = {}; o[w.ch] = w.rev; return o; })() }; });
      } else {
        var order = [], map = {};
        mo.ledgers.forEach(function (w) {
          var k = (w.period || '') + '|' + (w.date || '');
          var g = map[k];
          if (!g) { g = map[k] = { period: w.period, date: w.date, bidx: w.bidx, recs: [], rev: 0, fee: 0, ads: 0, co: 0, ord: 0, bad: false, ch: {} }; order.push(k); }
          g.recs.push(w); g.rev += w.rev; g.fee += w.fee; g.ads += w.ads; g.co += w.co; g.ord += w.orders;
          g.bad = g.bad || !!w.revMissing;
          g.ch[w.ch] = (g.ch[w.ch] || 0) + w.rev;
        });
        ledRows = order.map(function (k) { return map[k]; });
      }

      ledRows.slice().reverse().forEach(function (w) {      // 직접 입력 행도 최신 기준일이 위로
        if (chFilter && !w.ch[chFilter]) return;
        var cells = cols.map(function (c) { return '<td>' + (w.ch[c.key] ? '<b>' + won(w.ch[c.key]) + '</b>' : '—') + '</td>'; }).join('');
        var adsCell = '<td>' + won(w.ads) + '</td>';
        var delBtn = '';
        if (del) {
          delBtn = w.recs.length === 1
            ? '<td><button class="btn xs" type="button" style="background:#f3e7e7;color:#9b2c2c" onclick="w5SalesDel(\'' + esc2(String(w.recs[0].id)) + '\')">삭제</button></td>'
            : '<td><span class="w5sub">' + w.recs.length + '행</span></td>';
        }
        var badNote = w.bad ? ' · <span style="color:#b73542;font-weight:800">매출 미입력 — 삭제 후 다시 입력</span>' : '';
        bucketBox(w.bidx == null ? 0 : w.bidx).leds.push('<tr class="w5led' + (w.bad ? ' w5bad' : '') + '">'
          + '<td><div class="w5lb">직접 입력 · ' + esc2(w.period || '기간 미상') + '</div><span class="w5sub">' + (w.date ? '기준일 ' + w.date : '기준일 미입력') + ' · 주 단위 합계' + badNote + '</span></td>'
          + '<td><span class="w5pill l">직접 입력</span></td>'
          + cells
          + (w.bad ? '<td><span class="w5pill" style="background:#ffe3e3;color:#a40000">매출 미입력</span></td>' : '<td><b>' + won(w.rev) + '</b></td>')
          + '<td>' + (w.ord ? comma(w.ord) + '건' : '—') + '</td>'
          + (w.bad ? '<td>—</td>' : '<td>' + won(w.fee) + '</td>')
          + adsCell
          + (w.bad ? '<td>—</td>' : '<td><b>' + won(w.co) + '</b></td>') + delBtn + '</tr>');
      });

      body += '<tr class="w5mh"><td colspan="' + span + '">' + head2 + '<span>' + bits.join(' · ') + '</span></td></tr>';
      Object.keys(byBucket).map(Number).sort(function (a, b) { return b - a; }).forEach(function (i) {
        if (byBucket[i].daily) body += byBucket[i].daily;
        byBucket[i].leds.forEach(function (h) { body += h; });
      });
    });

    var dt = emptyAgg(), lt = emptyAgg();
    models.forEach(function (mo) {
      ['rev', 'ord', 'qty', 'fee', 'ads', 'goods', 'ship', 'co'].forEach(function (k) { dt[k] += mo.dailyTot[k]; lt[k] += mo.ledTot[k]; });
    });
    var dCh = {}, lCh = {};
    models.forEach(function (mo) {
      mo.buckets.forEach(function (b) { cols.forEach(function (c) { dCh[c.key] = (dCh[c.key] || 0) + (b.ch[c.key] ? b.ch[c.key].rev : 0); }); });
      mo.ledgers.forEach(function (w) { if (!chFilter || w.ch === chFilter) lCh[w.ch] = (lCh[w.ch] || 0) + w.rev; });
    });
    body += '<tr class="w5tot"><td>일별 집계 합계<div class="w5sub">자료 전체 구간 합산</div></td><td><span class="w5pill d">일별</span></td>'
      + cols.map(function (c) { return '<td>' + won(dCh[c.key] || 0) + '</td>'; }).join('')
      + '<td>' + won(dt.rev) + '</td><td>' + comma(dt.ord) + '건</td><td>' + won(dt.fee) + '</td><td>' + won(dt.ads) + '</td><td>' + won(dt.co) + '</td>' + (del ? '<td></td>' : '') + '</tr>';
    body += '<tr class="w5tot"><td>직접 입력 합계<div class="w5sub">주차 단위 입력값</div></td><td><span class="w5pill l">직접 입력</span></td>'
      + cols.map(function (c) { return '<td>' + won(lCh[c.key] || 0) + '</td>'; }).join('')
      + '<td>' + won(lt.rev) + '</td><td>' + comma(lt.ord) + '건</td><td>' + won(lt.fee) + '</td><td>' + won(lt.ads) + '</td><td>' + won(lt.co) + '</td>' + (del ? '<td></td>' : '') + '</tr>';

    return '<table class="w5tb"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
  }

  /* ── 막대그래프 ─────────────────────────────────────── */
  function chartHtml(models) {
    var max = 1;
    models.forEach(function (mo) {
      mo.buckets.forEach(function (b) { max = Math.max(max, b.tot.rev); });
      var g = {};
      mo.ledgers.forEach(function (w) { g[w.period] = (g[w.period] || 0) + w.rev; });
      Object.keys(g).forEach(function (k) { max = Math.max(max, g[k]); });
    });
    var html = '<div class="w5chart">';
    models.forEach(function (mo) {
      html += '<div class="w5grp">';
      if (!mo.hasAny) {
        html += '<div class="w5none">' + mo.short + '<br>자료 없음</div>';
      } else {
        var first = true;
        mo.buckets.forEach(function (b) {
          var h = b.coveredDays ? Math.max(2, Math.round(b.tot.rev / max * 100)) : 0;
          var lab = first ? (+mo.mk.slice(5, 7)) + '/' + b.short : b.short;
          first = false;
          html += '<div class="w5col"><div class="w5box">'
            + '<div class="w5top">' + (b.coveredDays ? manwon(b.tot.rev) : '') + '</div>'
            + '<div class="w5cb" style="height:' + h + '%" title="' + esc2(b.full) + ' · ' + won0(b.tot.rev) + '"></div></div>'
            + '<div class="w5cap">' + lab + '</div></div>';
        });
        var lw = {}, lorder = [];
        mo.ledgers.forEach(function (w) {
          var g = lw[w.period];
          if (!g) { g = lw[w.period] = { period: w.period, rev: 0, n: 0 }; lorder.push(w.period); }
          g.rev += w.rev; g.n++;
        });
        lorder.forEach(function (p) {
          var g = lw[p];
          var h = Math.max(2, Math.round(g.rev / max * 100));
          var wk = (/(\d{1,2})\s*주차/.exec(p) || ['', ''])[1];
          html += '<div class="w5col"><div class="w5box">'
            + '<div class="w5top">' + manwon(g.rev) + '</div>'
            + '<div class="w5cb led" style="height:' + h + '%" title="직접 입력 ' + esc2(p) + ' · ' + won0(g.rev) + ' (' + g.n + '채널 합)"></div></div>'
            + '<div class="w5cap" style="color:#9a5b00">직접' + esc2(wk) + '주</div></div>';
        });
      }
      html += '</div>';
    });
    html += '</div>';
    return html;
  }

  function ledPeriodCount(models) {
    var seen = {};
    models.forEach(function (mo) { mo.ledgers.forEach(function (w) { seen[mo.mk + '|' + w.period] = 1; }); });
    return Object.keys(seen).length;
  }

  function kpi(l, v, s, cls) {
    return '<div class="w5kpi ' + (cls || '') + '"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="s">' + (s || '') + '</div></div>';
  }

  /* 일별과 직접 입력이 겹친 날(예: 11월 4주차 · 11/30)은 합산 카드에서 한 번만 반영한다.
     직접 입력 주차 값을 쓰고, 그 주차에 걸친 날의 일별 값은 합계·비율에서 뺀다. */
  function overlapTotals(models) {
    var o = emptyAgg(); o.days = [];
    (models || []).forEach(function (mo) {
      var ov = mo && mo.overlap; if (!ov) return;
      ['rev', 'ord', 'qty', 'fee', 'ads', 'goods', 'ship', 'co'].forEach(function (k) { o[k] += num(ov[k]); });
      (ov.days || []).forEach(function (d) { if (o.days.indexOf(d) < 0) o.days.push(d); });
    });
    o.days.sort();
    return o;
  }
  function dayShort(d) { return (+d.slice(5, 7)) + '/' + (+d.slice(8, 10)); }
  function dupText(days) {
    if (!days || !days.length) return '';
    var s = days.map(dayShort);
    return s.length > 3 ? s.slice(0, 3).join('·') + ' 외 ' + (s.length - 3) + '일' : s.join('·');
  }
  function sumNote(days, exRev) {
    var t = dupText(days);
    if (!t) return ' · 일별+직접 입력 순합산';
    return ' · 중복 ' + t + (num(exRev) > 0 ? ' ' + won(exRev) : '') + ' 제외';
  }
  function dupSentence(days, before, after) {
    var t = dupText(days);
    if (!t) return '지금은 일별과 직접 입력이 겹치는 날이 없어 두 자료를 그대로 순합산했습니다. ';
    var money = (num(before) > 0 && num(after) > 0) ? ' (합산 매출 ' + won(before) + ' → 중복 제외 ' + won(after) + ')' : '';
    return '일별과 직접 입력이 같은 주차에서 겹치는 날(' + t + ')은 <b>한 번만</b> 반영했습니다 — 그 주차는 직접 입력 주차 값으로 잡고, 겹친 날의 일별 값은 합계·비율에서 뺐습니다' + money + '. 표에서는 두 자료를 그대로 보여 주되, 겹친 주차의 일별 행에 「직접 입력과 겹침(합계 제외)」 표시를 붙였습니다. ';
  }

  /* ── A: 경영 대시보드 패널 ──────────────────────────── */
  var W5 = { mode: 'all', month: '', from: '', to: '' };

  function shellHtml() {
    return '<div class="section-title"><h2>주차별 매출 <span style="font-size:12px;color:#6d7c93;font-weight:700">매월 1일 스타트 · 9월~현재</span></h2>'
      + '<span id="w5RangeNote">—</span></div>'
      + '<div class="panel" id="weekly5Wrap">'
      + '<div class="w5bar">'
      + ' <div class="seg" id="w5Mode">'
      + '  <button type="button" data-m="all" onclick="w5SetMode(\'all\')">전체(9월~현재)</button>'
      + '  <button type="button" data-m="month" onclick="w5SetMode(\'month\')">월별</button>'
      + '  <button type="button" data-m="custom" onclick="w5SetMode(\'custom\')">날짜 직접 지정</button>'
      + ' </div>'
      + ' <div class="w5side" id="w5MonthBar"><label class="field">기준 월<select id="w5Month" onchange="w5SetMonth(this.value)"></select></label></div>'
      + ' <div class="w5side" id="w5CustomBar" style="display:none">'
      + '  <label class="field">시작일<input type="date" id="w5From" onchange="w5Run()"></label>'
      + '  <label class="field">종료일<input type="date" id="w5To" onchange="w5Run()"></label>'
      + '  <button class="btn primary" type="button" onclick="w5Run()">조회</button>'
      + '  <div class="inlinebtns">'
      + '   <button class="btn xs" type="button" onclick="w5Preset(\'last7\')">지난 7일</button>'
      + '   <button class="btn xs" type="button" onclick="w5Preset(\'thisMonth\')">이번 달</button>'
      + '   <button class="btn xs" type="button" onclick="w5Preset(\'prevMonth\')">지난 달</button>'
      + '   <button class="btn xs" type="button" onclick="w5Preset(\'d1to7\')">1~7일</button>'
      + '  </div>'
      + ' </div>'
      + '</div>'
      + '<div class="w5kpis" id="w5Kpis"></div>'
      + '<div id="w5Chart"></div>'
      + '<div class="w5scroll" id="w5Table"></div>'
      + '<p class="w5cap2" id="w5Cap"></p>'
      + '</div>';
  }

  function ensure() {
    var sec = $('dashboard');
    if (!sec) return null;
    if (!$('weekly5Wrap')) {
      var box = document.createElement('div');
      box.id = 'weekly5Shell';
      box.innerHTML = shellHtml();
      var anchor = $('dataNotice') || sec.firstChild;
      sec.insertBefore(box, anchor);
      css();
      fillMonthSelect();
    }
    return $('weekly5Wrap');
  }

  function fillMonthSelect() {
    var sel = $('w5Month');
    if (!sel) return;
    var src = collect();
    var months = monthKeys(src).slice().sort().reverse();
    if (!W5.month || months.indexOf(W5.month) < 0) W5.month = months[0] || '';
    var html = months.map(function (m) { return '<option value="' + m + '"' + (m === W5.month ? ' selected' : '') + '>' + monthLabel(m) + '</option>'; }).join('');
    if (!html) html = '<option value="">자료 없음</option>';
    if (sel.getAttribute('data-opt') !== html) { sel.innerHTML = html; sel.setAttribute('data-opt', html); }
    sel.value = W5.month;
  }

  function noteText() {
    var st = null; try { st = (typeof state !== 'undefined') ? state : null; } catch (e) { }
    if (!st) return;
    var el = $('dataNotice');
    if (!el) return;
    var txt = '직접 입력: 11월 1~4주차 주 단위 입력 · 자동연동 일별: 11/30~현재 · 9~10월은 기록이 없습니다. 일별·SKU별 수치는 미확인으로, 추정값은 추정으로 표시합니다.';
    if (el.textContent !== txt) el.textContent = txt;
  }

  function w5render() {
    try {
      var wrap = ensure();
      if (!wrap) return;
      noteText();
      fillMonthSelect();
      var src = collect();
      var months = monthKeys(src);
      var models, kpis = '', rangeNote = '', cap = '';

      if (W5.mode === 'custom') {
        $('w5MonthBar').style.display = 'none';
        $('w5CustomBar').style.display = '';
        renderCustom(src);
        paintMode();
        return;
      }

      $('w5MonthBar').style.display = (W5.mode === 'month') ? '' : 'none';
      $('w5CustomBar').style.display = 'none';

      if (W5.mode === 'month') {
        var mk = W5.month || (monthKeys(src).slice().reverse()[0] || '');
        models = mk ? [monthModel(mk, src)] : [];
        rangeNote = mk ? monthLabel(mk) + ' · 1~7 / 8~14 / 15~21 / 22~말일' : '자료 없음';
      } else {
        models = monthKeys(src).map(function (k) { return monthModel(k, src); });
        rangeNote = '2026년 9월 ~ ' + (src.today ? monthLabel(src.today.slice(0, 7)) : '현재') + ' · 전체 구간';
      }

      var dt = emptyAgg(), lt = emptyAgg();
      models.forEach(function (mo) {
        ['rev', 'ord', 'qty', 'fee', 'ads', 'goods', 'ship', 'co'].forEach(function (k) { dt[k] += mo.dailyTot[k]; lt[k] += mo.ledTot[k]; });
      });
      var lastModel = models[models.length - 1];
      var thisMk = src.today ? src.today.slice(0, 7) : '';
      var thisMonth = null;
      models.forEach(function (mo) { if (mo.mk === thisMk) thisMonth = mo; });
      if (!thisMonth && thisMk) { try { thisMonth = monthModel(thisMk, src); } catch (e) { thisMonth = null; } }
      var mtd = { rev: 0, ord: 0, days: 0 };
      if (thisMonth) {
        thisMonth.buckets.forEach(function (b) {
          if (src.today && b.from > src.today) return;
          mtd.rev += b.tot.rev; mtd.ord += b.tot.ord;
        });
        mtd.days = (src.today ? +src.today.slice(8, 10) : 0);
      }
      var covDays = 0;
      models.forEach(function (mo) { mo.buckets.forEach(function (b) { covDays += b.coveredDays; }); });

      var ov = overlapTotals(models);
      var revAll = dt.rev - ov.rev + lt.rev;
      var adsAll = dt.ads - ov.ads + lt.ads;
      var coAll = dt.co - ov.co + lt.co;

      kpis = kpi('일별 집계 매출 (전체)', won(dt.rev), (models.length === 1 ? monthLabel(models[0].mk) : (src.min ? src.min + ' ~ ' + src.max : '—')) + ' · 자료 ' + covDays + '일', 'hl')
        + kpi('직접 입력 매출 (주 단위)', won(lt.rev), '주차 ' + ledPeriodCount(models) + '건 · 주 단위 입력값 그대로', '')
        + kpi((thisMk ? monthShort(thisMk) : '이번 달') + ' 1일~오늘 (' + src.today + ')', mtd.rev ? won(mtd.rev) : '—', mtd.rev ? comma(mtd.ord) + '건 · 일별 자료 기준' : '일별 자료 없음', '')
        + kpi('광고비 (일별+직접 입력)', won(adsAll), revAll ? '매출 대비 ' + (adsAll / revAll * 100).toFixed(1) + '%' + sumNote(ov.days, ov.rev) : '입력된 광고비 없음', '')
        + kpi('추정 공헌이익 (일별+직접 입력)', won(coAll), revAll ? '공헌이익률 ' + (coAll / revAll * 100).toFixed(1) + '%' + sumNote(ov.days, ov.rev) : '—', '');

      $('w5Kpis').innerHTML = kpis;
      $('w5Chart').innerHTML = chartHtml(models);
      $('w5Table').innerHTML = tableHtml(models, { adInput: false, today: src.today });
      $('w5RangeNote').textContent = rangeNote;

      var rates = CH.map(function (c) { return c.label + ' ' + rateOf(src, c.key) + '%'; }).join(' · ');
      $('w5Cap').innerHTML = '매출 = 취소·반품을 뺀 <b>실결제</b>(자사몰=카페24 결제금액, 쿠팡·스마트스토어=결제금액). '
        + '수수료 = 채널 실측 요율(' + rates + '). '
        + '<b>일별</b> 행은 자동연동 일별 자료(' + (src.min || '-') + ' ~ ' + (src.max || '-') + ')를 1~7일 구간으로 합산했고, '
        + '<b>직접 입력</b> 행은 사람이 입력한 주차 합계를 기준일이 속한 1~7일 구간에 그대로 올린 것입니다(값을 날짜로 쪼개지 않음). '
        + dupSentence(ov.days, dt.rev + lt.rev, revAll)
        + (models.some(function (mo) { return !mo.hasAny; }) ? '<br>9월·10월은 직접 입력과 일별 자료가 모두 없어 「자료 없음」으로 표시했습니다.' : '');
      paintMode();
    } catch (e) {
      if (window.console) console.warn('w5 render', e);
    }
  }

  function paintMode() {
    Array.prototype.forEach.call(document.querySelectorAll('#w5Mode button'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-m') === W5.mode);
    });
  }

  function renderCustom(src) {
    if (!W5.from || !W5.to) {
      var ref = src.today || ymd(new Date());
      W5.to = ref; W5.from = addDays(W5.to, -6);
    }
    if ($('w5From')) $('w5From').value = W5.from;
    if ($('w5To')) $('w5To').value = W5.to;
    if (W5.from > W5.to) {
      $('w5Kpis').innerHTML = '';
      $('w5Chart').innerHTML = '';
      $('w5Table').innerHTML = '<p class="muted" style="padding:14px 2px">시작일이 종료일보다 늦습니다. 날짜를 다시 선택해 주세요.</p>';
      $('w5Cap').textContent = '';
      return;
    }
    var a = aggRange(W5.from, W5.to, src);
    $('w5Kpis').innerHTML =
      kpi('조회 기간 매출', won(a.tot.rev), W5.from + ' ~ ' + W5.to + ' · ' + a.days + '일', 'hl')
      + kpi('주문', comma(a.tot.ord) + '건', '판매 수량 ' + comma(a.tot.qty) + '개', '')
      + kpi('수수료', won(a.tot.fee), '실측 요율 기준', '')
      + kpi('광고비', won(a.tot.ads), a.tot.rev ? '매출 대비 ' + (a.tot.ads / a.tot.rev * 100).toFixed(1) + '%' : '—', '')
      + kpi('추정 공헌이익', won(a.tot.co), a.tot.rev ? '공헌이익률 ' + (a.tot.co / a.tot.rev * 100).toFixed(1) + '%' : '—', '');

    var max = 1;
    a.dayRows.forEach(function (r) { max = Math.max(max, r.rev); });
    var step = a.days > 16 ? Math.ceil(a.days / 14) : 1;
    var html = '<div class="w5chart">';
    a.dayRows.forEach(function (r, i) {
      var h = r.covered ? Math.max(2, Math.round(r.rev / max * 100)) : 0;
      var lab = (i % step === 0) ? (+r.d.slice(5, 7)) + '/' + (+r.d.slice(8, 10)) : '';
      html += '<div class="w5col"><div class="w5box"><div class="w5top">' + (r.covered ? manwon(r.rev) : '') + '</div>'
        + '<div class="w5cb" style="height:' + h + '%;background:' + (r.covered ? '#425be8' : '#dfe5ee') + '" title="' + r.d + (r.covered ? ' ' + won0(r.rev) : ' · 일별 자료 없음') + '"></div></div>'
        + '<div class="w5cap">' + lab + '</div></div>';
    });
    html += '</div>';
    $('w5Chart').innerHTML = html;

    var head = '<tr><th>날짜</th><th>요일</th>' + CH.map(function (c) { return '<th>' + esc2(c.label) + '</th>'; }).join('') + '<th>합계</th><th>주문</th><th>수량</th></tr>';
    var rows = a.dayRows.map(function (r) {
      return '<tr class="w5b' + (r.covered ? '' : ' w5empty') + '"><td><b>' + r.d + '</b></td><td>' + dowOf(r.d) + '</td>'
        + CH.map(function (c) { return '<td>' + (r.covered ? won(r.ch[c.key] || 0) : '—') + '</td>'; }).join('')
        + '<td><b>' + (r.covered ? won(r.rev) : '—') + '</b></td><td>' + (r.covered ? comma(r.ord) + '건' : '—') + '</td><td>' + (r.covered ? comma(r.qty) + '개' : '—') + '</td></tr>';
    }).join('');
    var tot = '<tr class="w5tot"><td colspan="2">합계</td>' + CH.map(function (c) { return '<td>' + won(a.ch[c.key].rev) + '</td>'; }).join('')
      + '<td>' + won(a.tot.rev) + '</td><td>' + comma(a.tot.ord) + '건</td><td>' + comma(a.tot.qty) + '개</td></tr>';
    $('w5Table').innerHTML = '<table class="w5tb"><thead>' + head + '</thead><tbody>' + rows + tot + '</tbody></table>';
    $('w5RangeNote').textContent = W5.from + ' ~ ' + W5.to + ' · ' + a.days + '일 (일별 자료만)';
    var missing = a.days - a.coveredDays;
    $('w5Cap').innerHTML = '날짜 직접 지정은 <b>일별 자료</b>(' + (src.min || '-') + ' ~ ' + (src.max || '-') + ')만 합산합니다. 직접 입력의 주차 합계는 날짜로 쪼갤 수 없어 넣지 않았습니다.'
      + (missing > 0 ? '<br>조회 ' + a.days + '일 중 <b>' + missing + '일</b>은 일별 자료가 없습니다(—).' : '');
  }

  /* ── A 핸들러 ───────────────────────────────────────── */
  window.w5SetMode = function (m) { W5.mode = (m === 'month' || m === 'custom') ? m : 'all'; w5render(); };
  window.w5SetMonth = function (m) { W5.month = m || W5.month; w5render(); };
  window.w5Run = function () {
    var f = $('w5From') ? $('w5From').value : '', t = $('w5To') ? $('w5To').value : '';
    if (!f || !t) return;
    W5.from = f; W5.to = t; w5render();
  };
  window.w5Preset = function (kind) {
    var src = collect();
    var ref = src.today || ymd(new Date());
    var d = parseYmd(ref) || new Date();
    if (kind === 'last7') { W5.to = addDays(ref, -1); W5.from = addDays(W5.to, -6); }
    if (kind === 'thisMonth') { W5.from = monthKeyOf(d.getUTCFullYear(), d.getUTCMonth() + 1) + '-01'; W5.to = ref; }
    if (kind === 'prevMonth') {
      var y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
      m -= 1; if (m < 1) { m = 12; y -= 1; }
      W5.from = monthKeyOf(y, m) + '-01'; W5.to = monthKeyOf(y, m) + '-' + pad2(lastDayOf(y, m));
    }
    if (kind === 'd1to7') {
      var base = W5.month || monthKeyOf(d.getUTCFullYear(), d.getUTCMonth() + 1);
      W5.from = base + '-01'; W5.to = base + '-07';
    }
    w5render();
  };

  /* ── B: 매출·광고 실적 탭 ───────────────────────────── */
  var W5S = { month: 'all', channel: '전체' };

  /* 주차별 광고비 입력 표 — 네이버 · 쿠팡 · 카페24 */
  function adsPanelHtml(models) {
    var rows = '';
    // 광고비 입력 표도 최신 월·최신 주차가 맨 위
    models.slice().reverse().forEach(function (mo) {
      mo.buckets.slice().reverse().forEach(function (b) {
        var sum = 0, cells = '';
        ADCAT.forEach(function (a) {
          var v = adGet(mo.mk, b.idx, a.key);
          if (v != null) sum += v;
          cells += '<td><input class="w5adIn" type="text" inputmode="numeric" autocomplete="off"'
            + ' value="' + (v == null ? '' : comma(v)) + '" placeholder="0"'
            + ' data-mk="' + mo.mk + '" data-b="' + b.idx + '" data-cat="' + a.key + '"'
            + ' onchange="w5AdSet(this)" aria-label="' + esc2(mo.label) + ' ' + (b.idx + 1) + '주차 ' + a.label + ' 광고비"></td>';
        });
        rows += '<tr><td><div class="w5lb">' + esc2(mo.short) + ' ' + (b.idx + 1) + '주차</div>'
          + '<span class="w5sub">' + b.from.slice(5).replace('-', '/') + ' ~ ' + b.to.slice(5).replace('-', '/') + '</span></td>'
          + cells + '<td><b>' + won(sum) + '</b></td></tr>';
      });
    });
    return '<div class="w5adsHead"><b>주차별 광고비 직접 입력</b>'
      + '<span>네이버 · 쿠팡 · 카페24 광고비를 주차별로 넣으면 합계가 그 주차의 광고비가 되고, ROAS·추정 공헌이익에 바로 반영됩니다. 입력하면 자동 저장됩니다.</span></div>'
      + '<div class="w5adswrap"><table class="w5adstb"><thead><tr><th>주차</th><th>네이버</th><th>쿠팡</th><th>카페24</th><th>합계</th></tr></thead><tbody>'
      + rows + '</tbody></table></div>';
  }

  function salesShell() {
    return '<div class="section-title"><h2>주차별 실적 · 광고비 수정</h2>'
      + '<span>매월 1일 스타트 · 1~7 / 8~14 / 15~21 / 22~말일 4주차 기준으로 집계합니다</span></div>'
      + '<div class="panel" id="w5Sales">'
      + '<div class="w5bar">'
      + ' <div class="w5side">'
      + '  <label class="field" style="min-width:190px">기간<select id="w5sMonth" onchange="w5SalesMonth(this.value)"></select></label>'
      + '  <label class="field" style="min-width:190px">채널<select id="w5sChannel" onchange="w5SalesChannel(this.value)"></select></label>'
      + ' </div>'
      + ' <div class="w5side"><span class="w5pill d">1~7일 구간 기준</span><span class="miniNote" id="w5sNote"></span></div>'
      + '</div>'
      + '<div class="w5cards" id="w5sCards"></div>'
      + '<div class="w5adspanel" id="w5AdsPanel"></div>'
      + '<div class="w5scroll" id="w5sTable"></div>'
      + '<p class="w5cap2" id="w5sCap"></p>'
      + '</div>';
  }

  function mountSales() {
    var sec = $('data');
    if (!sec) return;
    var old = $('salesCockpitWrap');
    if (!$('w5SalesWrap')) {
      var box = document.createElement('div');
      box.id = 'w5SalesWrap';
      box.innerHTML = salesShell();
      sec.insertBefore(box, old || sec.firstChild);
      css();
    }
    if (old) old.style.display = 'none';          // 기존 월~일 주차 표는 숨긴다(1~7일 표로 통일)
    relabelWeekAuto();
  }

  function relabelWeekAuto() {
    var panel = $('weekAutoPanel');
    if (!panel) return;
    var title = panel.previousElementSibling;
    if (title && title.classList && title.classList.contains('section-title') && !title.getAttribute('data-w5')) {
      title.setAttribute('data-w5', '1');
      var h = title.querySelector('h2');
      var sp = title.querySelector('span');
      if (h) h.textContent = '자동 연동 · 수수료율 설정';
      if (sp) sp.textContent = '구글 시트에는 월~일 주 단위로 저장됩니다 · 1~7일 집계는 위 표 기준';
    }
  }

  function fillSalesSelects(models) {
    var ms = $('w5sMonth');
    if (ms) {
      var opts = '<option value="all">전체 기간 (2026-09~)</option>'
        + models.slice().reverse().map(function (mo) { return '<option value="' + mo.mk + '">' + mo.label + '</option>'; }).join('');
      if (ms.getAttribute('data-opt') !== opts) { ms.innerHTML = opts; ms.setAttribute('data-opt', opts); }
      ms.value = W5S.month;
    }
    var cs = $('w5sChannel');
    if (cs) {
      var copt = '<option value="전체">전체 채널</option>' + CH.map(function (c) { return '<option value="' + c.key + '">' + esc2(c.label) + '</option>'; }).join('');
      if (cs.getAttribute('data-opt') !== copt) { cs.innerHTML = copt; cs.setAttribute('data-opt', copt); }
      cs.value = W5S.channel;
    }
  }

  function w5SalesRender() {
    try {
      mountSales();
      var wrap = $('w5Sales');
      if (!wrap) return;
      var src = collect();
      var all = monthKeys(src).map(function (k) { return monthModel(k, src); });
      fillSalesSelects(all);
      var models = W5S.month === 'all' ? all : all.filter(function (mo) { return mo.mk === W5S.month; });
      if (!models.length) models = all;

      var dt = emptyAgg(), lt = emptyAgg();
      models.forEach(function (mo) {
        ['rev', 'ord', 'qty', 'fee', 'ads', 'goods', 'ship', 'co'].forEach(function (k) { dt[k] += mo.dailyTot[k]; lt[k] += mo.ledTot[k]; });
      });
      var chFilter = W5S.channel;
      var ov = overlapTotals(models);
      var rev = dt.rev - ov.rev + lt.rev, ads = dt.ads - ov.ads + lt.ads, co = dt.co - ov.co + lt.co;
      if ($('w5AdsPanel')) $('w5AdsPanel').innerHTML = adsPanelHtml(models);
      $('w5sCards').innerHTML =
        kpi('일별 집계 매출 (전체)', won(dt.rev), (models.length === 1 ? monthLabel(models[0].mk) : (src.min ? src.min + ' ~ ' + src.max : '—')) + ' · 자료 ' + models.reduce(function (s, mo) { return s + mo.buckets.reduce(function (a, b) { return a + b.coveredDays; }, 0); }, 0) + '일', 'hl')
        + kpi('직접 입력 매출 (주 단위)', won(lt.rev), '주차 ' + ledPeriodCount(models) + '건 · 주 단위 입력값 그대로', '')
        + kpi('광고비 (일별+직접 입력)', won(ads), rev ? '매출 대비 ' + (ads / rev * 100).toFixed(1) + '% · ROAS ' + (ads ? (rev / ads).toFixed(2) + '배' : '—') + sumNote(ov.days, ov.rev) : '—', '')
        + kpi('추정 공헌이익 (일별+직접 입력)', won(co), rev ? '공헌이익률 ' + (co / rev * 100).toFixed(1) + '%' + sumNote(ov.days, ov.rev) : '—', '');

      $('w5sTable').innerHTML = tableHtml(models, { adInput: true, channelFilter: chFilter, today: src.today });
      $('w5sNote').textContent = W5S.channel === '전체' ? '' : W5S.channel + '만 표시';
      $('w5sCap').innerHTML = '구간은 <b>매월 1일 스타트 4주차</b>(1-7 / 8-14 / 15-21 / 22-말일)로 끊었습니다. '
        + '<b>일별</b> 행은 자동연동 일별 자료(' + (src.min || '-') + ' ~ ' + (src.max || '-') + ')를 구간별로 합산한 값이고, '
        + '<b>직접 입력</b> 행은 사람이 입력한 주차 합계입니다(값을 날짜로 쪼개지 않음). '
        + dupSentence(ov.days, dt.rev + lt.rev, rev)
        + '광고비는 <b>주차별 광고비 직접 입력</b>표(네이버·쿠팡·카페24)에서 넣으면 그 주차의 광고비로 합산되어 ROAS·추정 공헌이익에 바로 반영되고 자동 저장됩니다. ';
    } catch (e) {
      if (window.console) console.warn('w5 sales render', e);
    }
  }

  window.w5SalesMonth = function (v) { W5S.month = v || 'all'; w5SalesRender(); };
  window.w5SalesChannel = function (v) { W5S.channel = v || '전체'; w5SalesRender(); };

  /* 주차별 광고비 직접 입력 → state.settings.adWeeks 저장 후 바로 다시 그린다 */
  window.w5AdSet = function (el) {
    if (!el) return;
    var mk = el.getAttribute('data-mk'), b = el.getAttribute('data-b'), cat = el.getAttribute('data-cat');
    if (!mk || b === null || !cat) return;
    var raw = String(el.value).replace(/[^0-9.\-]/g, '');
    var v = Math.round(Number(raw) || 0);
    if (v < 0) { alert('광고비는 0 이상의 숫자로 입력하세요.'); w5SalesRender(); return; }
    var st = null;
    try { st = (typeof state !== 'undefined') ? state : null; } catch (e) { st = null; }
    if (!st) { w5SalesRender(); return; }
    if (!st.settings || typeof st.settings !== 'object') st.settings = {};
    if (!st.settings.adWeeks || typeof st.settings.adWeeks !== 'object') st.settings.adWeeks = {};
    var k = adKey(mk, b);
    var o = st.settings.adWeeks[k] || (st.settings.adWeeks[k] = {});
    if (raw === '') delete o[cat]; else o[cat] = v;
    if (!Object.keys(o).length) delete st.settings.adWeeks[k];
    try { persist(); } catch (e) { }
    try { el.blur(); } catch (e) { }
    w5SalesRender();
    try { renderDashboard(); } catch (e) { }
  };
  window.w5SalesSetAd = function (el) {
    if (!el) return;
    var id = el.getAttribute('data-id');
    var v = Math.round(Number(String(el.value).replace(/[^0-9.\-]/g, '')) || 0);
    if (v < 0) { alert('광고비는 0 이상의 숫자로 입력하세요.'); w5SalesRender(); return; }
    var rec = null;
    try { (state.records || []).forEach(function (r) { if (String(r.id) === String(id)) rec = r; }); } catch (e) { }
    if (!rec) { w5SalesRender(); return; }
    rec.adSpend = v;
    try { persist(); } catch (e) { }
    try { el.blur(); } catch (e) { }
    w5SalesRender();
    try { renderDashboard(); } catch (e) { }
    try { renderWeekAuto(); } catch (e) { }
  };

  window.w5SalesDel = function (id) {
    var rec = null;
    try { (state.records || []).forEach(function (r) { if (String(r.id) === String(id)) rec = r; }); } catch (e) { }
    if (!rec) return;
    if (!confirm(rec.period + ' · ' + rec.channel + ' 실적 ' + comma(rec.revenue) + '원을 기록에서 삭제할까요?')) return;
    try { state.records = state.records.filter(function (r) { return String(r.id) !== String(id); }); } catch (e) { }
    try { persist(); } catch (e) { }
    w5SalesRender();
    try { renderDashboard(); } catch (e) { }
  };

  /* ── 다시 그리기 연결 ───────────────────────────────── */
  function hookAll() {
    try {
      if (typeof window.render === 'function' && !window.render.__w5) {
        var r = window.render;
        window.render = function () { var out = r.apply(this, arguments); w5render(); w5SalesRender(); return out; };
        window.render.__w5 = 1;
      }
    } catch (e) { }
    try {
      if (typeof window.renderRecords === 'function' && !window.renderRecords.__w5) {
        var rr = window.renderRecords;
        window.renderRecords = function () { var out = rr.apply(this, arguments); w5SalesRender(); return out; };
        window.renderRecords.__w5 = 1;
      }
    } catch (e) { }
  }

  function all() { hookAll(); w5render(); w5SalesRender(); }

  window.addEventListener('message', function (e) {
    var d = (e && e.data) || {};
    if (d.moyre !== 1) return;
    if (d.action === 'init') { hookAll(); setTimeout(all, 60); setTimeout(all, 500); }
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { all(); });
  else all();
  setTimeout(all, 700);
  setTimeout(all, 2000);
  setTimeout(all, 4000);

  window.MOYRE_W5_DEBUG = { collect: collect, monthModel: monthModel, monthKeys: monthKeys, state: W5, sales: W5S };
})();
