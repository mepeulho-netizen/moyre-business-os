/* MOYRE OS v28 · 경영 대시보드 [일별] — 3채널 실시간 일자별 매출
 *  - 실시간 채널(깃허브 페이지)이 가진 스냅샷을 postMessage 로 받아 그린다.
 *  - 오늘/어제/최근 8일을 채널별·합산으로 보여주고, 행을 누르면 그 날짜 상세(품목 수량 포함).
 *  - 기존 전체/주별/월별/분기별/연도별 집계(aggGroups·renderDashboard)는 건드리지 않는다.
 */
(function () {
  function pad2(n) { return String(n).length < 2 ? '0' + n : String(n); }
  function isoShift(iso, n) {
    var d = new Date(String(iso) + 'T00:00:00Z');
    if (isNaN(d.getTime())) return iso;
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dlabel(iso) { var p = String(iso).split('-'); return (+p[1]) + '/' + (+p[2]); }
  function dowOf(iso) { var d = new Date(String(iso) + 'T00:00:00Z'); return ['일', '월', '화', '수', '목', '금', '토'][d.getUTCDay()]; }
  function won(n) { return Math.round(Number(n) || 0).toLocaleString('ko-KR') + '원'; }
  function num(n) { return (Number(n) || 0).toLocaleString('ko-KR'); }
  function man(n) {
    var v = Number(n) || 0;
    if (v >= 100000000) return (v / 100000000).toFixed(2) + '억';
    if (v >= 10000) return Math.round(v / 10000).toLocaleString('ko-KR') + '만';
    return won(v);
  }
  function esc(x) { return String(x == null ? '' : x).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  var KEYS = ['cafe24', 'coupang', 'naver'];
  var NAMES = { cafe24: '자사몰', coupang: '쿠팡', naver: '스마트스토어' };
  var COLORS = { cafe24: '#7b61ff', coupang: '#e5542b', naver: '#03c75a' };
  var DATA = null, SEL = null, WAIT = 0;

  function $(id) { return document.getElementById(id); }
  function notice(msg, err) {
    var el = $('dayNotice'); if (!el) return;
    if (!msg) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.textContent = msg;
    el.style.background = err ? '#ffecec' : '#ecf1ff';
    el.style.color = err ? '#a11' : '#4c5b87';
  }

  function series() {
    var today = DATA.today, map = {}, prodMap = {};
    (DATA.channels || []).forEach(function (c) {
      (c.daily || []).forEach(function (r) {
        if (!r.d) return;
        var e = map[r.d] || (map[r.d] = {});
        var v = e[c.key] || (e[c.key] = { orders: 0, revenue: 0, qty: 0 });
        v.orders += Number(r.orders) || 0; v.revenue += Number(r.revenue) || 0; v.qty += Number(r.qty) || 0;
      });
      var pd = c.prodDays || {};
      Object.keys(pd).forEach(function (d) {
        (pd[d] || []).forEach(function (p) {
          var box = prodMap[d] || (prodMap[d] = {});
          var row = box[p.name] || (box[p.name] = { name: p.name, qty: 0, amount: 0, ch: {} });
          row.qty += Number(p.qty) || 0; row.amount += Number(p.amount) || 0;
          row.ch[c.key] = (row.ch[c.key] || 0) + (Number(p.qty) || 0);
        });
      });
    });
    var out = [];
    for (var i = 7; i >= 0; i--) {
      var d = isoShift(today, -i), e = map[d] || {};
      var row = { d: d, partial: i === 0, ch: {}, orders: 0, revenue: 0, qty: 0 };
      KEYS.forEach(function (k) {
        var v = e[k] || { orders: 0, revenue: 0, qty: 0 };
        row.ch[k] = v; row.orders += v.orders; row.revenue += v.revenue; row.qty += v.qty;
      });
      row.prods = Object.keys(prodMap[d] || {}).map(function (k) { return prodMap[d][k]; })
        .sort(function (a, b) { return b.qty - a.qty; });
      out.push(row);
    }
    return out;
  }

  function metric(label, value, sub) {
    return '<div class="metric"><div class="label">' + label + '</div><div class="value">' + value + '</div><div class="sub">' + (sub || '') + '</div></div>';
  }

  function render() {
    var rows = series();
    var yday = rows[rows.length - 2] || null, prev = rows[rows.length - 3] || null;
    var d7 = rows.slice(0, 7);                       // 어제까지 7일
    var d7rev = d7.reduce(function (s, r) { return s + r.revenue; }, 0);
    var d7ord = d7.reduce(function (s, r) { return s + r.orders; }, 0);
    var yrev = yday ? yday.revenue : 0;

    $('dayRange').textContent = rows[0].d + ' ~ ' + rows[rows.length - 1].d + ' (오늘은 진행 중)';
    $('dayMetrics').innerHTML =
      metric('어제 매출 <span style="font-size:11px;color:#8b97ab">' + dlabel(yday.d) + ' ' + dowOf(yday.d) + '</span>', won(yrev),
        '자사몰 ' + man(yday.ch.cafe24.revenue) + ' · 쿠팡 ' + man(yday.ch.coupang.revenue) + ' · 스마트스토어 ' + man(yday.ch.naver.revenue)) +
      metric('어제 주문', num(yday.orders) + '건', '판매수량 ' + num(yday.qty) + '개') +
      metric('최근 7일 매출', won(d7rev), '하루평균 ' + won(Math.round(d7rev / 7))) +
      metric('최근 7일 주문', num(d7ord) + '건', '하루평균 ' + (d7ord / 7).toFixed(1) + '건') +
      metric('오늘 매출 <span style="font-size:11px;color:#8b97ab">진행 중</span>', won(rows[rows.length - 1].revenue),
        '주문 ' + num(rows[rows.length - 1].orders) + '건');

    // 막대 그래프 (일자별 합산 매출)
    var max = Math.max.apply(null, rows.map(function (r) { return r.revenue; }).concat([1]));
    $('dayChart').innerHTML = rows.map(function (r) {
      var h = Math.max(2, Math.round(r.revenue / max * 100));
      return '<div class="chartcol' + (SEL === r.d ? ' sel' : '') + '" data-day="' + r.d + '" style="cursor:pointer">' +
        '<div class="chartbars"><div class="chartbar" style="height:' + h + '%" title="' + r.d + ' ' + won(r.revenue) + '"></div></div>' +
        '<div class="chartlabel">' + dlabel(r.d) + (r.partial ? '*' : '') + '</div></div>';
    }).join('');
    Array.prototype.forEach.call($('dayChart').querySelectorAll('[data-day]'), function (el) {
      el.onclick = function () { SEL = el.getAttribute('data-day'); render(); };
    });

    // 표
    $('dayTable').innerHTML = rows.slice().reverse().map(function (r) {
      var i = rows.indexOf(r);
      var pv = i > 0 ? rows[i - 1].revenue : null;
      var diff = pv ? ((r.revenue - pv) / pv * 100) : null;
      var diffTxt = diff === null ? '—' : (diff >= 0 ? '+' : '') + diff.toFixed(1) + '%';
      var diffColor = diff === null ? '#8b97ab' : (diff >= 0 ? '#0a7a3f' : '#c0392b');
      return '<tr class="' + (SEL === r.d ? 'sel' : '') + '" data-day="' + r.d + '" style="cursor:pointer">' +
        '<td>' + dlabel(r.d) + ' <span style="color:#8b97ab;font-size:11px">' + dowOf(r.d) + (r.partial ? ' · 진행' : '') + '</span></td>' +
        '<td><b>' + won(r.revenue) + '</b></td>' +
        '<td>' + won(r.ch.cafe24.revenue) + '</td>' +
        '<td>' + won(r.ch.coupang.revenue) + '</td>' +
        '<td>' + won(r.ch.naver.revenue) + '</td>' +
        '<td>' + num(r.orders) + '</td>' +
        '<td>' + num(r.qty) + '</td>' +
        '<td style="color:' + diffColor + '">' + diffTxt + '</td></tr>';
    }).join('');
    Array.prototype.forEach.call($('dayTable').querySelectorAll('[data-day]'), function (el) {
      el.onclick = function () { SEL = el.getAttribute('data-day'); render(); };
    });

    if (!SEL || !rows.some(function (r) { return r.d === SEL; })) SEL = yday.d;
    var cur = rows.filter(function (r) { return r.d === SEL; })[0] || yday;
    renderDetail(cur, rows);
  }

  function renderDetail(cur, rows) {
    $('dayDetailTitle').textContent = dlabel(cur.d) + ' (' + dowOf(cur.d) + ') 상세';
    var rowsHtml = KEYS.map(function (k) {
      var v = cur.ch[k] || { orders: 0, revenue: 0, qty: 0 };
      return '<tr><td class="name"><span class="pill" style="background:' + COLORS[k] + '22;color:' + COLORS[k] + '">' + NAMES[k] + '</span></td>' +
        '<td><b>' + won(v.revenue) + '</b></td><td>' + num(v.orders) + '건</td><td>' + num(v.qty) + '개</td></tr>';
    }).join('');
    var total = '<tr class="total"><td>합계</td><td>' + won(cur.revenue) + '</td><td>' + num(cur.orders) + '건</td><td>' + num(cur.qty) + '개</td></tr>';
    var prods = (cur.prods || []).slice(0, 8).map(function (p, i) {
      return '<tr><td class="name">' + (i + 1) + '. ' + esc(p.name) + '</td><td><b>' + num(p.qty) + '개</b></td><td>' + won(p.amount) + '</td></tr>';
    }).join('') || '<tr><td colspan="3" class="muted">이 날짜의 품목 자료가 없습니다.</td></tr>';
    $('dayDetail').innerHTML =
      '<div class="scroll"><table class="tb"><thead><tr><th>채널</th><th>매출</th><th>주문</th><th>수량</th></tr></thead><tbody>' + rowsHtml + total + '</tbody></table></div>' +
      '<h3 style="margin:16px 0 6px;font-size:15px">품목별 판매 수량</h3>' +
      '<div class="scroll"><table class="tb"><thead><tr><th>품목</th><th>수량</th><th>금액</th></tr></thead><tbody>' + prods + '</tbody></table></div>';
  }

  function ask() {
    if (window.parent && window.parent !== window) {
      try { window.parent.postMessage({ moyre: 1, action: 'needChannels' }, '*'); } catch (e) { }
      WAIT++;
      setTimeout(function () {
        if (!DATA && WAIT > 0) notice('실시간 채널 자료를 아직 못 받았습니다. [실시간 채널] 탭에서 [새로고침]을 한 번 눌러 주세요.', true);
      }, 12000);
    } else {
      notice('이 화면은 모이르 OS(mepeulho-netizen.github.io/moyre-business-os) 안에서 열어야 3채널 실시간 자료가 붙습니다.', true);
    }
  }

  function load() {
    if (DATA) { notice(''); render(); return; }
    notice('3채널 실시간 자료를 불러오는 중...');
    ask();
  }

  window.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.moyre !== 1) return;
    if (d.action === 'channels') {
      if (!d.payload) { notice('실시간 채널 자료가 비어 있습니다.', true); return; }
      DATA = d.payload; WAIT = 0; notice(''); render();
    }
    if (d.action === 'channelsError') {
      notice('실시간 채널 자료를 못 불러왔습니다: ' + (d.message || '알 수 없는 오류'), true);
    }
  });

  function setDay() {
    var dl = $('dailyLive'), lg = $('legacyDash');
    if (!dl) return;
    if (lg) lg.style.display = 'none';
    dl.style.display = 'block';
    Array.prototype.forEach.call(document.querySelectorAll('#aggUnits button'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-unit') === 'day');
    });
    try { aggUnit = 'day'; aggKey = null; } catch (e) { }
    load();
  }

  var _orig = window.setAggUnit;
  window.setAggUnit = function (u) {
    if (u === 'day') { setDay(); return; }
    var dl = $('dailyLive'), lg = $('legacyDash');
    if (dl) dl.style.display = 'none';
    if (lg) lg.style.display = 'block';
    if (typeof _orig === 'function') return _orig(u);
  };
})();
