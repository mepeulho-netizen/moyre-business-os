/* MOYRE OS · 주차별 매출 v1  (버전① 1~7일 고정 / 버전② 날짜 직접 지정)
 * ------------------------------------------------------------------
 *  - 경영 대시보드에 「주차별 매출」 패널을 붙인다.
 *  - 데이터: state.records 중 자동연동(autoSync) 행의 daily(일자별 채널 매출·주문·수량).
 *    · 매출 기준 = 실결제 (자사몰 카페24 payment_amount / 쿠팡·스마트스토어 결제금액, 취소·반품 제외)
 *    · 채널 = 자사몰 일반 · 태원빠 공구 · 쿠팡 · 스마트스토어 · 기타
 *  - 수수료 = 채널별 실측 요율(행의 feeRate, 없으면 settings.channelFees)
 *  - 광고비 = 자동연동 행의 주 단위 입력값을, 조회 구간에 걸친 일별 매출 비중으로 안분
 *  - 공헌이익 = 매출 − 제품원가(추정) − 배송비(추정) − 수수료(실측) − 광고비
 *  - Apps Script 수정 없이 GitHub Pages(index.html)가 대시보드 HTML에 주입한다.
 */
(function () {
  'use strict';
  if (window.__MOYRE_W2__) return;
  window.__MOYRE_W2__ = 1;

  var CH = [
    { key: '자사몰 일반', label: '자사몰', color: '#425be8' },
    { key: '태원빠 공구', label: '태원빠 공구', color: '#c58327' },
    { key: '쿠팡', label: '쿠팡', color: '#e5542b' },
    { key: '스마트스토어', label: '스마트스토어', color: '#0b986c' },
    { key: '기타', label: '기타', color: '#9aa7bb' }
  ];
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];

  /* ── 작은 도우미 ─────────────────────────────────────── */
  function pad2(n) { return (Number(n) < 10 ? '0' : '') + Number(n); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function ymd(d) { return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }
  function parseYmd(s) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(s || '')) ;
    if (!m) return null;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  }
  function addDays(s, n) { var d = parseYmd(s); if (!d) return ''; return ymd(new Date(d.getTime() + n * 86400000)); }
  function lastDayOf(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function dowOf(s) { var d = parseYmd(s); return d ? DOW[d.getUTCDay()] : ''; }
  function comma(n) {
    var s = String(Math.round(Number(n) || 0));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function w2won(n) {
    if (n === null || n === undefined || n === '' || isNaN(Number(n))) return '—';
    return comma(n);
  }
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

  /* ── 데이터 수집 (일별) ──────────────────────────────── */
  function collect() {
    var out = { rows: [], byDay: {}, min: '', max: '', rate: {}, today: '' };
    var st = null;
    try { st = (typeof state !== 'undefined') ? state : null; } catch (e) { st = null; }
    if (!st || !Array.isArray(st.records)) return out;

    var fees = (st.settings && st.settings.channelFees) || {};
    Object.keys(fees).forEach(function (k) { var v = Number(fees[k]); if (isFinite(v) && v >= 0) out.rate[chanKeyOf(k)] = v; });

    st.records.forEach(function (r) {
      if (!r || !r.autoSync || !r.daily) return;                       // 자동연동 일별 행만
      var k = chanKeyOf(r.channel);
      var rt = Number(r.feeRate);
      if (isFinite(rt) && rt >= 0) out.rate[k] = rt;
      var rowRev = 0, keys = Object.keys(r.daily);
      keys.forEach(function (d) { rowRev += num((r.daily[d] || {}).revenue); });
      out.rows.push({ ch: k, ads: num(r.adSpend), rev: rowRev, daily: r.daily, weekStart: r.weekStart || '', weekEnd: r.weekEnd || '' });
      keys.forEach(function (d) {
        var v = r.daily[d] || {};
        var day = out.byDay[d] || (out.byDay[d] = {});
        var e = day[k] || (day[k] = { revenue: 0, orders: 0, qty: 0 });
        e.revenue += num(v.revenue); e.orders += num(v.orders); e.qty += num(v.qty);
        if (!out.min || d < out.min) out.min = d;
        if (!out.max || d > out.max) out.max = d;
      });
    });
    out.today = out.max;
    // 채널별 첫 자료일
    out.firstByCh = {};
    out.rows.forEach(function (row) {
      Object.keys(row.daily).forEach(function (d) {
        if (!out.firstByCh[row.ch] || d < out.firstByCh[row.ch]) out.firstByCh[row.ch] = d;
      });
    });
    return out;
  }

  function rateOf(src, ch) {
    var v = Number(src.rate[ch]);
    return isFinite(v) && v >= 0 ? v : 0;
  }

  /* 제품원가·배송비 추정: 대시보드와 같은 모델(calculate) */
  function estimate(rev, ads) {
    var goods = 0, ship = 0, legacyCo = 0;
    try {
      if (typeof calculate === 'function') {
        var c = calculate(rev, ads);
        goods = num(c.goods); ship = num(c.ship); legacyCo = num(c.contribution);
      }
    } catch (e) { }
    return { goods: goods, ship: ship, legacyCo: legacyCo };
  }

  /* ── 구간 집계 ───────────────────────────────────────── */
  function dayList(from, to) {
    var out = [], d = from, guard = 0;
    while (d && d <= to && guard < 4000) { out.push(d); d = addDays(d, 1); guard++; }
    return out;
  }

  function aggRange(from, to, src) {
    src = src || collect();
    var res = {
      from: from, to: to, days: 0, coveredDays: 0, ch: {}, dayRows: [],
      tot: { rev: 0, ord: 0, qty: 0, fee: 0, ads: 0, co: 0, goods: 0, ship: 0, legacyCo: 0 }
    };
    CH.forEach(function (c) { res.ch[c.key] = { rev: 0, ord: 0, qty: 0, fee: 0, ads: 0, co: 0, rate: rateOf(src, c.key), goods: 0, ship: 0, legacyCo: 0 }; });

    var days = dayList(from, to);
    res.days = days.length;

    days.forEach(function (d) {
      var day = src.byDay[d];
      var inScope = !!(src.min && d >= src.min && d <= src.max);
      if (inScope) res.coveredDays++;
      var row = { d: d, ch: {}, rev: 0, ord: 0, qty: 0, covered: inScope };
      CH.forEach(function (c) {
        var v = day && day[c.key];
        if (v) {
          res.ch[c.key].rev += v.revenue; res.ch[c.key].ord += v.orders; res.ch[c.key].qty += v.qty;
          row.ch[c.key] = v.revenue;
          row.rev += v.revenue; row.ord += v.orders; row.qty += v.qty;
        }
      });
      res.dayRows.push(row);
    });

    // 광고비: 자동연동 행의 주 단위 값을 구간 매출 비중으로 안분
    src.rows.forEach(function (r) {
      var inRange = 0;
      if (r.daily) Object.keys(r.daily).forEach(function (d) { if (d >= from && d <= to) inRange += num((r.daily[d] || {}).revenue); });
      if (!inRange || !r.ads) return;
      var share = r.rev > 0 ? Math.min(1, inRange / r.rev) : 1;
      var target = res.ch[r.ch] || (res.ch[r.ch] = { rev: 0, ord: 0, qty: 0, fee: 0, ads: 0, co: 0, rate: rateOf(src, r.ch) });
      target.ads += r.ads * share;
    });

    CH.forEach(function (c) {
      var e = res.ch[c.key];
      e.fee = Math.round(e.rev * e.rate / 100);
      e.ads = Math.round(e.ads);
      var est = estimate(e.rev, e.ads);
      e.goods = est.goods; e.ship = est.ship; e.legacyCo = est.legacyCo;
      e.co = e.rev - e.goods - e.ship - e.fee - e.ads;
      res.tot.rev += e.rev; res.tot.ord += e.ord; res.tot.qty += e.qty;
      res.tot.fee += e.fee; res.tot.ads += e.ads; res.tot.goods += e.goods; res.tot.ship += e.ship;
      res.tot.co += e.co; res.tot.legacyCo += e.legacyCo;
    });
    return res;
  }

  /* ── 상태 ────────────────────────────────────────────── */
  var W2 = { mode: 'fixed', month: '', from: '', to: '', built: false };

  function monthKey(y, m) { return y + '-' + pad2(m); }
  function monthLabel(key) {
    var p = String(key).split('-');
    return (+p[0]) + '년 ' + (+p[1]) + '월';
  }
  function monthOptions(src) {
    var set = {};
    Object.keys(src.byDay || {}).forEach(function (d) { set[d.slice(0, 7)] = 1; });
    (src.rows || []).forEach(function (r) { if (r.weekStart) set[r.weekStart.slice(0, 7)] = 1; });
    try {
      (state.records || []).forEach(function (r) { if (r && r.date && /^\d{4}-\d{2}/.test(r.date) && !r.autoSync) set[String(r.date).slice(0, 7)] = 1; });
    } catch (e) { }
    var now = src.today ? parseYmd(src.today) : new Date();
    if (now) set[monthKey(now.getUTCFullYear(), now.getUTCMonth() + 1)] = 1;
    return Object.keys(set).sort().reverse();
  }

  function bucketsOf(monthKeyStr) {
    var p = String(monthKeyStr).split('-'), y = +p[0], m = +p[1];
    var last = lastDayOf(y, m);
    var spans = [[1, 7], [8, 14], [15, 21], [22, 28], [29, last]];
    return spans.filter(function (s) { return s[0] <= last; }).map(function (s, i) {
      var e2 = Math.min(s[1], last);
      return {
        idx: i + 1,
        from: monthKeyStr + '-' + pad2(s[0]),
        to: monthKeyStr + '-' + pad2(e2),
        label: m + '월 ' + s[0] + '일-' + e2 + '일'
      };
    });
  }

  /* ── 렌더 ────────────────────────────────────────────── */
  function css() {
    if ($('w2css')) return;
    var st = document.createElement('style');
    st.id = 'w2css';
    st.textContent = [
      '#weekly2Wrap .w2bar{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end;justify-content:space-between;margin-bottom:14px}',
      '#weekly2Wrap .w2bar .field{min-width:160px;margin:0}',
      '#weekly2Wrap .w2side{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}',
      '#weekly2Wrap .w2kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin:2px 0 16px}',
      '#weekly2Wrap .w2kpi{background:#f7f9fc;border:1px solid #e8edf5;border-radius:13px;padding:14px 16px}',
      '#weekly2Wrap .w2kpi .l{font-size:12.5px;color:#5d6d86;font-weight:800}',
      '#weekly2Wrap .w2kpi .v{font-size:27px;font-weight:900;margin-top:6px;letter-spacing:-.02em;line-height:1.15}',
      '#weekly2Wrap .w2kpi .v small{font-size:14px;font-weight:800;margin-left:2px}',
      '#weekly2Wrap .w2kpi .s{font-size:11.5px;color:#7b8aa3;margin-top:5px;line-height:1.5}',
      '#weekly2Wrap .w2kpi.hl{background:#12203a;border-color:#12203a}',
      '#weekly2Wrap .w2kpi.hl .l{color:#9fb4d6}#weekly2Wrap .w2kpi.hl .v,#weekly2Wrap .w2kpi.hl .s{color:#fff}',
      '#weekly2Wrap table{width:100%;border-collapse:collapse;font-size:13.5px}',
      '#weekly2Wrap th{background:#f2f5fa;color:#3f4d63;font-size:12.5px;font-weight:800;padding:11px 10px;text-align:right;white-space:nowrap;border-bottom:1px solid #e6ebf2}',
      '#weekly2Wrap th:first-child,#weekly2Wrap td:first-child{text-align:left}',
      '#weekly2Wrap td{padding:11px 10px;border-bottom:1px solid #eef1f6;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '#weekly2Wrap tr.w2total td{background:#f4f7fd;font-weight:900;border-top:2px solid #dbe3f1}',
      '#weekly2Wrap tr.w2empty td{color:#9aa6b8}',
      '#weekly2Wrap .w2name{font-weight:800}',
      '#weekly2Wrap .w2pill{display:inline-block;border-radius:999px;padding:3px 9px;font-size:11px;font-weight:800;margin-left:7px;vertical-align:middle}',
      '#weekly2Wrap .w2pill.ok{background:#e8f7ef;color:#0b8f63}',
      '#weekly2Wrap .w2pill.live{background:#fff3e0;color:#a5670f}',
      '#weekly2Wrap .w2pill.none{background:#eef0f4;color:#7a8698}',
      '#weekly2Wrap .w2hint{font-size:11.5px;color:#6d7c93;line-height:1.7;margin:10px 0 0}',
      '#weekly2Wrap .w2chart{display:flex;gap:10px;align-items:flex-end;height:172px;padding:6px 0 4px;border-bottom:1px solid #e9edf2;margin-bottom:6px}',
      '#weekly2Wrap .w2col{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:5px;min-width:0}',
      '#weekly2Wrap .w2box{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;width:100%}',
      '#weekly2Wrap .w2cb{width:60%;max-width:70px;min-height:2px;border-radius:6px 6px 0 0;background:#425be8}',
      '#weekly2Wrap .w2cap{font-size:11px;color:#6d7c93;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}',
      '#weekly2Wrap .w2top{font-size:11.5px;font-weight:800;color:#33466a}',
      '#weekly2Wrap .w2ref{font-size:11.5px;color:#7b6a45;background:#fff8ec;border:1px solid #f6e3bd;border-radius:10px;padding:10px 13px;margin-top:10px;line-height:1.7}',
      '@media(max-width:1150px){#weekly2Wrap .w2kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function shellHtml() {
    var mode = W2.mode;
    return ''
      + '<div class="section-title"><h2>주차별 매출 <span style="font-size:12px;color:#6d7c93;font-weight:700">1~7일 고정 · 날짜 직접 지정</span></h2>'
      + '<span id="w2RangeNote">—</span></div>'
      + '<div class="panel" id="weekly2Wrap">'
      + ' <div class="w2bar">'
      + '  <div class="seg" id="w2Mode">'
      + '   <button type="button" data-m="fixed" class="' + (mode === 'fixed' ? 'active' : '') + '" onclick="weekly2Mode(\'fixed\')">1~7일 고정</button>'
      + '   <button type="button" data-m="custom" class="' + (mode === 'custom' ? 'active' : '') + '" onclick="weekly2Mode(\'custom\')">날짜 직접 지정</button>'
      + '  </div>'
      + '  <div class="w2side" id="w2FixedBar">'
      + '   <label class="field">기준 월<select id="w2Month" onchange="weekly2SetMonth(this.value)"></select></label>'
      + '  </div>'
      + '  <div class="w2side" id="w2CustomBar" style="display:none">'
      + '   <label class="field">시작일<input type="date" id="w2From" onchange="weekly2Run()"></label>'
      + '   <label class="field">종료일<input type="date" id="w2To" onchange="weekly2Run()"></label>'
      + '   <button class="btn primary" type="button" onclick="weekly2Run()">조회</button>'
      + '   <div class="inlinebtns" id="w2Presets">'
      + '    <button class="btn xs" type="button" onclick="weekly2Preset(\'last7\')">지난 7일</button>'
      + '    <button class="btn xs" type="button" onclick="weekly2Preset(\'thisMonth\')">이번 달</button>'
      + '    <button class="btn xs" type="button" onclick="weekly2Preset(\'prevMonth\')">지난 달</button>'
      + '    <button class="btn xs" type="button" onclick="weekly2Preset(\'d1to7\')">1~7일</button>'
      + '   </div>'
      + '  </div>'
      + ' </div>'
      + ' <div class="w2kpis" id="w2Kpis"></div>'
      + ' <div id="w2Chart"></div>'
      + ' <div style="overflow:auto" id="w2Table"></div>'
      + ' <div style="overflow:auto" id="w2Daily"></div>'
      + ' <p class="chartcaption" id="w2Cap"></p>'
      + ' <div class="w2ref" id="w2Ref" style="display:none"></div>'
      + '</div>';
  }

  function ensure() {
    var sec = $('dashboard');
    if (!sec) return null;
    if (!$('weekly2Wrap')) {
      var box = document.createElement('div');
      box.id = 'weekly2Shell';
      box.innerHTML = shellHtml();
      var anchor = $('dataNotice') || sec.firstChild;
      sec.insertBefore(box, anchor);
      css();
      fillMonthSelect();
    }
    return $('weekly2Wrap');
  }

  function fillMonthSelect() {
    var sel = $('w2Month');
    if (!sel) return;
    var src = collect();
    var months = monthOptions(src);
    if (!W2.month || months.indexOf(W2.month) < 0) W2.month = months[0] || '';
    var html = months.map(function (m) { return '<option value="' + m + '"' + (m === W2.month ? ' selected' : '') + '>' + monthLabel(m) + '</option>'; }).join('');
    if (!html) html = '<option value="">자료 없음</option>';
    if (sel.getAttribute('data-opt') !== html) { sel.innerHTML = html; sel.setAttribute('data-opt', html); }
    sel.value = W2.month;
  }

  function kpi(l, v, s, cls, unit) {
    return '<div class="w2kpi ' + (cls || '') + '"><div class="l">' + l + '</div><div class="v">' + v
      + (unit ? '<small>' + unit + '</small>' : '') + '</div><div class="s">' + (s || '') + '</div></div>';
  }

  function statusPill(covered, total, isLive, future) {
    if (!covered) return '<span class="w2pill none">' + (future ? '예정' : '일별 자료 없음') + '</span>';
    if (isLive) return '<span class="w2pill live">진행 중 ' + covered + '/' + total + '일</span>';
    if (covered < total) return '<span class="w2pill live">자료 ' + covered + '/' + total + '일</span>';
    return '<span class="w2pill ok">' + total + '일 완료</span>';
  }

  function renderFixed() {
    var src = collect();
    fillMonthSelect();
    if (!W2.month) {
      $('w2Kpis').innerHTML = kpi('일별 자료', '없음', '자동연동이 아직 일별 자료를 만들지 않았습니다.');
      $('w2Table').innerHTML = '<p class="muted" style="padding:14px 2px">표시할 일별 자료가 없습니다.</p>';
      $('w2Chart').innerHTML = ''; $('w2Daily').innerHTML = '';
      $('w2Cap').textContent = '';
      return;
    }
    var p = W2.month.split('-'), y = +p[0], m = +p[1];
    var last = lastDayOf(y, m);
    var monthAgg = aggRange(W2.month + '-01', W2.month + '-' + pad2(last), src);
    var buckets = bucketsOf(W2.month).map(function (b) {
      var a = aggRange(b.from, b.to, src);
      b.agg = a;
      return b;
    });

    // KPI: 선택 월 누적
    var mCovered = monthAgg.coveredDays;
    $('w2Kpis').innerHTML =
      kpi('선택 월 매출 합계', w2won(monthAgg.tot.rev), monthLabel(W2.month) + ' 누적 · 일별 자료 ' + mCovered + '/' + last + '일', 'hl', '원') +
      kpi('주문 합계', w2won(monthAgg.tot.ord), '판매 수량 ' + w2won(monthAgg.tot.qty) + '개', '', '건') +
      kpi('채널 수수료', w2won(monthAgg.tot.fee), '실측 요율 기준', '', '원') +
      kpi('광고비', w2won(monthAgg.tot.ads), monthAgg.tot.rev ? '매출 대비 ' + (monthAgg.tot.ads / monthAgg.tot.rev * 100).toFixed(1) + '%' : '입력된 광고비 없음', '', '원') +
      kpi('추정 공헌이익', w2won(monthAgg.tot.co), monthAgg.tot.rev ? '공헌이익률 ' + (monthAgg.tot.co / monthAgg.tot.rev * 100).toFixed(1) + '%' : '—', '', '원');

    // 차트
    var max = 1;
    buckets.forEach(function (b) { max = Math.max(max, b.agg.tot.rev); });
    $('w2Chart').innerHTML = '<div class="w2chart">' + buckets.map(function (b) {
      var h = b.agg.coveredDays ? Math.max(2, Math.round(b.agg.tot.rev / max * 100)) : 0;
      var cap = b.from.slice(5, 7).replace(/^0/, '') + '/' + b.from.slice(8, 10).replace(/^0/, '') + '-' + b.to.slice(8, 10).replace(/^0/, '');
      return '<div class="w2col"><div class="w2box">'
        + '<div class="w2top">' + (b.agg.coveredDays ? manwon(b.agg.tot.rev) : '—') + '</div>'
        + '<div class="w2cb" style="height:' + h + '%;background:' + (b.agg.coveredDays ? '#425be8' : '#dfe5ee') + '" title="' + b.label + ' ' + w2won(b.agg.tot.rev) + '원"></div></div>'
        + '<div class="w2cap">' + cap + '</div></div>';
    }).join('') + '</div>';

    // 표
    var head = '<tr><th>구간</th>' + CH.map(function (c) { return '<th>' + c.label + '</th>'; }).join('')
      + '<th>매출 합계</th><th>주문</th><th>수수료</th><th>광고비</th><th>공헌이익</th></tr>';
    var body = buckets.map(function (b) {
      var a = b.agg, cls = a.coveredDays ? '' : ' class="w2empty"';
      var isLive = !!src.today && b.from <= src.today && b.to >= src.today;
      var future = !!src.today && b.from > src.today;
      var cells = CH.map(function (c) {
        var v = a.ch[c.key] ? a.ch[c.key].rev : 0;
        return '<td>' + (a.coveredDays ? w2won(v) : '—') + '</td>';
      }).join('');
      return '<tr' + cls + '><td class="w2name">' + b.label + statusPill(a.coveredDays, a.days, isLive, future) + '</td>' + cells
        + '<td><b>' + (a.coveredDays ? w2won(a.tot.rev) : '—') + '</b></td>'
        + '<td>' + (a.coveredDays ? w2won(a.tot.ord) : '—') + '</td>'
        + '<td>' + (a.coveredDays ? w2won(a.tot.fee) : '—') + '</td>'
        + '<td>' + (a.coveredDays ? w2won(a.tot.ads) : '—') + '</td>'
        + '<td><b>' + (a.coveredDays ? w2won(a.tot.co) : '—') + '</b></td></tr>';
    }).join('');
    var totCells = CH.map(function (c) { return '<td>' + w2won(monthAgg.ch[c.key].rev) + '</td>'; }).join('');
    body += '<tr class="w2total"><td>' + (+p[1]) + '월 합계 (1일-말일)</td>' + totCells
      + '<td>' + w2won(monthAgg.tot.rev) + '</td><td>' + w2won(monthAgg.tot.ord) + '</td>'
      + '<td>' + w2won(monthAgg.tot.fee) + '</td><td>' + w2won(monthAgg.tot.ads) + '</td><td>' + w2won(monthAgg.tot.co) + '</td></tr>';
    $('w2Table').innerHTML = '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';

    $('w2Daily').innerHTML = '';
    $('w2RangeNote').textContent = monthLabel(W2.month) + ' · 1~7 / 8~14 / 15~21 / 22~28 / 29~말일';

    // 기준 설명
    var legacyDiff = monthAgg.tot.legacyCo - monthAgg.tot.co;
    $('w2Cap').innerHTML = '매출은 취소·반품을 뺀 <b>실결제</b> 기준입니다(자사몰=카페24 결제금액, 쿠팡·스마트스토어=결제금액). '
      + '수수료는 채널별 실측 요율(자사몰 ' + (monthAgg.ch['자사몰 일반'].rate) + '%, 태원빠 공구 ' + (monthAgg.ch['태원빠 공구'].rate) + '%, 쿠팡 ' + (monthAgg.ch['쿠팡'].rate) + '%, 스마트스토어 ' + (monthAgg.ch['스마트스토어'].rate) + '%)입니다. '
      + '광고비는 주 단위 입력값을 구간 매출 비중으로 안분했고, 공헌이익 = 매출 − 제품원가(추정) − 배송비(추정) − 수수료 − 광고비입니다. '
      + (monthAgg.tot.rev ? '기존 주차 카드의 통합 수수료 추정으로 계산하면 ' + w2won(monthAgg.tot.legacyCo) + '원(' + (legacyDiff >= 0 ? '+' : '') + w2won(legacyDiff) + '원 차이)입니다.' : '')
      + '<br>일별 자료는 자동연동이 수집한 ' + (src.min || '-') + ' ~ ' + (src.max || '-') + ' 구간만 있습니다. 그 밖의 날짜는 「일별 자료 없음」으로 표시합니다.';

    // 직접 입력 주차 기록(일별 자료 없는 달) 참고
    refFor(W2.month, src);
  }

  function renderCustom() {
    var src = collect();
    if (!W2.from || !W2.to) {
      var ref = src.today || ymd(new Date());
      W2.to = addDays(ref, -1); W2.from = addDays(W2.to, -6);
      if ($('w2From')) $('w2From').value = W2.from;
      if ($('w2To')) $('w2To').value = W2.to;
    }
    $('w2From').value = W2.from; $('w2To').value = W2.to;

    if (W2.from > W2.to) {
      $('w2Kpis').innerHTML = '';
      $('w2Table').innerHTML = '<p class="muted" style="padding:14px 2px">시작일이 종료일보다 늦습니다. 날짜를 다시 선택해 주세요.</p>';
      $('w2Chart').innerHTML = ''; $('w2Daily').innerHTML = ''; $('w2Cap').textContent = '';
      return;
    }
    var a = aggRange(W2.from, W2.to, src);
    var days = a.days;

    $('w2Kpis').innerHTML =
      kpi('조회 기간 매출 합계', w2won(a.tot.rev), W2.from + ' ~ ' + W2.to + ' · ' + days + '일', 'hl', '원') +
      kpi('주문 합계', w2won(a.tot.ord), '판매 수량 ' + w2won(a.tot.qty) + '개', '', '건') +
      kpi('채널 수수료', w2won(a.tot.fee), '실측 요율 기준', '', '원') +
      kpi('광고비', w2won(a.tot.ads), a.tot.rev ? '매출 대비 ' + (a.tot.ads / a.tot.rev * 100).toFixed(1) + '%' : '입력된 광고비 없음', '', '원') +
      kpi('추정 공헌이익', w2won(a.tot.co), a.tot.rev ? '공헌이익률 ' + (a.tot.co / a.tot.rev * 100).toFixed(1) + '%' : '—', '', '원');

    var max = 1;
    a.dayRows.forEach(function (r) { max = Math.max(max, r.rev); });
    var step = days > 16 ? Math.ceil(days / 14) : 1;                 // 긴 구간은 날짜 라벨을 솎아 낸다
    $('w2Chart').innerHTML = '<div class="w2chart">' + a.dayRows.map(function (r, i) {
      var h = r.covered ? Math.max(2, Math.round(r.rev / max * 100)) : 0;
      var lab = (i % step === 0) ? (r.d.slice(5, 7).replace(/^0/, '') + '/' + r.d.slice(8, 10)) : '';
      return '<div class="w2col"><div class="w2box">'
        + '<div class="w2top">' + (r.covered ? manwon(r.rev) : '') + '</div>'
        + '<div class="w2cb" style="height:' + h + '%;background:' + (r.covered ? '#425be8' : '#dfe5ee') + '" title="' + r.d + (r.covered ? ' ' + w2won(r.rev) + '원' : ' · 일별 자료 없음') + '"></div></div>'
        + '<div class="w2cap">' + lab + '</div></div>';
    }).join('') + '</div>';

    // 채널별 표
    var head = '<tr><th>채널</th><th>매출</th><th>비중</th><th>주문</th><th>수량</th><th>수수료 (요율)</th><th>광고비</th><th>공헌이익</th></tr>';
    var body = CH.map(function (c) {
      var e = a.ch[c.key], share = a.tot.rev ? (e.rev / a.tot.rev * 100) : 0;
      return '<tr><td class="w2name"><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:' + c.color + ';margin-right:7px"></span>' + c.label + '</td>'
        + '<td><b>' + w2won(e.rev) + '</b></td><td>' + share.toFixed(1) + '%</td>'
        + '<td>' + w2won(e.ord) + '</td><td>' + w2won(e.qty) + '</td>'
        + '<td>' + w2won(e.fee) + ' <span class="w2cap" style="color:#8b97ab">(' + e.rate + '%)</span></td>'
        + '<td>' + w2won(e.ads) + '</td><td><b>' + w2won(e.co) + '</b></td></tr>';
    }).join('');
    body += '<tr class="w2total"><td>합계</td><td>' + w2won(a.tot.rev) + '</td><td>100%</td><td>' + w2won(a.tot.ord) + '</td><td>' + w2won(a.tot.qty) + '</td>'
      + '<td>' + w2won(a.tot.fee) + '</td><td>' + w2won(a.tot.ads) + '</td><td>' + w2won(a.tot.co) + '</td></tr>';
    $('w2Table').innerHTML = '<div class="section-title" style="margin:16px 0 8px"><h2 style="font-size:14px">채널별 합산</h2><span>선택 구간 · 실결제 기준</span></div>'
      + '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';

    // 일별 표
    var showRows = days > 14 ? a.dayRows.filter(function (r) { return r.covered; }) : a.dayRows;
    var hiddenDays = a.dayRows.length - showRows.length;
    var dhead = '<tr><th>날짜</th><th>요일</th>' + CH.map(function (c) { return '<th>' + c.label + '</th>'; }).join('') + '<th>합계</th><th>주문</th><th>상태</th></tr>';
    var dbody = showRows.map(function (r) {
      var cells = CH.map(function (c) { return '<td>' + (r.covered ? w2won(r.ch[c.key] || 0) : '—') + '</td>'; }).join('');
      var isToday = src.today && r.d === src.today;
      return '<tr' + (r.covered ? '' : ' class="w2empty"') + '><td class="w2name">' + r.d + '</td><td>' + dowOf(r.d) + '</td>' + cells
        + '<td><b>' + (r.covered ? w2won(r.rev) : '—') + '</b></td><td>' + (r.covered ? w2won(r.ord) : '—') + '</td>'
        + '<td>' + (!r.covered ? '<span class="w2pill none">자료 없음</span>' : (isToday ? '<span class="w2pill live">진행 중</span>' : '<span class="w2pill ok">집계</span>')) + '</td></tr>';
    }).join('');
    $('w2Daily').innerHTML = days <= 62
      ? '<div class="section-title" style="margin:16px 0 8px"><h2 style="font-size:14px">일별 내역</h2><span>'
        + (hiddenDays > 0 ? '자료 있는 ' + showRows.length + '일만 표시 · 자료 없는 ' + hiddenDays + '일 제외' : days + '일') + '</span></div>'
        + '<table><thead>' + dhead + '</thead><tbody>' + dbody + '</tbody></table>'
        + (hiddenDays > 0 ? '<p class="w2hint">조회 기간 중 일별 자료가 없는 ' + hiddenDays + '일은 표로 만들지 않았습니다. 위 차트에서 회색 막대로도 확인할 수 있습니다.</p>' : '')
      : '<p class="w2hint">기간이 ' + days + '일이라 일별 내역은 생략했습니다(62일 이하에서 표시).</p>';

    $('w2RangeNote').textContent = W2.from + ' ~ ' + W2.to + ' · ' + days + '일';

    var legacyDiff = a.tot.legacyCo - a.tot.co;
    var missing = days - a.coveredDays;
    $('w2Cap').innerHTML = '매출은 취소·반품을 뺀 <b>실결제</b> 기준입니다. 수수료는 채널별 실측 요율, 광고비는 주 단위 입력값을 구간 매출 비중으로 안분했습니다. '
      + '공헌이익 = 매출 − 제품원가(추정) − 배송비(추정) − 수수료 − 광고비. '
      + (a.tot.rev ? '기존 주차 카드의 통합 수수료 추정으로 계산하면 ' + w2won(a.tot.legacyCo) + '원(' + (legacyDiff >= 0 ? '+' : '') + w2won(legacyDiff) + '원 차이)입니다.' : '')
      + '<br>' + (missing > 0
        ? '조회 기간 ' + days + '일 중 <b>' + missing + '일</b>은 일별 자료가 없습니다(표시 —). 자동연동 일별 자료는 ' + (src.min || '-') + ' ~ ' + (src.max || '-') + ' 구간만 있습니다.'
        : '조회 기간 ' + days + '일이 모두 일별 자료로 집계되었습니다.');

    refFor(W2.from.slice(0, 7), src, W2.from, W2.to);
  }

  /* 직접 입력으로 남아 있는 주차 합계 기록(일별 자료가 없는 달)을 참고로 보여준다 */
  function refFor(monthKeyStr, src, from, to) {
    var el = $('w2Ref');
    if (!el) return;
    var rows = [];
    try {
      (state.records || []).forEach(function (r) {
        if (!r || r.autoSync || !r.date) return;
        if (String(r.date).slice(0, 7) !== monthKeyStr) return;
        rows.push(r);
      });
    } catch (e) { }
    if (!rows.length) { el.style.display = 'none'; el.innerHTML = ''; return; }
    var byPeriod = {};
    rows.forEach(function (r) {
      var k = String(r.period || '기간 미상');
      var e = byPeriod[k] || (byPeriod[k] = { rev: 0, ads: 0, ord: 0, n: 0 });
      e.rev += num(r.revenue); e.ads += num(r.adSpend); e.ord += num(r.orders) || 0; e.n++;
    });
    var list = Object.keys(byPeriod).sort().map(function (k) {
      var e = byPeriod[k];
      return '<span style="display:inline-block;margin-right:14px">' + esc2(k) + ' <b>' + w2won(e.rev) + '원</b> <span style="color:#9a8a68">(광고비 ' + w2won(e.ads) + '원 · ' + e.n + '채널)</span></span>';
    }).join('');
    el.style.display = 'block';
    el.innerHTML = '<b>참고 · 직접 입력 주차 기록(일별 자료 없음)</b> — ' + monthLabel(monthKeyStr) + '에 사람이 직접 넣은 주차 합계입니다: ' + list;
  }

  function w2render() {
    try {
      var wrap = ensure();
      if (!wrap) return;
      fillMonthSelect();
      if (W2.mode === 'fixed') {
        $('w2FixedBar').style.display = '';
        $('w2CustomBar').style.display = 'none';
        renderFixed();
      } else {
        $('w2FixedBar').style.display = 'none';
        $('w2CustomBar').style.display = '';
        renderCustom();
      }
      Array.prototype.forEach.call(document.querySelectorAll('#w2Mode button'), function (b) {
        b.classList.toggle('active', b.getAttribute('data-m') === W2.mode);
      });
    } catch (e) {
      if (window.console) console.warn('weekly2 render', e);
    }
  }

  /* ── 공개 핸들러 ─────────────────────────────────────── */
  window.weekly2Mode = function (m) { W2.mode = (m === 'custom' ? 'custom' : 'fixed'); w2render(); };
  window.weekly2SetMonth = function (m) { W2.month = m || W2.month; w2render(); };
  window.weekly2Run = function () {
    var f = $('w2From') ? $('w2From').value : '', t = $('w2To') ? $('w2To').value : '';
    if (!f || !t) return;
    W2.from = f; W2.to = t; w2render();
  };
  window.weekly2Preset = function (kind) {
    var src = collect();
    var ref = src.today || ymd(new Date());
    var d = parseYmd(ref);
    if (kind === 'last7') { W2.to = addDays(ref, -1); W2.from = addDays(W2.to, -6); }
    if (kind === 'thisMonth') { W2.from = monthKey(d.getUTCFullYear(), d.getUTCMonth() + 1) + '-01'; W2.to = ref; }
    if (kind === 'prevMonth') {
      var y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
      m -= 1; if (m < 1) { m = 12; y -= 1; }
      W2.from = monthKey(y, m) + '-01'; W2.to = monthKey(y, m) + '-' + pad2(lastDayOf(y, m));
    }
    if (kind === 'd1to7') { W2.from = (W2.month || monthKey(d.getUTCFullYear(), d.getUTCMonth() + 1)) + '-01'; W2.to = (W2.month || monthKey(d.getUTCFullYear(), d.getUTCMonth() + 1)) + '-07'; }
    w2render();
  };

  /* ── 다른 화면 갱신에 맞춰 다시 그리기 ────────────────── */
  function hook() {
    try {
      if (typeof window.render === 'function' && !window.render.__w2) {
        var _r = window.render;
        window.render = function () { var out = _r.apply(this, arguments); w2render(); return out; };
        window.render.__w2 = 1;
      }
    } catch (e) { }
    try {
      if (typeof window.renderDashboard === 'function' && !window.renderDashboard.__w2) {
        var _rd = window.renderDashboard;
        window.renderDashboard = function () { var out = _rd.apply(this, arguments); w2render(); return out; };
        window.renderDashboard.__w2 = 1;
      }
    } catch (e) { }
    try {
      if (typeof window.renderSales === 'function' && !window.renderSales.__w2) {
        var _rs = window.renderSales;
        window.renderSales = function () { var out = _rs.apply(this, arguments); w2render(); return out; };
        window.renderSales.__w2 = 1;
      }
    } catch (e) { }
  }

  window.addEventListener('message', function (e) {
    var d = e && e.data || {};
    if (d.moyre !== 1) return;
    if (d.action === 'init') { try { hook(); } catch (err) { } setTimeout(w2render, 60); }
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { hook(); w2render(); });
  else { hook(); w2render(); }
  setTimeout(function () { hook(); w2render(); }, 900);
  setTimeout(function () { hook(); w2render(); }, 2500);

  /* 검증용(콘솔) */
  window.MOYRE_W2_DEBUG = { collect: collect, agg: aggRange, buckets: bucketsOf, state: W2 };
})();
