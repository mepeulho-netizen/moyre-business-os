/* ── MOYRE Dashboard v25 add-on ─────────────────────────────────────────────
 *  1) SKU 원가를 내용물/부자재로 분리(총 원가는 기존 계산에 그대로 사용)
 *  2) 주간(월~일) 자동 연동 원장 패널: 채널별 실결제·수수료·정산·광고비
 *  3) 채널별 판매수수료율 / 품절 알림 기준 편집
 *  4) 매출·광고 실적 탭: 주차 그룹(요약+펼침) · 월/채널 필터 · 구간 합계 카드
 *     · 채널 확장(자사몰 일반·태원빠 공구·스마트스토어·쿠팡·기타)
 *     · 광고비 인라인 수정(콤마) · ROAS·광고비율·추정 공헌이익 즉시 재계산
 *  5) 월별 목표 달성률: 아래 '매출 목표 로드맵'의 해당 월 목표를 그대로 사용(수정 불가)
 *  6) 로드맵 표의 '월 목표 매출'도 읽기 전용 고정 텍스트(핵심 과제만 수정 가능)
 *  7) 건당 물류·택배비 2,340원(택배 1,900 + 박스 140 + 포장 300) — 저장된 2,050원은 1회 자동 교체
 *  기존 코드는 건드리지 않고 필요한 함수만 덮어쓴다.
 * ------------------------------------------------------------------------- */
