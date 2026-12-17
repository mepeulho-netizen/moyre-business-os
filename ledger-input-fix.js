/* MOYRE OS · 「새 실적 등록」(addRecord) 금액 파싱 수정
 * ------------------------------------------------------------------
 * 원인
 *   대시보드의 금액 입력칸(#revenue · #adSpend · #orders)은 금액 포매터가
 *   type="text"(data-fmt="1")로 바꾸고 천 단위 콤마("1,360,000")를 넣는다.
 *   그런데 기존 addRecord 는 입력값을 그대로 `+r` 로 바꿔서
 *     · 콤마가 들어간 매출액 → NaN
 *     · 검증(`r === '' || +r < 0`)은 NaN 이라 통과
 *     · JSON.stringify(NaN) → null 로 저장
 *   이 되어, 화면에는 건수만 잡히고 매출액이 0원으로 보였다.
 *
 * 수정
 *   콤마·공백·원 표시를 걷어낸 뒤 숫자로 검증하고, 숫자가 아니면 저장하지
 *   않고 어느 칸이 문제인지 알려 준다. 정상 값은 이전과 같은 필드로 저장한다.
 *
 * 적용
 *   index.html 의 dashboardHtml() 가 대시보드 HTML 끝에 이 스크립트를 주입한다.
 *   (Apps Script 편집기 수정 없음 — GitHub Pages 배포만으로 반영)
 */
(function () {
  'use strict';
  if (window.__MOYRE_ADDFIX__) return;
  window.__MOYRE_ADDFIX__ = 1;

  /* "1,360,000" · "1 360 000" · "₩1,360,000" · "1360000원" · 전각 숫자 → 숫자.
     숫자로 읽을 수 없으면 NaN. */
  function cleanNum(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return NaN;
    s = s.replace(/[\uFF10-\uFF19]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    }).replace(/\uFF0C/g, ',');
    s = s.replace(/\s+/g, '').replace(/[,\u20A9\uFFE6]/g, '').replace(/원$/, '');
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
    var n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  function fieldVal(id) {
    var el = document.getElementById(id);
    return el ? String(el.value == null ? '' : el.value) : '';
  }
  function focusField(id) {
    try { var el = document.getElementById(id); if (el && el.focus) el.focus(); } catch (e) { }
  }

  function addRecordFixed() {
    var p = fieldVal('period').trim();
    var dt = fieldVal('periodDate').trim();
    var c = fieldVal('channel') || '기타';
    var rRaw = fieldVal('revenue');
    var aRaw = fieldVal('adSpend');
    var oRaw = fieldVal('orders').trim();

    if (!p && dt) {
      try {
        var t = (typeof aggParse === 'function') ? aggParse(dt) : null;
        if (t) p = t.m + '월 ' + (Math.floor((t.d - 1) / 7) + 1) + '주차';
      } catch (e) { }
    }
    if (!p) { alert('기간 이름을 입력하세요.'); focusField('period'); return; }

    if (rRaw.trim() === '') { alert('매출액을 입력하세요. (예: 1,360,000)'); focusField('revenue'); return; }
    var r = cleanNum(rRaw);
    if (!isFinite(r) || r < 0) { alert('매출액을 숫자로 입력하세요. (예: 1,360,000)'); focusField('revenue'); return; }

    var a = aRaw.trim() === '' ? 0 : cleanNum(aRaw);
    if (!isFinite(a) || a < 0) { alert('광고비를 숫자로 입력하세요. (없으면 0 또는 비워 두세요)'); focusField('adSpend'); return; }

    var o = null;
    if (oRaw !== '') {
      var on = cleanNum(oRaw);
      if (!isFinite(on) || on < 0) { alert('실제 주문수를 숫자로 입력하세요. (예: 120)'); focusField('orders'); return; }
      o = Math.round(on);
    }

    if (typeof state === 'undefined' || !state || !Array.isArray(state.records)) {
      alert('데이터를 불러온 뒤 다시 시도해 주세요.');
      return;
    }

    var rec = {
      id: Date.now(), period: p, channel: c,
      revenue: Math.round(r), adSpend: Math.round(a), orders: o
    };
    if (dt) rec.date = dt;
    state.records.push(rec);
    persist();
    render();

    ['revenue', 'adSpend', 'orders'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = '';
    });
    var pe = document.getElementById('period');
    if (pe) pe.value = p;
  }

  /* 대시보드 기본 스크립트가 정의한 addRecord 를 이 함수로 바꾼다.
     인라인 onclick="addRecord()" 는 클릭 시점의 전역 addRecord 를 부른다. */
  function install() {
    if (typeof window.addRecord !== 'function') return;
    if (window.addRecord.__moyreAddFix) return;
    window.addRecord = addRecordFixed;
    window.addRecord.__moyreAddFix = 1;
  }

  install();
  window.addEventListener('message', function (e) {
    if (e && e.data && e.data.moyre === 1) install();
  });
  setTimeout(install, 50);
  setTimeout(install, 500);
  setTimeout(install, 2000);

  window.MOYRE_ADDFIX = { cleanNum: cleanNum };
})();
