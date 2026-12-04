/* ── MOYRE Dashboard v20 add-on ─────────────────────────────────────────────
 *  1) SKU 원가를 내용물/부자재로 분리(총 원가는 기존 계산에 그대로 사용)
 *  2) 주간(월~일) 자동 연동 원장 패널: 채널별 실결제·수수료·정산·광고비
 *  3) 채널별 판매수수료율 / 품절 알림 기준 편집
 *  기존 코드는 건드리지 않고 필요한 함수만 덮어쓴다.
 * ------------------------------------------------------------------------- */
(function () {
  'use strict';
  if (window.__moyreV20) return;
  window.__moyreV20 = true;

  /* ── 채널 수수료 ───────────────────────────────────────── */
  var FEE_DEFAULT = { '자사몰 일반': 3.0, '태원빠 공구': 3.0, '쿠팡': 10.8, '스마트스토어': 5.5, '네이버': 5.5, '기타': 0 };
  function fees() {
    var s = (state.settings && state.settings.channelFees) || {};
    var out = {};
    Object.keys(FEE_DEFAULT).forEach(function (k) { var v = Number(s[k]); out[k] = isFinite(v) && v >= 0 ? v : FEE_DEFAULT[k]; });
    return out;
  }
  function feeRateOf(channel) { var f = fees(), v = Number(f[channel]); return isFinite(v) ? v : 0; }

  // 채널을 모르는 옛 호출(합계·손익 패널)에는 매출 가중 평균 수수료율을 적용해 합계가 채널별 합과 맞도록 한다.
  function blendRate() {
    var rev = 0, fee = 0;
    (state.records || []).forEach(function (r) {
      var v = Number(r.revenue) || 0;
      rev += v; fee += v * feeRateOf(r.channel) / 100;
    });
    return rev > 0 ? (fee / rev * 100) : (Number(state.settings.fee) || 0);
  }

  /* ── 숫자 표기: 1,000,000원 / 입력칸 콤마 ───────────────── */
  function digits(v) { return String(v == null ? '' : v).replace(/[^0-9.-]/g, '').replace(/(?!^)-/g, ''); }
  function comma(v) {
    var s = digits(v);
    if (s === '' || s === '-') return s;
    var neg = s.charAt(0) === '-';
    if (neg) s = s.slice(1);
    var parts = s.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + parts.join('.');
  }
  function numOf(v) { var n = Number(digits(v)); return isFinite(n) ? n : 0; }

  var MONEY_IDS = ['monthlyGoal', 'newSkuPrice', 'newSkuCostMaterial', 'newSkuCostPackage', 'revenue', 'adSpend', 'simPrice', 'simAd', 'simShip', 'orders', 'newSkuStock', 'newSkuMin', 'stockThreshold', 'simUnits', 'moveQty', 'cost_']; 
  var MONEY_SELECTORS = ['#costFields input', '#roadmapTable input[type="number"]', '#skuTable input[type="number"]', '#weekAutoTable input[type="number"]'];

  function isMoney(el) {
    if (!el || !el.tagName || el.tagName !== 'INPUT') return false;
    if (el.type !== 'number' && el.getAttribute('data-fmt') !== '1') return false;
    if (el.id && MONEY_IDS.indexOf(el.id) >= 0) return true;
    for (var i = 0; i < MONEY_SELECTORS.length; i++) { try { if (el.matches(MONEY_SELECTORS[i])) return true; } catch (e) { } }
    return false;
  }

  function dress(el) {
    if (!el || el.getAttribute('data-fmt') === '1') return;
    el.setAttribute('data-fmt', '1');
    el.type = 'text';
    el.setAttribute('inputmode', 'numeric');
    el.setAttribute('autocomplete', 'off');
    if (el.value !== '') el.value = comma(el.value);
  }

  function dressAll(root) {
    var scope = root && root.querySelectorAll ? root : document;
    var list = [];
    MONEY_IDS.forEach(function (id) { var el = document.getElementById(id); if (el) list.push(el); });
    MONEY_SELECTORS.forEach(function (sel) { try { Array.prototype.forEach.call(scope.querySelectorAll(sel), function (el) { list.push(el); }); } catch (e) { } });
    list.forEach(function (el) { if (isMoney(el)) dress(el); });
  }

  // 입력 중에도 콤마를 보여주되 커서 위치(숫자 개수)는 유지한다.
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!el || el.getAttribute('data-fmt') !== '1') return;
    var before = el.selectionStart == null ? el.value.length : el.selectionStart;
    var keep = digits(el.value.slice(0, before)).length;
    var shown = comma(el.value);
    if (shown === el.value) return;
    el.value = shown;
    var pos = 0, seen = 0;
    while (pos < el.value.length && seen < keep) { if (/[0-9]/.test(el.value.charAt(pos))) seen++; pos++; }
    try { el.setSelectionRange(pos, pos); } catch (err) { }
  }, true);

  // 기존 onchange 핸들러가 콤마 없는 숫자를 받도록, 핸들러보다 먼저 값을 정리한다.
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!el || el.getAttribute('data-fmt') !== '1') return;
    var clean = digits(el.value);
    if (el.value !== clean) el.value = clean;
    setTimeout(function () { if (document.body.contains(el) && !el.disabled) el.value = comma(digits(el.value)); }, 0);
  }, true);

  document.addEventListener('blur', function (e) {
    var el = e.target;
    if (!el || el.getAttribute('data-fmt') !== '1') return;
    el.value = comma(el.value);
  }, true);

  var _calculate = calculate;
  calculate = function (revenue, ads, channel) {
    var base = _calculate(revenue, ads);
    var rate = channel ? feeRateOf(channel) : blendRate();
    var fee = Number(revenue) * rate / 100;
    return Object.assign({}, base, { fee: fee, contribution: Number(revenue) - base.goods - base.ship - fee - Number(ads || 0) });
  };
  aggCo = function (r) {
    return r.detailCost
      ? (+r.revenue || 0) - (+r.goodsCost || 0) - (+r.shippingCost || 0) - (+r.feeCost || 0) - (+r.adSpend || 0)
      : calculate(r.revenue, r.adSpend, r.channel).contribution;
  };

  /* ── SKU 원가 분리 ─────────────────────────────────────── */
  function skuParts(s) {
    var mat = s.costMaterial, pk = s.costPackage;
    if (mat == null && pk == null) {
      mat = s.cost == null ? null : Number(s.cost);
      pk = s.cost == null ? null : 0;
    }
    return { mat: mat, pk: pk };
  }

  var _updateSkuField = updateSkuField;
  updateSkuField = function (i, k, v) {
    if (k !== 'costMaterial' && k !== 'costPackage') return _updateSkuField(i, k, v);
    var s = state.skus[i];
    if (!s) return;
    if (v !== '' && (!isFinite(+v) || +v < 0)) { alert('원가는 0 이상의 숫자로 입력하세요.'); renderSkus(); return; }
    var p = skuParts(s);
    var num = v === '' ? null : Number(v);
    if (k === 'costMaterial') p.mat = num; else p.pk = num;
    s.costMaterial = p.mat;
    s.costPackage = p.pk;
    s.cost = (p.mat == null && p.pk == null) ? null : (Number(p.mat) || 0) + (Number(p.pk) || 0);
    persist(); render();
  };

  var _renderSkus = renderSkus;
  renderSkus = function () {
    _renderSkus();
    var head = document.querySelector('.productTable thead tr');
    if (head) {
      head.innerHTML = '<th>SKU 코드</th><th>제품명</th><th>판매 유형</th><th>판매 채널</th><th>상태</th><th>판매가</th><th>내용물 원가</th><th>부자재 원가</th><th>원가 합계</th><th>재고</th><th>원가율</th><th>1개 주문 이익*</th><th>관리</th>';
    }
    var fee = Number(state.settings.fee) / 100;
    var body = document.getElementById('skuTable');
    if (!body) return;
    body.innerHTML = state.skus.map(function (s, i) {
      var p = skuParts(s);
      var profit = skuProfit(s, s.price, fee);
      var valid = s.price != null && s.cost != null;
      return '<tr><td><input style="width:130px" value="' + esc(s.skuCode) + '" onchange="updateSkuField(' + i + ',\'skuCode\',this.value)" aria-label="SKU 코드"></td>'
        + '<td><input value="' + esc(s.name) + '" style="width:150px" onchange="updateSkuField(' + i + ',\'name\',this.value)" aria-label="상품명"></td>'
        + '<td><select onchange="updateSkuField(' + i + ',\'type\',this.value)">' + ['일반', '이벤트', '공구', '테스트'].map(function (v) { return '<option ' + (s.type === v ? 'selected' : '') + '>' + v + '</option>'; }).join('') + '</select></td>'
        + '<td><select onchange="updateSkuField(' + i + ',\'channel\',this.value)">' + ['전체', '쿠팡', '네이버', '자사몰', '기타'].map(function (v) { return '<option ' + (s.channel === v ? 'selected' : '') + '>' + v + '</option>'; }).join('') + '</select></td>'
        + '<td><select onchange="updateSkuField(' + i + ',\'status\',this.value)">' + ['판매중', '출시 예정', '중단'].map(function (v) { return '<option ' + (s.status === v ? 'selected' : '') + '>' + v + '</option>'; }).join('') + '</select></td>'
        + '<td><input class="mini" type="number" min="0" value="' + (s.price == null ? '' : s.price) + '" placeholder="미정" onchange="updateSkuField(' + i + ',\'price\',this.value)"></td>'
        + '<td><input class="mini" type="number" min="0" value="' + (p.mat == null ? '' : p.mat) + '" placeholder="내용물" onchange="updateSkuField(' + i + ',\'costMaterial\',this.value)"></td>'
        + '<td><input class="mini" type="number" min="0" value="' + (p.pk == null ? '' : p.pk) + '" placeholder="부자재" onchange="updateSkuField(' + i + ',\'costPackage\',this.value)"></td>'
        + '<td><b>' + (s.cost == null ? '미정' : won(s.cost)) + '</b></td>'
        + '<td>' + (s.stock == null ? '미확인' : Number(s.stock).toLocaleString()) + ' <button class="btn xs" onclick="goStock(' + i + ')">수정</button></td>'
        + '<td>' + (valid && s.price ? pct(100 * s.cost / s.price) : '—') + '</td>'
        + '<td class="' + (profit == null ? '' : profit >= 0 ? 'profitgood' : 'profitbad') + '"><b>' + (profit == null ? '미정' : won(profit)) + '</b></td>'
        + '<td><div class="inlinebtns"><button class="btn xs" onclick="cloneSku(' + i + ')">복제</button><button class="btn xs danger" onclick="removeSku(' + i + ')">삭제</button></div></td></tr>';
    }).join('');
  };

  var _addSku = addSku;
  addSku = function () {
    var form = document.getElementById('newSkuCostMaterial');
    if (!form) return _addSku();
    var get = function (k) { var el = document.getElementById(k); return el ? el.value.trim() : ''; };
    var name = get('newSkuName');
    var code = get('newSkuCode') || ('SKU-' + Date.now().toString(36).toUpperCase());
    if (!name) { alert('제품명을 입력하세요.'); return; }
    if (state.skus.some(function (x) { return x.skuCode.toLowerCase() === code.toLowerCase(); })) { alert('이미 존재하는 SKU 코드입니다.'); return; }
    var num = function (k) { var v = get(k); return v === '' ? null : numOf(v); };
    var p = num('newSkuPrice'), mat = num('newSkuCostMaterial'), pk = num('newSkuCostPackage'), stock = num('newSkuStock'), minStock = num('newSkuMin');
    if ([p, mat, pk, stock, minStock].some(function (n) { return n !== null && (!isFinite(n) || n < 0); })) { alert('가격·원가·재고·경고수량은 0 이상이어야 합니다.'); return; }
    var cost = (mat == null && pk == null) ? null : (mat || 0) + (pk || 0);
    state.skus.push({ name: name, skuCode: code, type: get('newSkuType'), channel: get('newSkuChannel'), price: p, cost: cost, costMaterial: mat, costPackage: pk, stock: stock, status: p == null ? '출시 예정' : '판매중', minStock: minStock == null ? 100 : minStock });
    persist(); render();
    ['newSkuName', 'newSkuCode', 'newSkuPrice', 'newSkuCostMaterial', 'newSkuCostPackage', 'newSkuStock'].forEach(function (k) { var el = document.getElementById(k); if (el) el.value = ''; });
    alert('새 SKU가 등록되었습니다.');
  };

  /* ── 새 SKU 폼: 제조원가 → 내용물/부자재 ───────────────── */
  function splitCostField() {
    var el = document.getElementById('newSkuCost');
    if (!el || !el.parentElement) return;
    var lbl = el.parentElement;
    lbl.insertAdjacentHTML('afterend',
      '<label class="field">내용물 원가 (원)<input type="number" id="newSkuCostMaterial" min="0" placeholder="예: 3500"/></label>'
      + '<label class="field">부자재 원가 (원)<input type="number" id="newSkuCostPackage" min="0" placeholder="예: 800"/></label>');
    lbl.innerHTML = '<span style="font-size:12px;color:#7b8aa3">원가 = 아래 내용물 + 부자재 자동 합산</span>';
  }

  /* ── 주간 자동 연동 패널 ───────────────────────────────── */
  var WEEK_LABELS = [['자사몰 일반', 'cafe_normal'], ['태원빠 공구', 'gonggu'], ['쿠팡', 'coupang'], ['스마트스토어', 'naver']];
  var weekOpen = true;

  function panelHtml() {
    return '<div class="section-title" style="margin-top:28px"><h2>주간 자동 연동 (월~일 · 실결제 기준)</h2>'
      + '<span>이번 주 월요일 00:00 ~ 지금까지 · 5분마다 자동 갱신</span></div>'
      + '<div class="panel" id="weekAutoPanel">'
      + ' <div class="row" style="justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap">'
      + '  <div><h3 id="weekAutoTitle">이번 주</h3><div class="miniNote" id="weekAutoRange">불러오는 중...</div></div>'
      + '  <div class="row" style="gap:8px"><button class="btn" onclick="weekAutoReload()">최신 원장 불러오기</button>'
      + '   <button class="btn primary" onclick="weekAutoSyncNow()">지금 3채널 동기화</button></div>'
      + ' </div>'
      + ' <div class="tablewrap" style="margin-top:12px"><table class="tb" style="width:100%"><thead><tr>'
      + '  <th>채널</th><th>실결제 매출</th><th>주문</th><th>수수료율</th><th>판매수수료</th><th>정산 예정</th><th>광고비 (직접 입력)</th><th>정산−광고</th><th>비중</th>'
      + ' </tr></thead><tbody id="weekAutoTable"></tbody></table></div>'
      + ' <div class="formgrid" style="margin-top:16px;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px">'
      + '  <label class="field">자사몰 수수료율 (%)<input type="number" step="0.1" min="0" id="fee_cafe_normal"></label>'
      + '  <label class="field">태원빠 공구 수수료율 (%)<input type="number" step="0.1" min="0" id="fee_gonggu"></label>'
      + '  <label class="field">쿠팡 수수료율 (%)<input type="number" step="0.1" min="0" id="fee_coupang"></label>'
      + '  <label class="field">스마트스토어 수수료율 (%)<input type="number" step="0.1" min="0" id="fee_naver"></label>'
      + '  <label class="field">네이버(수동 입력 행) (%)<input type="number" step="0.1" min="0" id="fee_legacy"></label>'
      + ' </div>'
      + ' <div class="row" style="gap:10px;align-items:flex-end;margin-top:6px;flex-wrap:wrap">'
      + '  <label class="field" style="max-width:220px">품절 알림 기준 (개 이하)<input type="number" min="0" id="stockThreshold"></label>'
      + '  <button class="btn primary" onclick="weekAutoSaveSettings()">수수료율·기준 저장</button>'
      + '  <span class="miniNote" id="weekAutoSaved"></span></div>'
      + ' <p class="chartcaption">매출 = 자사몰 실결제액 · 쿠팡·스마트스토어 결제금액 (취소·반품 제외). 판매수수료는 위 비율로 계산한 추정치이며, 실제 정산액은 채널 정산서 기준입니다. '
      + '광고비는 이 표에서 직접 넣으면 다음 자동 갱신에서도 지워지지 않습니다. 과거에 직접 입력한 주차는 자동 연동이 건드리지 않습니다.</p>'
      + '</div>';
  }

  function mountPanel() {
    if (document.getElementById('weekAutoPanel')) return;
    var anchor = document.getElementById('aggTable');
    if (!anchor) return;
    var panel = anchor.closest('.panel');
    if (!panel) return;
    panel.insertAdjacentHTML('afterend', panelHtml());
  }

  function weekAutoRows() {
    var ws = currentWeekStart();
    return (state.records || []).filter(function (r) { return r && r.autoSync && r.weekStart === ws; });
  }

  function currentWeekStart() {
    var now = new Date();
    var kst = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + 9 * 3600000);
    var dow = kst.getDay(); // 0=일
    var shift = (dow + 6) % 7; // 월=0
    var ws = new Date(kst.getTime() - shift * 86400000);
    return ws.getFullYear() + '-' + String(ws.getMonth() + 1).padStart(2, '0') + '-' + String(ws.getDate()).padStart(2, '0');
  }

  function labelOfWeek(ws) {
    var thu = new Date(Date.UTC(+ws.slice(0, 4), +ws.slice(5, 7) - 1, +ws.slice(8, 10) + 3));
    return (thu.getUTCMonth() + 1) + '월 ' + (Math.floor((thu.getUTCDate() - 1) / 7) + 1) + '주차';
  }

  function renderWeekAuto() {
    mountPanel();
    var ws = currentWeekStart();
    var rows = weekAutoRows();
    var byKey = {};
    rows.forEach(function (r) { byKey[r.channelKey] = r; });
    var feeMap = fees();
    var totalRev = 0, totalFee = 0, totalAd = 0, totalOrd = 0, totalQty = 0;
    rows.forEach(function (r) { totalRev += Number(r.revenue) || 0; totalFee += (Number(r.revenue) || 0) * (Number(r.feeRate) || 0) / 100; totalAd += Number(r.adSpend) || 0; totalOrd += Number(r.orders) || 0; totalQty += Number(r.units) || 0; });
    var title = document.getElementById('weekAutoTitle');
    if (title) title.textContent = labelOfWeek(ws) + ' · ' + ws + ' ~ ' + (rows[0] ? rows[0].weekEnd : '') + ' (진행 중)';
    var range = document.getElementById('weekAutoRange');
    if (range) {
      range.textContent = rows.length
        ? '자동 연동 행 ' + rows.length + '개 · 마지막 갱신 ' + (rows[0].updatedAt || '-') + ' · 수동 입력 주차는 그대로 보존됩니다.'
        : '아직 이번 주 자동 연동 자료가 없습니다. [지금 3채널 동기화]를 눌러 주세요.';
    }
    var body = document.getElementById('weekAutoTable');
    if (!body) return;
    var html = WEEK_LABELS.map(function (pair) {
      var name = pair[0], key = pair[1];
      var r = byKey[key];
      var rev = r ? Number(r.revenue) || 0 : 0;
      var rate = r ? (Number(r.feeRate) || 0) : feeMap[name];
      var fee = rev * rate / 100;
      var net = rev - fee;
      var ad = r ? Number(r.adSpend) || 0 : 0;
      var share = totalRev ? rev / totalRev * 100 : 0;
      return '<tr><td><b>' + name + '</b></td><td>' + won(rev) + '</td><td>' + (r ? (r.orders || 0) + '건' : '—') + '</td>'
        + '<td>' + rate.toFixed(1) + '%</td><td>' + won(fee) + '</td><td><b>' + won(net) + '</b></td>'
        + '<td><input class="mini" type="number" min="0" step="1000" style="width:120px" value="' + (r && r.adSpend ? r.adSpend : '') + '" placeholder="0" onchange="weekAutoAd(\'' + key + '\',this.value)"></td>'
        + '<td class="' + (net - ad >= 0 ? 'profitgood' : 'profitbad') + '"><b>' + won(net - ad) + '</b></td>'
        + '<td>' + share.toFixed(1) + '%</td></tr>';
    }).join('');
    html += '<tr class="total"><td>합계 (전체 채널)</td><td>' + won(totalRev) + '</td><td>' + totalOrd + '건</td><td>—</td><td>' + won(totalFee) + '</td><td>' + won(totalRev - totalFee) + '</td><td>' + won(totalAd) + '</td><td><b>' + won(totalRev - totalFee - totalAd) + '</b></td><td>100%</td></tr>';
    body.innerHTML = html;

    var set = function (id, v) { var el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };
    set('fee_cafe_normal', feeMap['자사몰 일반']);
    set('fee_gonggu', feeMap['태원빠 공구']);
    set('fee_coupang', feeMap['쿠팡']);
    set('fee_naver', feeMap['스마트스토어']);
    set('fee_legacy', feeMap['네이버']);
    set('stockThreshold', state.settings.stockAlertThreshold == null ? 30 : state.settings.stockAlertThreshold);
  }

  function readFee(id, fallback) {
    var el = document.getElementById(id);
    var v = el ? Number(el.value) : NaN;
    return isFinite(v) && v >= 0 ? v : fallback;
  }

  window.weekAutoSaveSettings = function () {
    dressAll(document);
    var f = fees();
    f['자사몰 일반'] = readFee('fee_cafe_normal', f['자사몰 일반']);
    f['태원빠 공구'] = readFee('fee_gonggu', f['태원빠 공구']);
    f['쿠팡'] = readFee('fee_coupang', f['쿠팡']);
    f['스마트스토어'] = readFee('fee_naver', f['스마트스토어']);
    f['네이버'] = readFee('fee_legacy', f['네이버']);
    state.settings.channelFees = f;
    var t = readFee('stockThreshold', 30);
    state.settings.stockAlertThreshold = t;
    (state.records || []).forEach(function (r) {
      if (!r || !r.autoSync) return;
      var rate = f[r.channel];
      if (rate == null) return;
      r.feeRate = rate;
      r.feeCost = Math.round((Number(r.revenue) || 0) * rate / 100);
      r.netSettlement = (Number(r.revenue) || 0) - r.feeCost;
    });
    persist(); render();
    var msg = document.getElementById('weekAutoSaved');
    if (msg) { msg.textContent = '저장했습니다. 5분 자동 갱신에도 이 값이 유지됩니다.'; setTimeout(function () { msg.textContent = ''; }, 4000); }
  };

  window.weekAutoAd = function (key, value) {
    var ws = currentWeekStart();
    var v = value === '' ? 0 : numOf(value);
    if (!isFinite(v) || v < 0) { alert('광고비는 0 이상의 숫자로 입력하세요.'); renderWeekAuto(); return; }
    var r = (state.records || []).filter(function (x) { return x && x.autoSync && x.weekStart === ws && x.channelKey === key; })[0];
    if (!r) {
      var name = (WEEK_LABELS.filter(function (p) { return p[1] === key; })[0] || ['기타'])[0];
      r = { id: Number(ws.replace(/-/g, '')) * 10 + WEEK_LABELS.map(function (p) { return p[1]; }).indexOf(key), period: labelOfWeek(ws), date: ws, weekStart: ws, weekEnd: ws, channel: name, channelKey: key, revenue: 0, orders: 0, units: 0, adSpend: 0, feeRate: feeRateOf(name), feeCost: 0, netSettlement: 0, daily: {}, basis: '실결제', autoSync: true, detailCost: false, updatedAt: '' };
      state.records.push(r);
    }
    r.adSpend = v;
    persist(); renderWeekAuto();
  };

  window.weekAutoReload = function () {
    if (window.parent) window.parent.postMessage({ moyre: 1, action: 'reload' }, '*');
  };
  window.weekAutoSyncNow = function () {
    if (window.parent) window.parent.postMessage({ moyre: 1, action: 'sync' }, '*');
  };

  /* ── 손익·비용·예측 v20 (대표·오너 전용) ───────────────── */
  var finPeriod = 'month';
  var _renderFinance = renderFinance;

  function finPad(n) { return String(n).padStart(2, '0'); }
  function finTodayKst() { var d = new Date(); return new Date(d.getTime() + d.getTimezoneOffset() * 60000 + 9 * 3600000); }
  function finMonthShift(ym, n) {
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7) + n;
    while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; }
    return y + '-' + finPad(m);
  }
  function weekMonth(ws) {
    var d = new Date(Date.UTC(+ws.slice(0, 4), +ws.slice(5, 7) - 1, +ws.slice(8, 10) + 3));
    return d.getUTCFullYear() + '-' + finPad(d.getUTCMonth() + 1);
  }
  function recMonth(r) {
    // 자동 연동 주차는 주차 이름(목요일)이 속한 달로 센다 (예: 11/30~12/06 → 12월)
    if (r && r.weekStart) return weekMonth(r.weekStart);
    if (r && r.date) { var t = aggParse(r.date); if (t) return t.y + '-' + finPad(t.m); }
    var a = aggDateOf(r);
    return a ? a.y + '-' + finPad(a.m) : '';
  }
  function finLabels() {
    var base = {};
    try { Object.keys(costLabels).forEach(function (k) { base[k] = costLabels[k]; }); } catch (e) { }
    var saved = state.costLabels || {};
    Object.keys(saved).forEach(function (k) { base[k] = saved[k]; });
    return base;
  }
  function finRows() {
    var now = finTodayKst();
    var ym = now.getFullYear() + '-' + finPad(now.getMonth() + 1);
    var recs = state.records || [];
    if (finPeriod === 'prev') { ym = finMonthShift(ym, -1); recs = recs.filter(function (r) { return recMonth(r) === ym; }); }
    else if (finPeriod === 'week') { var ws = currentWeekStart(); recs = recs.filter(function (r) { return (r.weekStart || r.date || '') >= ws; }); }
    else { recs = recs.filter(function (r) { return recMonth(r) === ym; }); }
    return { rows: recs, ym: ym };
  }
  function finCalc() {
    var pack = finRows(), rows = pack.rows;
    var rev = 0, fee = 0, goods = 0, ship = 0, ads = 0, orders = 0, est = 0;
    var byChannel = {};
    rows.forEach(function (r) {
      var v = Number(r.revenue) || 0, chan = r.channel || '기타';
      var rate = r.autoSync ? (Number(r.feeRate) || feeRateOf(chan)) : feeRateOf(chan);
      var f = v * rate / 100;
      var g = r.detailCost ? (Number(r.goodsCost) || 0) : calculate(v, 0, chan).goods;
      var s = r.detailCost ? (Number(r.shippingCost) || 0) : (Number(r.orders) || 0) * (Number(state.settings.shippingCost) || 0);
      if (!r.detailCost) est++;
      rev += v; fee += f; goods += g; ship += s; ads += Number(r.adSpend) || 0; orders += Number(r.orders) || 0;
      var c = byChannel[chan] || (byChannel[chan] = { revenue: 0, fee: 0, orders: 0 });
      c.revenue += v; c.fee += f; c.orders += Number(r.orders) || 0;
    });
    var fixed = fixedCost();
    var contribution = rev - fee - goods - ship - ads;
    var cm0 = rev > 0 ? (rev - fee - goods - ship) / rev : 0;
    var op = contribution - fixed;
    return { pack: pack, rev: rev, fee: fee, goods: goods, ship: ship, ads: ads, orders: orders, fixed: fixed, contribution: contribution, cm: rev ? contribution / rev : 0, cm0: cm0, op: op, est: est, byChannel: byChannel, aov: orders ? rev / orders : 0 };
  }
  function finRow(label, value, cls, note) {
    return '<div class="row" style="justify-content:space-between;border-bottom:1px solid var(--line);padding:11px 0"><span class="' + (cls || 'muted') + '">' + label + (note ? ' <small class="miniNote">' + note + '</small>' : '') + '</span><b>' + value + '</b></div>';
  }
  function buildFinanceShell() {
    var sec = document.getElementById('finance');
    if (!sec || sec.getAttribute('data-v20') === '1') return;
    sec.setAttribute('data-v20', '1');
    sec.innerHTML = '<div class="section-title"><h2>손익·비용·예측</h2><span>대표 · 오너(태원) 전용 · 월 기준</span></div>'
      + '<div class="row" style="gap:8px;margin-bottom:14px" id="finPeriodBar">'
      + ' <button class="btn" data-fin="month" onclick="finSetPeriod(\'month\')">이번 달</button>'
      + ' <button class="btn" data-fin="prev" onclick="finSetPeriod(\'prev\')">지난 달</button>'
      + ' <button class="btn" data-fin="week" onclick="finSetPeriod(\'week\')">이번 주</button>'
      + ' <span class="miniNote" id="finPeriodNote" style="margin-left:8px"></span></div>'
      + '<div class="grid cols">'
      + ' <div class="panel"><h3>단계별 손익 (실결제 기준)</h3><div class="miniNote">매출 → 변동비 → 공헌이익 → 고정비 → 영업이익</div><div id="finPnl"></div></div>'
      + ' <div class="panel"><h3>매출 목표 · 광고 역산</h3><div class="fields">'
      + '  <label class="field">목표 월 매출 (원)<input id="finGoal" onchange="finSave(\'monthlyGoal\',this.value)"></label>'
      + '  <label class="field">목표 영업이익 (원)<input id="finTargetOp" onchange="finSave(\'targetOp\',this.value)"></label>'
      + '  <label class="field">목표 ROAS (배)<input id="finRoas" type="number" step="0.1" min="0" onchange="finSave(\'targetRoas\',this.value)"></label>'
      + '  <label class="field">예상 광고비율 (%)<input id="finAdRate" type="number" step="0.1" min="0" onchange="finSave(\'adRate\',this.value)"></label>'
      + '  <label class="field">예상 세율 (%)<input id="finTax" type="number" step="0.1" min="0" onchange="finSave(\'taxRate\',this.value)"></label>'
      + '  <label class="field">건당 택배·작업비 (원)<input id="finShip" onchange="finSave(\'shippingCost\',this.value)"></label>'
      + ' </div><div id="finSim" style="margin-top:14px"></div></div>'
      + '</div>'
      + '<div class="panel" style="margin-top:14px"><div class="row" style="justify-content:space-between;align-items:center"><h3 style="margin:0">월 고정비 상세</h3><button class="btn" onclick="finAddCost()">+ 항목 추가</button></div><div id="finFixed" style="margin-top:10px"></div></div>'
      + '<div class="panel" style="margin-top:14px"><h3>손익분기점(BEP) · 목표 역산</h3><div id="finBep"></div></div>';
  }

  /* ── 월별 목표 달성률 (월별 목표·데일리 리마인드 탭) ─────────── */
  var goalSelMonth = '';
  function goalCurMonth() { var d = finTodayKst(); return d.getFullYear() + '-' + finPad(d.getMonth() + 1); }
  function goalYm(v) {
    var m = String(v || '').trim().replace(/\./g, '-').replace(/\s/g, '');
    if (/^\d{4}-\d{1,2}$/.test(m)) { var p = m.split('-'); m = p[0] + '-' + finPad(+p[1]); }
    return /^\d{4}-\d{2}$/.test(m) ? m : '';
  }
  function goalMonths() {
    var out = [];
    (state.roadmap || []).forEach(function (r) {
      var m = goalYm(r && r[0]);
      if (m && out.indexOf(m) < 0) out.push(m);
    });
    var cur = goalCurMonth();
    if (out.indexOf(cur) < 0) out.push(cur);
    out.sort();
    return out;
  }
  function goalOf(ym) {
    var hit = null;
    (state.roadmap || []).forEach(function (r) { if (!hit && r && goalYm(r[0]) === ym) hit = r; });
    var v = hit ? Number(hit[1]) : 0;
    if (isFinite(v) && v > 0) return { goal: v, fromRoadmap: true };
    return { goal: Number(state.settings && state.settings.monthlyGoal) || 0, fromRoadmap: false };
  }
  function goalRev(ym) {
    return (state.records || []).filter(function (r) { return recMonth(r) === ym; })
      .reduce(function (a, r) { return a + (Number(r.revenue) || 0); }, 0);
  }
  function goalShell() {
    var sec = document.getElementById('planning');
    if (!sec || sec.getAttribute('data-goal') === '1') return;
    sec.setAttribute('data-goal', '1');
    var p = document.createElement('div');
    p.className = 'panel';
    p.id = 'goalPanel';
    p.style.marginBottom = '14px';
    p.innerHTML = '<div class="row" style="justify-content:space-between;align-items:flex-end;gap:10px">'
      + '<div><h3 style="margin:0">월별 목표 달성률</h3><div class="miniNote">그 달 누적 실적(자동 연동 주차 포함) ÷ 그 달 목표 매출</div></div>'
      + '<label class="field" style="max-width:180px">기준 월<select id="goalMonthSel" onchange="goalMonthSet(this.value)"></select></label></div>'
      + '<div id="goalBody"></div>';
    sec.insertBefore(p, sec.firstChild);
  }
  function goalCard(label, value, color, note) {
    return '<div style="border:1px solid var(--line);border-radius:12px;padding:14px 16px">'
      + '<div class="miniNote" style="font-size:12.5px">' + label + '</div>'
      + '<div style="font-size:23px;font-weight:800;margin-top:7px;letter-spacing:-.5px;' + (color ? 'color:' + color : '') + '">' + value + '</div>'
      + (note ? '<div class="miniNote" style="margin-top:5px">' + note + '</div>' : '')
      + '</div>';
  }
  function renderPlanningGoal() {
    goalShell();
    var box = document.getElementById('goalBody');
    if (!box) return;
    var months = goalMonths();
    if (!goalSelMonth || months.indexOf(goalSelMonth) < 0) goalSelMonth = months.indexOf(goalCurMonth()) >= 0 ? goalCurMonth() : months[months.length - 1];
    var sel = document.getElementById('goalMonthSel');
    if (sel) {
      var key = months.join(',');
      if (sel.getAttribute('data-months') !== key) {
        sel.innerHTML = months.map(function (m) { return '<option value="' + m + '">' + m + '</option>'; }).join('');
        sel.setAttribute('data-months', key);
      }
      if (document.activeElement !== sel && sel.value !== goalSelMonth) sel.value = goalSelMonth;
    }
    var ym = goalSelMonth, rev = goalRev(ym), g = goalOf(ym), goal = g.goal;
    var rate = goal > 0 ? rev / goal * 100 : 0;
    var left = goal - rev;
    var done = goal > 0 && rev >= goal;
    var barW = goal > 0 ? Math.max(0, Math.min(100, rate)) : 0;
    box.innerHTML =
      '<div class="row" style="justify-content:space-between;align-items:baseline;gap:10px;margin-top:16px">'
      + '<div><span class="pill">' + ym + '</span> <b style="font-size:36px;letter-spacing:-1.5px;' + (done ? 'color:#0b986c' : '') + '">' + (goal > 0 ? rate.toFixed(1) + '%' : '—') + '</b> <span class="muted" style="font-size:14px">목표 달성률</span></div>'
      + '<div class="muted" style="font-size:14px">' + (goal > 0 ? '목표 ' + won(goal) + ' 중 ' + won(rev) : '이 달 목표 매출이 설정되지 않았습니다') + '</div></div>'
      + '<div style="height:18px;background:#eef2f8;border-radius:999px;overflow:hidden;margin-top:12px">'
      + '<div style="height:100%;width:' + barW.toFixed(1) + '%;background:' + (done ? 'linear-gradient(90deg,#0b986c,#12b981)' : 'linear-gradient(90deg,#425be8,#7b93ff)') + ';border-radius:999px;transition:width .3s"></div></div>'
      + '<div class="row" style="justify-content:space-between;margin-top:6px"><span class="miniNote">0원</span><span class="miniNote">' + (goal > 0 ? won(goal) : '목표 미설정') + '</span></div>'
      + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-top:14px">'
      + goalCard('현재 누적 매출', won(rev), '', ym + ' 실적 합계')
      + goalCard('목표 매출', goal > 0 ? won(goal) : '미설정', '', g.fromRoadmap ? '로드맵 ' + ym + ' 목표' : '설정 · 월 매출목표')
      + goalCard(left > 0 ? '목표까지 남은 금액' : '목표 초과 달성', goal > 0 ? (left > 0 ? won(left) : '+' + won(-left)) : '—', left > 0 ? '' : '#0b986c', goal > 0 ? '달성률 ' + rate.toFixed(1) + '%' : '')
      + '</div>';
  }
  window.goalMonthSet = function (v) { if (!v) return; goalSelMonth = v; renderPlanningGoal(); };

  function renderFinanceV20() {
    buildFinanceShell();
    var d = finCalc();
    Array.prototype.forEach.call(document.querySelectorAll('#finPeriodBar button'), function (b) { b.classList.toggle('primary', b.getAttribute('data-fin') === finPeriod); });
    var note = document.getElementById('finPeriodNote');
    if (note) note.textContent = (finPeriod === 'week' ? '이번 주(월~오늘)' : d.pack.ym) + ' · 실적 ' + d.pack.rows.length + '건 · 자동연동 ' + d.pack.rows.filter(function (r) { return r.autoSync; }).length + '건';

    var pnl = document.getElementById('finPnl');
    if (pnl) {
      pnl.innerHTML =
        finRow('매출 (실결제·합산)', won(d.rev), '', d.orders + '건')
        + Object.keys(d.byChannel).sort(function (a, b) { return d.byChannel[b].revenue - d.byChannel[a].revenue; }).map(function (c) {
          return '<div class="row" style="justify-content:space-between;padding:4px 0 4px 14px;color:#5d6d86;font-size:13.5px"><span>· ' + esc(c) + '</span><span>' + won(d.byChannel[c].revenue) + ' <small>(' + (d.rev ? (d.byChannel[c].revenue / d.rev * 100).toFixed(1) : 0) + '%)</small></span></div>';
        }).join('')
        + finRow('① 판매수수료', '-' + won(d.fee), 'muted', '채널별 설정 비율')
        + finRow('② 제품 원가', '-' + won(d.goods), 'muted', d.est ? 'SKU 내용물+부자재 추정 ' + d.est + '건' : '실제 원가')
        + finRow('③ 물류·택배비', '-' + won(d.ship), 'muted', '건당 ' + won(state.settings.shippingCost))
        + finRow('④ 광고비', '-' + won(d.ads), 'muted', d.rev ? '매출의 ' + (d.ads / d.rev * 100).toFixed(1) + '%' : '')
        + '<div class="row" style="justify-content:space-between;border-bottom:2px solid var(--line);padding:12px 0"><span class="green"><b>공헌이익</b></span><b class="green">' + won(d.contribution) + ' <small>(' + (d.cm * 100).toFixed(1) + '%)</small></b></div>'
        + finRow('월 고정비', '-' + won(d.fixed), 'muted', Object.keys(state.costs || {}).length + '개 항목')
        + '<div class="row" style="justify-content:space-between;padding:14px 0"><span><b>영업이익</b></span><b class="' + (d.op >= 0 ? 'green' : 'red') + '">' + won(d.op) + ' <small>(' + (d.rev ? (d.op / d.rev * 100).toFixed(1) : '0.0') + '%)</small></b></div>';
    }
    renderFinSim(d);
    renderFinFixed(d);
    renderFinBep(d);
  }

  function renderFinSim(d) {
    var box = document.getElementById('finSim');
    if (!box) return;
    var s = state.settings;
    var setV = function (id, v) { var el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };
    setV('finGoal', comma(s.monthlyGoal || 0));
    setV('finTargetOp', comma(s.targetOp || 0));
    setV('finRoas', s.targetRoas == null ? 4 : s.targetRoas);
    setV('finAdRate', s.adRate == null ? 18 : s.adRate);
    setV('finTax', s.taxRate == null ? 20 : s.taxRate);
    setV('finShip', comma(s.shippingCost || 0));

    var goal = numOf(s.monthlyGoal);
    var roas = Number(s.targetRoas) > 0 ? Number(s.targetRoas) : 4;
    var taxRate = Number(s.taxRate) >= 0 ? Number(s.taxRate) : 20;
    var cm0 = d.cm0;
    var adsByRoas = goal / roas;
    var opAtGoal = goal * cm0 - adsByRoas - d.fixed;
    var netAtGoal = opAtGoal > 0 ? opAtGoal * (1 - taxRate / 100) : opAtGoal;
    var shareA = netAtGoal * 0.51, shareB = netAtGoal * 0.49;
    var goalOrders = d.aov ? goal / d.aov : 0;
    box.innerHTML =
      '<div class="row" style="justify-content:space-between;padding:8px 0"><span class="muted">목표 매출</span><b>' + won(goal) + '</b></div>'
      + '<div class="row" style="justify-content:space-between;padding:8px 0"><span class="muted">ROAS ' + roas + '배 기준 광고비</span><b>' + won(adsByRoas) + '</b></div>'
      + '<div class="row" style="justify-content:space-between;padding:8px 0"><span class="muted">예상 영업이익</span><b class="' + (opAtGoal >= 0 ? 'green' : 'red') + '">' + won(opAtGoal) + '</b></div>'
      + '<div class="row" style="justify-content:space-between;padding:8px 0"><span class="muted">세율 ' + taxRate + '% 적용 후 순이익</span><b>' + won(netAtGoal) + '</b></div>'
      + '<div class="row" style="justify-content:space-between;padding:8px 0"><span class="muted">대표 51% · 태원 49% 참고 배분</span><b>' + won(shareA) + ' / ' + won(shareB) + '</b></div>'
      + '<div class="row" style="justify-content:space-between;padding:8px 0"><span class="muted">일 필요 매출 · 주문</span><b>' + won(goal / 30) + ' · ' + Math.ceil(goalOrders / 30) + '건</b></div>'
      + '<p class="chartcaption">광고 후 공헌이익률 ' + (cm0 * 100).toFixed(1) + '% (광고비 제외) · 객단가 ' + won(d.aov) + '. 지분 배분은 세후 이익 기준 참고치이며 배당·급여·세무 처리는 별도입니다.</p>';
  }

  function renderFinFixed(d) {
    var box = document.getElementById('finFixed');
    if (!box) return;
    var labels = finLabels();
    var keys = Object.keys(state.costs || {});
    var html = keys.map(function (k) {
      return '<div class="row" style="gap:10px;align-items:center;border-bottom:1px solid var(--line);padding:7px 0">'
        + '<span style="flex:1;min-width:140px">' + esc(labels[k] || k) + '</span>'
        + '<input class="mini" style="width:150px" value="' + comma(state.costs[k]) + '" data-fmt="1" onchange="finSetCost(\'' + k + '\',this.value)">'
        + '<button class="btn xs danger" onclick="finDelCost(\'' + k + '\')">삭제</button></div>';
    }).join('');
    html += '<div class="row" style="justify-content:space-between;padding:12px 0"><b>월 고정비 합계</b><b>' + won(fixedCost()) + '</b></div>';
    if (d && d.rev) html += '<p class="chartcaption">이번 기간 매출 대비 고정비 ' + (d.fixed / d.rev * 100).toFixed(1) + '% · 고정비 회수에 필요한 월 매출은 위 BEP 참조.</p>';
    box.innerHTML = html;
  }

  function renderFinBep(d) {
    var box = document.getElementById('finBep');
    if (!box) return;
    var cm0 = d.cm0, fixed = d.fixed, aov = d.aov;
    var s = state.settings;
    var roas = Number(s.targetRoas) > 0 ? Number(s.targetRoas) : 4;
    var bep = cm0 > 0 ? fixed / cm0 : 0;               // 광고 제외 기준 월 매출
    var bepAd = bep / roas;                            // 그 매출을 만들 때 필요한 광고비(ROAS 가정)
    var bepWithAd = cm0 - 1 / roas > 0 ? fixed / (cm0 - 1 / roas) : 0;
    var perDay = bepWithAd / 30;
    var orders = aov ? perDay / aov : 0;
    var targetOp = numOf(s.targetOp);
    var needRev = (cm0 - 1 / roas) > 0 ? (fixed + targetOp) / (cm0 - 1 / roas) : 0;
    box.innerHTML =
      '<div class="grid cols" style="gap:14px">'
      + '<div><div class="metric" style="box-shadow:none;border:1px solid var(--line)"><div class="label">손익분기 월 매출 (광고 포함)</div><div class="value">' + won(bepWithAd) + '</div><div class="sub">광고 전 기준 ' + won(bep) + ' · ROAS ' + roas + '배 가정</div></div></div>'
      + '<div><div class="metric" style="box-shadow:none;border:1px solid var(--line)"><div class="label">BEP 일 매출 · 주문</div><div class="value">' + won(perDay) + '</div><div class="sub">일 ' + (orders ? Math.ceil(orders) : 0) + '건 (객단가 ' + won(aov) + ')</div></div></div>'
      + '</div>'
      + '<div class="row" style="justify-content:space-between;padding:10px 0;border-top:1px solid var(--line);margin-top:10px"><span class="muted">목표 영업이익 ' + won(targetOp) + ' 달성 필요 월 매출</span><b>' + (needRev ? won(needRev) : '계산 불가') + '</b></div>'
      + '<div class="row" style="justify-content:space-between;padding:6px 0"><span class="muted">그 때 필요 광고비 (ROAS ' + roas + '배)</span><b>' + (needRev ? won(needRev / roas) : '-') + '</b></div>'
      + '<p class="chartcaption">공헌이익률은 이 기간 실적 기준(광고비 제외 ' + (cm0 * 100).toFixed(1) + '%)입니다. 광고비가 늘면 광고 후 공헌이익률이 낮아져 BEP 매출이 커집니다.</p>';
  }

  window.finSetPeriod = function (p) { finPeriod = p; try { dressAll(document.getElementById('finance')); } catch (e) { } renderFinanceV20(); };
  window.finSave = function (k, v) {
    var el = document.activeElement;
    if (['monthlyGoal', 'shippingCost', 'targetOp'].indexOf(k) >= 0) v = numOf(v);
    else v = Number(String(v).replace(/[^0-9.]/g, ''));
    if (!isFinite(v) || v < 0) { alert('0 이상의 숫자를 입력하세요.'); renderFinanceV20(); return; }
    state.settings[k] = v;
    persist(); renderFinanceV20(); renderDashboard();
  };
  window.finSetCost = function (k, v) {
    var n = numOf(v);
    state.costs[k] = n; persist(); renderFinanceV20(); renderDashboard();
  };
  window.finDelCost = function (k) {
    var labels = finLabels();
    if (!confirm('「' + (labels[k] || k) + '」 항목을 삭제할까요? (월 고정비 합계에서 빠집니다)')) return;
    delete state.costs[k];
    if (state.costLabels) delete state.costLabels[k];
    persist(); renderFinanceV20(); renderDashboard();
  };
  window.finAddCost = function () {
    var name = prompt('추가할 고정비 항목 이름 (예: 서버·툴, 차량유지비)');
    if (!name) return;
    var k = 'c' + Date.now().toString(36);
    state.costs[k] = 0;
    if (!state.costLabels) state.costLabels = {};
    state.costLabels[k] = String(name).slice(0, 40);
    persist(); renderFinanceV20(); renderDashboard();
  };

  renderFinance = function () { renderFinanceV20(); };

  /* ── 상단 안내문·탭 딥링크 ─────────────────────────────── */
  function refreshNotice() {
    var el = document.getElementById('dataNotice');
    if (!el) return;
    var rows = weekAutoRows();
    if (!rows.length) return;
    var rev = rows.reduce(function (a, r) { return a + (Number(r.revenue) || 0); }, 0);
    var lbl = labelOfWeek(currentWeekStart());
    el.innerHTML = '<b>' + lbl + '</b> 자동 연동 중입니다 (월요일~지금, 실결제 기준 · 5분마다 갱신). '
      + '이번 주 4채널 합산 <b>' + won(rev) + '</b> · 과거에 직접 입력한 주차는 그대로 보존됩니다.';
  }

  window.addEventListener('message', function (e) {
    if (!e || !e.data || e.data.moyre !== 1) return;
    if (e.data.action === 'tab' && e.data.tab) { try { openTab(String(e.data.tab)); } catch (err) { } }
  });

  /* ── render 후크 ───────────────────────────────────────── */
  var _render = render;
  render = function () {
    _render();
    try { if (document.getElementById('finance') && document.getElementById('finance').classList.contains('active')) renderFinanceV20(); } catch (e) { }
    try { dressAll(document); } catch (e) { }
    try { renderWeekAuto(); } catch (e) { console.warn('weekAuto', e); }
    try { refreshNotice(); } catch (e) { }
    try { renderPlanningGoal(); } catch (e) { console.warn('goalPanel', e); }
    try { dressAll(document); } catch (e) { }
  };

  /* ── 시작 ─────────────────────────────────────────────── */
  function boot() {
    try { splitCostField(); } catch (e) { }
    try { mountPanel(); renderWeekAuto(); } catch (e) { }
    try { dressAll(document); } catch (e) { }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
