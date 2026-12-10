/* 검수용 임시 데이터 — 2026-12-10 라이브 화면에서 확인된 실제 수치를 그대로 재현한다.
   · 일별(자동연동): 11/30 2,224,106원 + 12/1~12/10 14,822,377원 = 17,046,483원
     - 11/30 채널: 자사몰 0 · 태원빠 공구 733,526 · 쿠팡 977,680 · 스마트스토어 512,900
     - 12/1~12/7 채널: 자사몰 1,360,006 · 공구 1,105,191 · 쿠팡 5,418,590 · 스마트 3,689,000 (11,572,787)
   · 직접 입력: 11월 1~4주차 50,955,904원 (1주차 11,651,744 · 2주차 10,618,130 · 3주차 18,696,530 · 4주차 9,989,500 = 기타, 기준일 2026-11-30)
   · 광고비: 직접 입력 6,291,466 + 12월 주차 입력 1,704,396 = 7,995,862원
*/
var state = {
  records: [],
  skus: [
    { name: '텍스쳐라이저', price: 20000, cost: 4300, type: '일반' },
    { name: '노워시 트리트먼트', price: 16000, cost: 3300, type: '일반' }
  ],
  settings: {
    mix: 80, itemsPerOrder: 1, shippingCost: 2340, fee: 7.8,
    channelFees: { '자사몰 일반': 3.03, '태원빠 공구': 3.03, '쿠팡': 9.8, '스마트스토어': 2.57, '네이버': 2.57, '기타': 0 },
    adWeeks: { '2026-12|0': { naver: 900000, coupang: 500000, cafe24: 304396 } }
  }
};

function calculate(revenue, ads) {
  var mix = Number(state.settings.mix) / 100, items = Math.max(1, Number(state.settings.itemsPerOrder) || 1);
  var a = state.skus[0], b = state.skus[1];
  var perText = (mix * revenue) / a.price, perNo = ((1 - mix) * revenue) / b.price;
  var goods = perText * a.cost + perNo * b.cost;
  var ship = (perText + perNo) / items * Number(state.settings.shippingCost);
  var fee = revenue * Number(state.settings.fee) / 100;
  return { goods: goods, ship: ship, fee: fee, ads: ads, contribution: revenue - goods - ship - fee - ads, units: perText + perNo };
}
function persist() { }
function chanKey(s) {
  var m = { '자사몰': '자사몰 일반', '자사몰 일반': '자사몰 일반', '태원빠 공구': '태원빠 공구', '공구': '태원빠 공구', '네이버': '스마트스토어', '스마트스토어': '스마트스토어', '쿠팡': '쿠팡', '기타': '기타' };
  return m[s] || s || '기타';
}

(function () {
  var CH = ['자사몰 일반', '태원빠 공구', '쿠팡', '스마트스토어'];
  var id = 100;

  /* 주 단위 자동연동 행: 채널별 daily 맵 */
  function addAuto(start, end, period, date, chTotals, days) {
    CH.forEach(function (ch) {
      if (!chTotals[ch]) return;
      var total = chTotals[ch], daily = {}, acc = 0;
      days.forEach(function (d, i) {
        var v = (i === days.length - 1) ? (total - acc) : Math.round(total * (i === 0 ? 0.13 : (i === 1 ? 0.14 : 0.145)));
        acc += v;
        daily[d] = { revenue: v, orders: Math.round(v / 30000), qty: Math.round(v / 30000) };
      });
      state.records.push({
        id: ++id, period: period, date: date, weekStart: start, weekEnd: end, channel: ch,
        revenue: total, orders: 0, units: 0, adSpend: 0, feeRate: 0, feeCost: 0,
        daily: daily, autoSync: true, detailCost: false
      });
    });
  }

  /* 1) 11/30 — 하루 */
  addAuto('2026-11-30', '2026-12-06', '12월 1주차', '2026-12-03',
    { '자사몰 일반': 0, '태원빠 공구': 733526, '쿠팡': 977680, '스마트스토어': 512900 },
    ['2026-11-30']);

  /* 2) 12/1~12/6 (같은 주: 11/30~12/06) */
  var d6 = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
  var w1 = {
    '자사몰 일반': [180000, 190000, 200000, 195000, 205000, 200000],
    '태원빠 공구': [150000, 155000, 160000, 158000, 162000, 160000],
    '쿠팡': [750000, 770000, 790000, 780000, 800000, 790000],
    '스마트스토어': [500000, 520000, 540000, 530000, 550000, 540000]
  };
  CH.forEach(function (ch) {
    var arr = w1[ch], daily = {}, total = 0;
    d6.forEach(function (d, i) {
      var v = arr[i]; total += v;
      daily[d] = { revenue: v, orders: Math.round(v / 30000), qty: Math.round(v / 30000) };
    });
    state.records.push({
      id: ++id, period: '12월 1주차', date: '2026-12-03', weekStart: '2026-11-30', weekEnd: '2026-12-06',
      channel: ch, revenue: total, orders: 0, units: 0, adSpend: 0, feeRate: 0, feeCost: 0,
      daily: daily, autoSync: true, detailCost: false
    });
  });

  /* 3) 12/7~12/10 (12월 2주차) */
  var d4 = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];
  var w2 = { '자사몰 일반': [190006, 130000, 125000, 125000], '태원빠 공구': [160191, 100000, 100000, 100000], '쿠팡': [738590, 560000, 550000, 540000], '스마트스토어': [509000, 310000, 305000, 304590] };
  CH.forEach(function (ch) {
    var arr = w2[ch], daily = {}, total = 0;
    d4.forEach(function (d, i) { var v = arr[i]; total += v; daily[d] = { revenue: v, orders: Math.round(v / 30000), qty: Math.round(v / 30000) }; });
    state.records.push({
      id: ++id, period: '12월 2주차', date: '2026-12-10', weekStart: '2026-12-07', weekEnd: '2026-12-13',
      channel: ch, revenue: total, orders: 0, units: 0, adSpend: 0, feeRate: 0, feeCost: 0,
      daily: daily, autoSync: true, detailCost: false
    });
  });

  /* 4) 직접 입력 11월 1~4주차 (실제 값) */
  function addManual(period, date, ch, rev, ads, ord) {
    state.records.push({ id: ++id, period: period, date: date, channel: ch, revenue: rev, adSpend: ads || 0, orders: ord, detailCost: false });
  }
  addManual('11월 1주차', '2026-11-07', '쿠팡', 4285140, 991340, 210);
  addManual('11월 1주차', '2026-11-07', '스마트스토어', 5731940, 656109, 273);
  addManual('11월 1주차', '2026-11-07', '기타', 1634664, 0, 90);
  addManual('11월 2주차', '2026-11-14', '쿠팡', 4463820, 878262, 220);
  addManual('11월 2주차', '2026-11-14', '스마트스토어', 5620710, 1028531, 267);
  addManual('11월 2주차', '2026-11-14', '기타', 533600, 0, 30);
  addManual('11월 3주차', '2026-11-21', '쿠팡', 8753840, 1800000, 430);
  addManual('11월 3주차', '2026-11-21', '스마트스토어', 9774890, 900000, 470);
  addManual('11월 3주차', '2026-11-21', '기타', 167800, 37224, 10);
  addManual('11월 4주차', '2026-11-30', '기타', 9989500, 0, 497);
})();