(function () {
  'use strict';
  if (window.__moyreV20) return;
  window.__moyreV20 = true;

  /* ── 채널 수수료 ───────────────────────────────────────── */
  var FEE_DEFAULT = { '자사몰 일반': 3.03, '태원빠 공구': 3.03, '쿠팡': 9.8, '스마트스토어': 2.57, '네이버': 2.57, '기타': 0 };
  var FEE_VERSION = 'measured-2026-12';
  function fees() {
    var s = (state.settings && state.settings.channelFees) || {};
    var out = {};
    Object.keys(FEE_DEFAULT).forEach(function (k) { var v = Number(s[k]); out[k] = isFinite(v) && v >= 0 ? v : FEE_DEFAULT[k]; });
    return out;
  }
  function feeRateOf(channel) { var f = fees(), v = Number(f[channel]); return isFinite(v) ? v : 0; }

  /* ── 실측 수수료율 적용(1회) ───────────────────────────────
   *  저장된 요율이 구 추정치(3.0 / 5.5 / 10.8)면 실측치(3.03 / 2.57 / 9.8)로 교체하고,
   *  자동 연동 레코드의 feeRate · feeCost · netSettlement 도 같이 재계산한다.
   * ------------------------------------------------------------ */
  var salesInited = false;
  function migrateFees() {
    if (!state.settings || !salesInited) return false;   // 클라우드 원장을 받기 전에는 저장하지 않는다(빈 원장 저장 방지)
    var changed = false;
    if (state.settings.feeVersion !== FEE_VERSION) {
      var f = {};
      Object.keys(FEE_DEFAULT).forEach(function (k) { f[k] = FEE_DEFAULT[k]; });
      state.settings.channelFees = f;
      state.settings.feeVersion = FEE_VERSION;
      changed = true;
    }
    var ff = fees();
    (state.records || []).forEach(function (r) {
      if (!r || !r.autoSync) return;
      var rate = Number(ff[r.channel]);
      if (!isFinite(rate)) rate = feeRateOf(r.channel);
      var rev = Number(r.revenue) || 0;
      var fc = Math.round(rev * rate / 100);
      var net = rev - fc;
      if (Number(r.feeRate) !== rate) { r.feeRate = rate; changed = true; }
      if (Number(r.feeCost) !== fc) { r.feeCost = fc; changed = true; }
      if (Number(r.netSettlement) !== net) { r.netSettlement = net; changed = true; }
    });
    if (changed) { try { persist(); } catch (e) { } }
    return changed;
  }

  /* ── 건당 물류·택배비 실측치 적용(1회) ────────────────────
   *  택배 1,900 + 박스 140 + 포장 300 = 2,340원.
   *  저장된 값이 구 기본값(2,050 / 2,120)이면 2,340으로 바꾸고,
   *  사용자가 직접 넣은 다른 값은 그대로 둔다(1회만 검사).
   * ------------------------------------------------------------ */
  var SHIP_PER_ORDER = 2340;
  var SHIP_VERSION = 'measured-2026-12-04';
  function migrateShipping() {
    if (!state.settings || !salesInited) return false;   // 클라우드 원장을 받기 전에는 저장하지 않는다(빈 원장 저장 방지)
    var s = state.settings, v = Number(s.shippingCost), changed = false;
    if (s.shipVersion !== SHIP_VERSION) {
      if (!isFinite(v) || v === 0 || v === 2050 || v === 2120) { s.shippingCost = SHIP_PER_ORDER; changed = true; }
      s.shipVersion = SHIP_VERSION;
      changed = true;
    }
    if (changed) { try { persist(); } catch (e) { } }
    return changed;
  }
  function shipPerOrder() { var v = Number(state.settings && state.settings.shippingCost); return isFinite(v) && v >= 0 ? v : SHIP_PER_ORDER; }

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
  var MONEY_SELECTORS = ['#costFields input', '#roadmapTable input[type="number"]', '#skuTable input[type="number"]', '#weekAutoTable input[type="number"]', '#salesGroups .saleAd'];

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
    state.settings.feeVersion = FEE_VERSION;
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
      r = { id: Number(ws.replace(/-/g, '')) * 10 + WEEK_LABELS.map(function (p) { return p[1]; }).indexOf(key), period: labelOfWeek(ws), date: (weekThuDate(ws) ? weekThuDate(ws).y + '-' + finPad(weekThuDate(ws).m) + '-' + finPad(weekThuDate(ws).d) : ws), weekStart: ws, weekEnd: ws, channel: name, channelKey: key, revenue: 0, orders: 0, units: 0, adSpend: 0, feeRate: feeRateOf(name), feeCost: 0, netSettlement: 0, daily: {}, basis: '실결제', autoSync: true, detailCost: false, updatedAt: '' };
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
      var s = r.detailCost ? (Number(r.shippingCost) || 0) : (Number(r.orders) || 0) * shipPerOrder();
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
  // 목표 매출은 아래 '매출 목표 로드맵' 표의 해당 월 목표를 그대로 쓴다(화면에서 수정 불가).
  function goalOf(ym) {
    var goal = 0, fromRoadmap = false, label = '';
    (state.roadmap || []).forEach(function (r) {
      if (fromRoadmap) return;
      if (goalYm(r && r[0]) === ym) { goal = Number(r[1]) || 0; fromRoadmap = true; label = String((r && r[0]) || ''); }
    });
    return { goal: goal, fromRoadmap: fromRoadmap, label: label, fixed: true, ym: ym };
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
      + '<div><h3 style="margin:0">월별 목표 달성률</h3><div class="miniNote">그 달 누적 실적(자동 연동 주차 포함) ÷ 아래 로드맵의 해당 월 목표 매출</div></div>'
      + '<span class="tag" style="font-size:11px;padding:7px 10px">로드맵 월 목표 기준 · 수정 불가</span>'
      + '<label class="field" style="max-width:180px">기준 월<select id="goalMonthSel" onchange="goalMonthSet(this.value)"></select></label></div></div>'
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
      + '<div class="muted" style="font-size:14px">' + (goal > 0 ? '목표 ' + won(goal) + ' 중 ' + won(rev) : '아래 로드맵에 이 달 목표가 없습니다') + '</div></div>'
      + '<div style="height:18px;background:#eef2f8;border-radius:999px;overflow:hidden;margin-top:12px">'
      + '<div style="height:100%;width:' + barW.toFixed(1) + '%;background:' + (done ? 'linear-gradient(90deg,#0b986c,#12b981)' : 'linear-gradient(90deg,#425be8,#7b93ff)') + ';border-radius:999px;transition:width .3s"></div></div>'
      + '<div class="row" style="justify-content:space-between;margin-top:6px"><span class="miniNote">0원</span><span class="miniNote">' + (goal > 0 ? won(goal) : '목표 미등록') + '</span></div>'
      + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-top:14px">'
      + goalCard('현재 누적 매출', won(rev), '', ym + ' 실적 합계')
      + goalCard('목표 매출', goal > 0 ? won(goal) : '미등록', '', g.fromRoadmap ? '로드맵 ' + (g.label || ym) + ' 목표 · 수정 불가' : '로드맵에 목표 없음')
      + goalCard(left > 0 ? '목표까지 남은 금액' : '목표 초과 달성', goal > 0 ? (left > 0 ? won(left) : '+' + won(-left)) : '—', left > 0 ? '' : '#0b986c', goal > 0 ? '달성률 ' + rate.toFixed(1) + '%' : '')
      + '</div>';
  }
  window.goalMonthSet = function (v) { if (!v) return; goalSelMonth = v; renderPlanningGoal(); };

  /* ── 로드맵 표: '월 목표 매출'은 로드맵 값 그대로 고정(읽기 전용) ──
   *  기존 표는 목표를 <input>으로 수정할 수 있었는데, 목표 달성률이 이 표를
   *  기준으로 계산되므로 숫자가 바뀌면 안 된다. 핵심 과제만 수정 가능하게 둔다.
   * ------------------------------------------------------------- */
  function roadmapGoalCell(goal) {
    return '<span style="display:inline-flex;align-items:center;gap:7px">'
      + '<b style="font-size:14px;letter-spacing:-.2px">' + won(goal) + '</b>'
      + '<span class="miniNote" style="font-size:11px;border:1px solid var(--line);border-radius:999px;padding:2px 8px;white-space:nowrap">고정</span></span>';
  }
  function renderRoadmapLocked() {
    var tb = document.getElementById('roadmapTable');
    if (!tb) return;
    var rows = state.roadmap || [];
    tb.innerHTML = rows.map(function (r, i) {
      var g = Number(r[1]) || 0;
      return '<tr><td>' + esc(r[0]) + '</td>'
        + '<td>' + roadmapGoalCell(g) + '</td>'
        + '<td>' + won(g / 30) + '</td>'
        + '<td><input value="' + esc(r[2] || '') + '" style="width:min(360px,100%);padding:8px;border:1px solid #dfe5ed;border-radius:8px" onchange="updateRoadmapTask(' + i + ',this.value)"></td></tr>';
    }).join('');
    var panel = tb.parentNode && tb.parentNode.parentNode;
    var note = document.getElementById('roadmapLockNote');
    if (panel && !note) {
      note = document.createElement('p');
      note.id = 'roadmapLockNote';
      note.className = 'chartcaption';
      note.style.margin = '10px 0 0';
      note.innerHTML = '월 목표 매출은 로드맵 기준으로 <b>고정</b>입니다(수정 불가). 위 달성률은 이 표의 해당 월 목표로 계산됩니다. 새 달은 목표 금액까지 함께 입력해 추가하세요.';
      panel.appendChild(note);
    }
  }
  // 기본 renderPlanning(로드맵 표 + 리마인더)을 그대로 실행한 뒤 목표 칸만 고정 표시로 바꾼다.
  var _roadmapRenderBase = window.renderPlanning;
  if (typeof _roadmapRenderBase === 'function') {
    window.renderPlanning = function () {
      _roadmapRenderBase.apply(this, arguments);
      try { renderRoadmapLocked(); } catch (e) { console.warn('roadmapLock', e); }
    };
  }
  // 혹시 남아 있는 onchange 호출도 막는다.
  window.updateRoadmap = function () { };
  // 새 달 추가: 목표 매출은 나중에 고칠 수 없으므로 추가할 때 같이 받는다.
  window.addRoadmapMonth = function () {
    var m = prompt('추가할 목표 월 (예: 2027.05)');
    if (!m) return;
    m = String(m).trim();
    if (!/^20\d\d\.(0[1-9]|1[0-2])$/.test(m)) return alert('2027.05 형식으로 입력하세요.');
    if ((state.roadmap || []).some(function (r) { return r[0] === m; })) return alert('이미 등록된 월입니다.');
    var g = prompt(m + ' 월 목표 매출 (원)\n한 번 정하면 화면에서 바꿀 수 없습니다.', '');
    if (g === null) return;
    var n = numOf(g);
    if (!(n > 0)) return alert('0보다 큰 숫자를 입력하세요.');
    if (!Array.isArray(state.roadmap)) state.roadmap = [];
    state.roadmap.push([m, n, '']);
    state.roadmap.sort(function (a, b) { return String(a[0]).localeCompare(String(b[0])); });
    persist(); renderPlanning();
  };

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
        + finRow('③ 물류·택배비', '-' + won(d.ship), 'muted', '건당 ' + won(shipPerOrder()) + ' (택배 1,900 · 박스 140 · 포장 300)')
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
    setV('finShip', comma(s.shippingCost || SHIP_PER_ORDER));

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

  /* ── 매출·광고 실적 탭 v24 ─────────────────────────────────
   *  ① 주차별 그룹(요약 행 + 펼침): 총 매출·광고비·광고비율·ROAS·추정 공헌이익
   *  ② 월 / 채널 필터 + 선택 구간 합계 카드
   *  ③ 채널 확장: 자사몰(일반) · 태원빠 공구 · 네이버(스마트스토어) · 쿠팡 · 기타채널
   *     (기존 '네이버' · '쿠팡' · '기타' 레코드는 그대로 읽히고 같은 채널로 묶인다)
   *  ④ 광고비 인라인 수정(1,000,000 콤마) → persist 저장, 5분 자동 갱신에도 보존
   *  ⑤ 쿠팡 엑셀 업로드 마법사는 접기/펼치기로 정리
   * ------------------------------------------------------------ */
  var SALE_CHANNELS = [
    { v: '자사몰 일반', label: '자사몰(일반)' },
    { v: '태원빠 공구', label: '태원빠 공구' },
    { v: '스마트스토어', label: '네이버(스마트스토어)' },
    { v: '쿠팡', label: '쿠팡' },
    { v: '기타', label: '기타채널' }
  ];
  var CHAN_KEY = {
    '자사몰': '자사몰 일반', '자사몰 일반': '자사몰 일반', '자사몰(일반)': '자사몰 일반',
    '태원빠 공구': '태원빠 공구', '공구': '태원빠 공구',
    '네이버': '스마트스토어', '스마트스토어': '스마트스토어', '네이버(스마트스토어)': '스마트스토어',
    '쿠팡': '쿠팡', '기타': '기타', '기타채널': '기타'
  };
  function chanKey(c) { var s = String(c == null ? '' : c).trim(); return CHAN_KEY[s] || s || '기타'; }
  function chanLabel(c) {
    var k = chanKey(c);
    for (var i = 0; i < SALE_CHANNELS.length; i++) if (SALE_CHANNELS[i].v === k) return SALE_CHANNELS[i].label;
    return k;
  }

  var saleMonth = 'all', saleChannel = '전체', saleOpen = {}, saleGroupCache = [];

  /* ── 월 귀속 보정 (경영 대시보드 월별·분기·연도 집계) ────────
   *  자동 연동 주차는 weekStart(월요일)가 11/30이면 12월 1주차인데,
   *  date를 그대로 읽으면 11월로 잡혔다. 주차 레코드는 주차 이름이 속한 달
   *  (목요일 기준)을 쓰게 한다. 기존 레코드도 이 오버라이드로 바로 교정된다.
   * ------------------------------------------------------------ */
  function weekThuDate(ws) {
    if (!ws) return null;
    var d = new Date(Date.UTC(+ws.slice(0, 4), +ws.slice(5, 7) - 1, +ws.slice(8, 10) + 3));
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
  }
  var _aggDateOf = aggDateOf;
  aggDateOf = function (r) {
    if (r && r.weekStart) { var t = weekThuDate(r.weekStart); if (t) return t; }
    var lab = String((r && r.period) || '').trim();
    var m = lab.match(/^(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(?:(\d{1,2})\s*주차|(\d{1,2})\s*주)/);
    if (m) {
      var mo = +m[2];
      if (mo >= 1 && mo <= 12) {
        var y = m[1] ? +m[1] : 0;
        if (!y) { var base = _aggDateOf(r); y = base ? base.y : new Date().getFullYear(); }
        return { y: y, m: mo, d: 1 };
      }
    }
    return _aggDateOf(r);
  };

  function ymText(ym) { return ym.slice(0, 4) + '년 ' + Number(ym.slice(5, 7)) + '월'; }
  function saleMonths() {
    var set = {};
    (state.records || []).forEach(function (r) { var m = recMonth(r); if (m) set[m] = 1; });
    return Object.keys(set).sort().reverse();
  }
  function saleMonday(r) {
    if (r && r.weekStart) return r.weekStart;
    var t = aggParse(r && r.date) || aggDateOf(r);
    if (!t) return '';
    var d = new Date(Date.UTC(t.y, t.m - 1, t.d));
    var of = (d.getUTCDay() + 6) % 7;
    d = new Date(d.getTime() - of * 86400000);
    return d.getUTCFullYear() + '-' + finPad(d.getUTCMonth() + 1) + '-' + finPad(d.getUTCDate());
  }
  function salePlus6(ws) {
    if (!ws) return '';
    var d = new Date(Date.UTC(+ws.slice(0, 4), +ws.slice(5, 7) - 1, +ws.slice(8, 10) + 6));
    return d.getUTCFullYear() + '-' + finPad(d.getUTCMonth() + 1) + '-' + finPad(d.getUTCDate());
  }
  function saleRows(recs) {
    var o = { rev: 0, ads: 0, co: 0, ord: 0, cnt: recs.length };
    recs.forEach(function (r) {
      o.rev += Number(r.revenue) || 0;
      o.ads += Number(r.adSpend) || 0;
      o.ord += Number(r.orders) || 0;
      o.co += aggCo(r);
    });
    return o;
  }
  function saleGroups(recs) {
    var map = {}, list = [];
    recs.forEach(function (r) {
      var lab = String(r.period || '').trim();
      var ws = saleMonday(r);
      var key = (r.weekStart ? 'W|' + r.weekStart : 'M|' + ws) + '|' + lab;
      var g = map[key];
      if (!g) {
        g = map[key] = { key: key, label: lab || (ws ? labelOfWeek(ws) : '기간 미확인'), ws: ws, weekEnd: r.weekEnd || '', recs: [], auto: false };
        list.push(g);
      }
      g.recs.push(r);
      if (r.autoSync) g.auto = true;
      if (!g.weekEnd && r.weekEnd) g.weekEnd = r.weekEnd;
    });
    list.forEach(function (g) { g.sum = saleRows(g.recs); g.sort = g.ws || '0000-00-00'; });
    list.sort(function (a, b) { return a.sort < b.sort ? 1 : a.sort > b.sort ? -1 : 0; });
    return list;
  }
  function saleFiltered() {
    var recs = (state.records || []).filter(function (r) { return r && r.id != null; });
    if (saleMonth && saleMonth !== 'all') recs = recs.filter(function (r) { return recMonth(r) === saleMonth; });
    if (saleChannel && saleChannel !== '전체') recs = recs.filter(function (r) { return chanKey(r.channel) === saleChannel; });
    return recs;
  }
  function saleRoas(rev, ads) { return ads > 0 ? (rev / ads).toFixed(2) + '배' : '—'; }
  function saleAdRate(rev, ads) { return rev > 0 ? (ads / rev * 100).toFixed(1) + '%' : '—'; }

  function saleCockpitHtml() {
    return '<div class="section-title"><h2>주차별 실적 · 광고비 수정</h2>'
      + '<span>주차 행을 누르면 채널별 상세가 펼쳐집니다 · 광고비는 표에서 바로 고쳐 저장합니다</span></div>'
      + '<div class="panel" id="salesCockpit">'
      + ' <div class="row" style="justify-content:space-between;align-items:flex-end;gap:10px">'
      + '  <div><h3 style="margin:0">구간 선택</h3><div class="miniNote" style="margin-top:6px">월·채널을 고르면 아래 표와 합계 카드가 그 구간만 계산합니다.</div></div>'
      + '  <div class="row" style="gap:8px;align-items:flex-end">'
      + '   <label class="field" style="min-width:150px">월<select id="saleMonth" onchange="salesSetMonth(this.value)"></select></label>'
      + '   <label class="field" style="min-width:200px">채널<select id="saleChannel" onchange="salesSetChannel(this.value)"></select></label>'
      + '   <button class="btn" onclick="salesExpandAll(true)">모두 펼치기</button>'
      + '   <button class="btn" onclick="salesExpandAll(false)">모두 접기</button>'
      + '  </div>'
      + ' </div>'
      + ' <div class="grid salesCards" id="salesCards"></div>'
      + ' <div id="salesGroups" style="overflow:auto;margin-top:6px"></div>'
      + ' <div class="row" style="gap:10px;margin-top:8px"><span class="miniNote" id="salesSaved"></span></div>'
      + ' <p class="chartcaption">매출·광고비는 원장에 그대로 저장됩니다. 광고비 칸을 고치면 즉시 저장되고 5분 자동 동기화에도 덮어쓰이지 않습니다. '
      + '추정 공헌이익 = 매출 − 제품원가(추정) − 배송비(추정) − 채널 수수료 − 광고비.</p>'
      + '</div>';
  }

  function saleCss() {
    if (document.getElementById('salesV24Css')) return;
    var st = document.createElement('style');
    st.id = 'salesV24Css';
    st.textContent = [
      '#salesCockpit .salesCards{grid-template-columns:repeat(4,minmax(0,1fr));margin:16px 0 6px}',
      '#salesCockpit .salesCards .metric{box-shadow:none;border:1px solid var(--line)}',
      '#salesCockpit .salesCards .value{font-size:30px}',
      '#salesCockpit table.salesTable{min-width:860px}',
      '#salesCockpit tr.saleGroupRow{background:#f7f9fc;cursor:pointer}',
      '#salesCockpit tr.saleGroupRow:hover{background:#eef2fb}',
      '#salesCockpit tr.saleGroupRow td{border-bottom:1px solid var(--line)}',
      '#salesCockpit tr.saleRow td:first-child{padding-left:28px}',
      '#salesCockpit tr.saleRow input.saleAd{width:122px;text-align:right;border:1px solid #dfe5ed;border-radius:8px;padding:7px 9px}',
      '#salesCockpit tr.saleTotal{background:#f2f5fb;font-weight:800}',
      '#salesCockpit tr.saleTotal td{border-top:1px solid var(--line)}',
      '.saleArrow{display:inline-block;width:14px;color:var(--accent);font-weight:800}',
      'details.acc{background:#fff;border:1px solid #edf0f5;border-radius:16px;padding:14px 21px;box-shadow:0 3px 18px #1b2c4710;margin:26px 0 14px}',
      'details.acc>summary{cursor:pointer;font-weight:800;font-size:14px;list-style:none}',
      'details.acc>summary::-webkit-details-marker{display:none}',
      'details.acc>summary::before{content:"▸ ";color:var(--accent)}',
      'details.acc[open]>summary::before{content:"▾ "}',
      'details.acc>.panel{border:0;box-shadow:none;padding:14px 0 0;background:transparent}'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* ── 경영 대시보드 기간 선택칸: 더 크고 또렷하게 (인디고 강조) ── */
  function dashCss() {
    if (document.getElementById('dashV24Css')) return;
    var st = document.createElement('style');
    st.id = 'dashV24Css';
    st.textContent = [
      '.periodbar{background:linear-gradient(135deg,#eef2ff 0%,#e6ecff 55%,#eef6ff 100%);border:1px solid #c3d0ff;border-radius:18px;padding:20px 26px;gap:18px;box-shadow:0 6px 24px #425be81f}',
      '.periodbar>div{flex:1 1 auto;min-width:0}',
      '.periodbar .field{min-width:300px;font-size:13.5px;font-weight:800;color:#3b4a86;gap:9px}',
      '.periodbar .field select{height:48px;min-width:280px;font-size:15.5px;font-weight:800;color:#1f2f6b;border:2px solid #b9c7ff;background:#fff;border-radius:12px;padding:0 16px;box-shadow:0 2px 8px #425be81a}',
      '.periodbar .field select:focus{outline:3px solid #b4c1ff}',
      '#aggUnits{background:#dde5ff;border-radius:13px;padding:6px;gap:8px;flex-wrap:wrap}',
      '#aggUnits button{font-size:15px;font-weight:800;padding:11px 22px;border-radius:10px;color:#38477f}',
      '#aggUnits button:hover{background:#d0dbff}',
      '#aggUnits button.active{background:linear-gradient(135deg,#425be8,#6b7dff);color:#fff;box-shadow:0 4px 14px #425be866}',
      '.periodbar .aggcap{font-size:12.5px;color:#4c5b87}',
      '@media(max-width:900px){.periodbar .field,.periodbar .field select{min-width:0;width:100%}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function mountSalesTab() {
    var sec = document.getElementById('data');
    if (!sec) return;
    if (sec.getAttribute('data-v24') === '1') return;
    sec.setAttribute('data-v24', '1');
    try { saleCss(); } catch (e) { }

    // ① 주차별 실적 카드·표를 탭 맨 위로
    if (!document.getElementById('salesCockpitWrap')) {
      var wrap = document.createElement('div');
      wrap.id = 'salesCockpitWrap';
      wrap.innerHTML = saleCockpitHtml();
      sec.insertBefore(wrap, sec.firstChild);
    }

    // ② 쿠팡 엑셀 마법사 → 접기/펼치기(details), 탭 맨 아래로
    var wiz = sec.querySelector('#importWizard');
    if (wiz && !document.getElementById('importWizardAcc')) {
      var title = wiz.previousElementSibling;
      var det = document.createElement('details');
      det.id = 'importWizardAcc';
      det.className = 'acc';
      det.innerHTML = '<summary>쿠팡·스마트스토어 엑셀 업로드 마법사 <span class="miniNote">파일 선택 → 열 연결 → 미리보기 → 저장 (누르면 펼쳐집니다)</span></summary>';
      wiz.parentNode.insertBefore(det, wiz);
      det.appendChild(wiz);
      if (title && title.classList && title.classList.contains('section-title') && /엑셀/.test(title.textContent)) title.parentNode.removeChild(title);
      sec.appendChild(det);
    }

    // ③ 예전 '입력된 데이터' 표는 주차 표로 대체
    var oldBody = document.getElementById('recordsTable');
    if (oldBody) {
      var oldPanel = oldBody.parentNode ? oldBody.parentNode.closest('.panel') : null;
      var oldTitle = oldPanel && oldPanel.previousElementSibling;
      if (oldPanel && oldPanel.parentNode) oldPanel.parentNode.removeChild(oldPanel);
      if (oldTitle && oldTitle.classList && oldTitle.classList.contains('section-title')) oldTitle.parentNode.removeChild(oldTitle);
    }

    // ④ 채널 선택 옵션 확장 (자사몰 일반 · 태원빠 공구 · 스마트스토어 · 쿠팡 · 기타)
    var sel = document.getElementById('channel');
    if (sel) sel.innerHTML = SALE_CHANNELS.map(function (c) { return '<option value="' + c.v + '">' + c.label + '</option>'; }).join('');
    var raw = document.getElementById('rawChannel');
    if (raw) raw.innerHTML = SALE_CHANNELS.map(function (c) { return '<option>' + c.v + '</option>'; }).join('');
  }

  function saleFillSelects() {
    var ms = saleMonths();
    var msel = document.getElementById('saleMonth');
    if (msel && document.activeElement !== msel) {
      var mopt = '<option value="all">전체 기간</option>' + ms.map(function (m) { return '<option value="' + m + '">' + ymText(m) + '</option>'; }).join('');
      if (msel.getAttribute('data-opt') !== mopt) { msel.innerHTML = mopt; msel.setAttribute('data-opt', mopt); }
      msel.value = (saleMonth === 'all' || ms.indexOf(saleMonth) >= 0) ? saleMonth : 'all';
    }
    var csel = document.getElementById('saleChannel');
    if (csel && document.activeElement !== csel) {
      var copt = '<option value="전체">전체 채널</option>' + SALE_CHANNELS.map(function (c) { return '<option value="' + c.v + '">' + c.label + '</option>'; }).join('');
      if (csel.getAttribute('data-opt') !== copt) { csel.innerHTML = copt; csel.setAttribute('data-opt', copt); }
      csel.value = saleChannel;
    }
  }

  function renderSales(force) {
    var wrap = document.getElementById('salesCockpitWrap');
    if (!wrap) { mountSalesTab(); wrap = document.getElementById('salesCockpitWrap'); }
    if (!wrap) return;
    var ae = document.activeElement;
    if (!force && ae && ae.tagName === 'INPUT' && ae.closest && ae.closest('#salesCockpit')) return; // 입력 중에는 다시 그리지 않는다

    saleFillSelects();
    var recs = saleFiltered();
    var groups = saleGroups(recs);
    saleGroupCache = groups;
    var all = saleRows(recs);

    var cards = document.getElementById('salesCards');
    if (cards) {
      cards.innerHTML = '<div class="metric"><div class="label">매출 합계</div><div class="value">' + won(all.rev) + '</div>'
        + '<div class="sub">' + groups.length + '개 주차 · 실적 ' + all.cnt + '건</div></div>'
        + '<div class="metric"><div class="label">광고비 합계</div><div class="value">' + won(all.ads) + '</div>'
        + '<div class="sub">매출 대비 광고비 ' + saleAdRate(all.rev, all.ads) + '</div></div>'
        + '<div class="metric"><div class="label">ROAS</div><div class="value">' + saleRoas(all.rev, all.ads) + '</div>'
        + '<div class="sub">매출 ÷ 광고비</div></div>'
        + '<div class="metric"><div class="label">추정 공헌이익</div><div class="value green">' + won(all.co) + '</div>'
        + '<div class="sub">공헌이익률 ' + (all.rev ? (all.co / all.rev * 100).toFixed(1) + '%' : '—') + '</div></div>';
    }

    var box = document.getElementById('salesGroups');
    if (!box) return;
    if (!groups.length) {
      box.innerHTML = '<p class="muted" style="padding:18px 2px">선택한 구간에 실적이 없습니다. 위에서 월·채널을 바꾸거나 아래 [새 실적 등록]으로 추가하세요.</p>';
      return;
    }
    var html = '<table class="tb salesTable" style="width:100%"><thead><tr>'
      + '<th>주차 / 채널</th><th>매출</th><th>주문</th><th>광고비</th><th>광고비율</th><th>ROAS</th><th>추정 공헌이익</th><th></th>'
      + '</tr></thead><tbody>';
    groups.forEach(function (g, gi) {
      if (saleOpen[g.key] == null) saleOpen[g.key] = gi === 0;
      var open = !!saleOpen[g.key];
      var range = g.auto && g.ws ? g.ws.slice(5) + '~' + (g.weekEnd || salePlus6(g.ws)).slice(5) : (g.recs[0].date ? '기준 ' + String(g.recs[0].date).slice(5) : '');
      html += '<tr class="saleGroupRow" onclick="salesToggle(' + gi + ')">'
        + '<td><span class="saleArrow">' + (open ? '▾' : '▸') + '</span><b>' + esc(g.label) + '</b>'
        + ' <span class="miniNote">' + esc(range) + ' · ' + g.recs.length + '채널' + (g.auto ? ' · 자동연동' : '') + '</span></td>'
        + '<td><b>' + won(g.sum.rev) + '</b></td>'
        + '<td>' + (g.sum.ord ? g.sum.ord + '건' : '—') + '</td>'
        + '<td><b>' + won(g.sum.ads) + '</b></td>'
        + '<td>' + saleAdRate(g.sum.rev, g.sum.ads) + '</td>'
        + '<td><b>' + saleRoas(g.sum.rev, g.sum.ads) + '</b></td>'
        + '<td class="' + (g.sum.co >= 0 ? 'profitgood' : 'profitbad') + '"><b>' + won(g.sum.co) + '</b></td>'
        + '<td class="right muted">' + (open ? '접기' : '펼치기') + '</td></tr>';
      g.recs.slice().sort(function (a, b) { return (Number(b.revenue) || 0) - (Number(a.revenue) || 0); }).forEach(function (r) {
        var rev = Number(r.revenue) || 0, ads = Number(r.adSpend) || 0, co = aggCo(r);
        html += '<tr class="saleRow"' + (open ? '' : ' style="display:none"') + '>'
          + '<td>' + esc(chanLabel(r.channel)) + (chanKey(r.channel) !== String(r.channel).trim() ? ' <span class="tag">' + esc(r.channel) + '</span>' : '')
          + (r.autoSync ? ' <span class="pill">자동</span>' : '') + '</td>'
          + '<td>' + won(rev) + '</td>'
          + '<td>' + (r.orders == null || r.orders === '' ? '—' : (Number(r.orders) || 0) + '건') + '</td>'
          + '<td><input class="mini saleAd" data-id="' + esc(String(r.id)) + '" type="number" min="0" step="1000" value="' + ads + '" placeholder="0" onchange="salesSetAd(this)" aria-label="광고비"></td>'
          + '<td>' + saleAdRate(rev, ads) + '</td>'
          + '<td>' + saleRoas(rev, ads) + '</td>'
          + '<td class="' + (co >= 0 ? 'profitgood' : 'profitbad') + '">' + won(co) + '</td>'
          + '<td class="right">' + (r.autoSync
            ? '<span class="miniNote">자동 갱신</span>'
            : '<button class="btn xs danger" onclick="salesDelete(\'' + esc(String(r.id)) + '\')">삭제</button>') + '</td></tr>';
      });
    });
    html += '<tr class="saleTotal"><td>합계 (' + esc(saleMonth === 'all' ? '전체 기간' : ymText(saleMonth)) + ' · ' + esc(saleChannel) + ')</td>'
      + '<td>' + won(all.rev) + '</td><td>' + (all.ord ? all.ord + '건' : '—') + '</td>'
      + '<td>' + won(all.ads) + '</td><td>' + saleAdRate(all.rev, all.ads) + '</td><td>' + saleRoas(all.rev, all.ads) + '</td>'
      + '<td>' + won(all.co) + '</td><td></td></tr>';
    html += '</tbody></table>';
    box.innerHTML = html;
    try { dressAll(wrap); } catch (e) { }
  }

  window.salesSetMonth = function (v) { saleMonth = v || 'all'; renderSales(); };
  window.salesSetChannel = function (v) { saleChannel = v || '전체'; renderSales(); };
  window.salesToggle = function (i) {
    var g = saleGroupCache[i];
    if (!g) return;
    saleOpen[g.key] = !saleOpen[g.key];
    renderSales();
  };
  window.salesExpandAll = function (open) {
    saleGroupCache.forEach(function (g) { saleOpen[g.key] = !!open; });
    renderSales();
  };
  window.salesSetAd = function (el) {
    if (!el) return;
    var id = el.getAttribute('data-id');
    var v = numOf(el.value);
    if (!isFinite(v) || v < 0) { alert('광고비는 0 이상의 숫자로 입력하세요.'); renderSales(); return; }
    var rec = (state.records || []).filter(function (r) { return String(r.id) === String(id); })[0];
    if (!rec) { renderSales(); return; }
    rec.adSpend = v;
    persist();
    try { el.blur(); } catch (e) { }
    renderSales(true);
    try { renderDashboard(); } catch (e) { }
    try { renderWeekAuto(); } catch (e) { }
    try { renderFinanceV20(); } catch (e) { }
    var msg = document.getElementById('salesSaved');
    if (msg) { msg.textContent = rec.period + ' · ' + chanLabel(rec.channel) + ' 광고비 ' + won(v) + ' 저장 — 5분 자동 갱신에도 유지됩니다.'; setTimeout(function () { msg.textContent = ''; }, 5000); }
  };
  window.salesDelete = function (id) {
    var rec = (state.records || []).filter(function (r) { return String(r.id) === String(id); })[0];
    if (!rec) return;
    if (!confirm('「' + rec.period + ' · ' + (rec.channel || '') + '」 실적 행을 원장에서 삭제할까요?')) return;
    state.records = state.records.filter(function (r) { return String(r.id) !== String(id); });
    persist();
    renderSales();
    try { renderDashboard(); } catch (e) { }
  };

  renderRecords = function () { try { renderSales(); } catch (e) { console.warn('sales', e); } };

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
    if (e.data.action === 'init') { salesInited = true; try { migrateFees(); migrateShipping(); render(); } catch (err) { console.warn('feeMigrate', err); } }
  });

  /* ── render 후크 ───────────────────────────────────────── */
  var _render = render;
  render = function () {
    try { migrateFees(); } catch (e) { console.warn('feeMigrate', e); }
    try { migrateShipping(); } catch (e) { console.warn('shipMigrate', e); }
    _render();
    try { if (document.getElementById('finance') && document.getElementById('finance').classList.contains('active')) renderFinanceV20(); } catch (e) { }
    try { dressAll(document); } catch (e) { }
    try { renderWeekAuto(); } catch (e) { console.warn('weekAuto', e); }
    try { refreshNotice(); } catch (e) { }
    try { renderPlanningGoal(); } catch (e) { console.warn('goalPanel', e); }
    try { mountSalesTab(); renderSales(); } catch (e) { console.warn('salesTab', e); }
    try { dressAll(document); } catch (e) { }
  };

  /* ── 시작 ─────────────────────────────────────────────── */
  function boot() {
    try { splitCostField(); } catch (e) { }
    try { dashCss(); } catch (e) { }
    try { mountPanel(); renderWeekAuto(); } catch (e) { }
    try { mountSalesTab(); renderSales(); } catch (e) { console.warn('salesTab', e); }
    try { dressAll(document); } catch (e) { }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();

/* ── 아뜰랑 디자이너 OS 전환 버튼 (2026-12-04, v26 → v27) ──────────
 *  대시보드 헤더(.header .actions) 우측에 '아뜰랑 디자이너 OS →' 링크를 붙인다.
 *  4개 직영 지점 디자이너 성장 대시보드(https://mepeulho-netizen.github.io/atlanc-pos-os/)로 이동.
 *  기존 모이르 OS 기능은 건드리지 않는다(버튼 1개 추가).
 *  v27: target을 _blank → _top으로 바꿈. 대시보드는 (a) Apps Script 웹앱 iframe,
 *       (b) mepeulho-netizen.github.io/moyre-business-os/ 의 sandbox iframe(srcdoc),
 *       (c) 홈화면 PWA 안에서 뜬다. _blank는 모바일 팝업 차단/홈화면 앱에서 먹히지
 *       않고, _top은 사용자 클릭 활성화가 있으면 두 경로 모두 통과한다.
 *       클릭 핸들러는 window.top 이동을 한 번 더 시도하되, cross-origin·샌드박스로
 *       막히면 기본 <a target="_top"> 동작에 그대로 맡긴다(e.preventDefault 금지).
 *  주의: GitHub Pages의 iframe sandbox에는 allow-top-navigation-by-user-activation이
 *        있어야 _top 이동이 통과한다(index.html의 sandbox 속성에 반영됨).
 * ------------------------------------------------------------------- */
(function () {
  'use strict';
  function addAtlancOsLink() {
    var box = document.querySelector('.header .actions') || document.querySelector('.header');
    if (!box || document.getElementById('atlancOsBtn')) return;
    var a = document.createElement('a');
    a.id = 'atlancOsBtn';
    a.href = 'https://mepeulho-netizen.github.io/atlanc-pos-os/';
    a.target = '_top';
    a.rel = 'noopener';
    a.textContent = '아뜰랑 디자이너 OS →';
    a.style.cssText = 'border:1px solid #0b1424;background:#0b1424;color:#fff;padding:10px 13px;border-radius:9px;font-size:12px;font-weight:800;text-decoration:none;display:inline-flex;align-items:center;margin-left:6px';
    a.addEventListener('click', function (e) {
      // 최상위 창으로 직접 이동을 먼저 시도한다. 성공하면 그대로 이동하고,
      // cross-origin SecurityError나 샌드박스 차단이면 기본 <a target="_top"> 동작이 실행된다.
      try {
        if (window.top && window.top !== window && window.top.location) {
          window.top.location.href = a.href;
        }
      } catch (err) { /* 기본 _top 동작에 맡김 */ }
    }, false);
    box.appendChild(a);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addAtlancOsLink);
  else addAtlancOsLink();
  var t = setInterval(function () { addAtlancOsLink(); if (document.getElementById('atlancOsBtn')) clearInterval(t); }, 400);
  setTimeout(function () { clearInterval(t); }, 20000);
})();

/* ── v28 · 경영 대시보드 [일별] ─────────────────────────── */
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
