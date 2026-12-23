/** MOYRE Business OS · 주간(월~일) 자동 연동 원장 + 채널 수수료 + 품절 알림 (WeeklyAuto v1.1)
 *  - 경영 대시보드 원장(state.records)에 이번 주(월 00:00 ~ 일 23:59 KST) 실적을 자동 누적한다.
 *  - 채널: 자사몰 일반 · 태원빠 공구(P000000Z) · 쿠팡 · 스마트스토어 4개로 분리
 *  - 매출 기준: 자사몰=주문금액(카페24 order_price_amount · 네이버페이 포인트·머니 결제분 포함), 쿠팡·스마트스토어=결제금액. 취소·반품 제외
 *  - 수동 입력 주차(autoSync 없음)는 절대 건드리지 않고, 자동 주차의 광고비(adSpend)는 보존한다.
 *  - 카페24는 이 스크립트가 직접 최근 8일 주문·상품을 조회한다(카페24 스냅샷 구조를 바꾸지 않기 위해).
 *  - 채널별 판매수수료율은 state.settings.channelFees (대시보드에서 수정), 없으면 아래 기본값
 *  - 품절·재고부족 카톡 알림: 상품별 1일 1회 + 악화(부족→품절) 시 1회 추가
 *  - 5분 트리거 weeklyAfterSync_ (weeklyInstallTrigger 로 등록)
 */

const WEEKLY_FEE_DEFAULT = {
  '자사몰 일반': 3.03,
  '태원빠 공구': 3.03,
  '쿠팡': 9.8,
  '스마트스토어': 2.57,
  '네이버': 2.57,
  '기타': 0
};
// 실측 수수료율 반영 버전. 저장된 요율이 구 추정치면 이 값으로 한 번 교체한다.
const WEEKLY_FEE_VERSION = 'measured-2026-12';
const WEEKLY_CHANNELS = [
  { key: 'cafe_normal', label: '자사몰 일반' },
  { key: 'gonggu', label: '태원빠 공구' },
  { key: 'coupang', label: '쿠팡' },
  { key: 'naver', label: '스마트스토어' }
];
const WEEKLY_STOCK_DEFAULT = 30;
const WEEKLY_STOCK_STATE = 'STOCK_ALERT_STATE';

/* ── 1. 날짜 도우미 (모두 KST 기준) ─────────────────────── */

function weeklyYmd_(d) { return Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd'); }
function weeklyDate_(ymd) { return new Date(ymd + 'T00:00:00+09:00'); }
function weeklyAddDays_(ymd, n) { return weeklyYmd_(new Date(weeklyDate_(ymd).getTime() + n * 86400000)); }

// 이번 주 월요일(YYYY-MM-DD)
function weeklyMonday_(now) {
  const ymd = weeklyYmd_(now);
  let dow = Number(Utilities.formatDate(weeklyDate_(ymd), 'Asia/Seoul', 'u'));
  if (!dow || dow < 1 || dow > 7) dow = 1;
  return weeklyAddDays_(ymd, -(dow - 1));
}

// 주차 이름: 그 주 목요일이 속한 달 기준 (예: 11/30~12/06 → 12월 1주차)
function weeklyLabel_(weekStart) {
  const thu = weeklyAddDays_(weekStart, 3);
  const m = Number(thu.slice(5, 7));
  const d = Number(thu.slice(8, 10));
  return m + '월 ' + (Math.floor((d - 1) / 7) + 1) + '주차';
}

// 레코드의 date는 '월 귀속'을 표시한다. 주차 시작일(월요일)을 넣으면
// 11/30~12/06 같은 주차가 11월로 집계되므로 그 주 목요일(주차 이름의 달)을 쓴다.
function weeklyMonthDate_(weekStart) {
  return weeklyAddDays_(weekStart, 3);
}

/* ── 2. 수수료율 ────────────────────────────────────────── */

function weeklyFees_(data) {
  const saved = (data && data.settings && data.settings.channelFees) || {};
  const out = {};
  Object.keys(WEEKLY_FEE_DEFAULT).forEach(function (k) {
    const v = Number(saved[k]);
    out[k] = isFinite(v) && v >= 0 ? v : WEEKLY_FEE_DEFAULT[k];
  });
  return out;
}

function weeklyFeeRate_(fees, channel) {
  const v = Number(fees[channel]);
  return isFinite(v) && v >= 0 ? v : (WEEKLY_FEE_DEFAULT[channel] || 0);
}

/* ── 3. 카페24 직접 조회 (일별·채널별 주문금액 + 재고) ────── */

function weeklyCafePull_(fromYmd, toYmd) {
  const out = { days: {}, stock: [], ok: false, error: '', orders: 0 };
  let orders = [];
  try {
    orders = cafe24FetchOrdersSafe_(fromYmd, toYmd) || [];
    out.ok = true;
  } catch (e) {
    out.error = e.message || String(e);
    Logger.log('weekly cafe24 orders: ' + out.error);
  }
  out.orders = orders.length;
  orders.forEach(function (o) {
    if (cafe24IsCanceled_(o)) return;                       // 취소·반품 제외
    const day = String(o.order_date || '').slice(0, 10);
    if (!day || day < fromYmd || day > toYmd) return;
    const items = o.items || [];
    let gong = false, qty = 0;
    items.forEach(function (it) {
      if (cafe24ItemChannel_(it) === 'gonggu') gong = true;
      qty += cafe24Num_(it.quantity || 1);
    });
    const amt = cafe24OrderAmounts_(o);
    const key = gong ? 'gonggu' : 'normal';
    const d = out.days[day] || (out.days[day] = {
      normal: { orders: 0, items: 0, ordered: 0, paid: 0 },
      gonggu: { orders: 0, items: 0, ordered: 0, paid: 0 }
    });
    d[key].orders++;
    d[key].items += qty || 1;
    d[key].ordered += amt.ordered;
    d[key].paid += amt.actual;
  });

  let products = [];
  try { products = cafe24FetchProducts_() || []; } catch (e) { Logger.log('weekly cafe24 products: ' + (e.message || e)); }
  products.forEach(function (p) {
    const name = String(p.product_name || '');
    const variants = p.variants || [];
    const vList = variants.length ? variants : [p];
    vList.forEach(function (v) {
      const label = name + (v.option_value ? ' / ' + v.option_value : '');
      const vKeys = Object.keys(v || {});
      const qKey = vKeys.indexOf('quantity') >= 0 ? 'quantity' : vKeys.filter(function (k) { return /stock/i.test(k); })[0];
      const managed = String(v.use_inventory || '') === 'T' || (!variants.length && !!qKey);
      if (!managed) return;
      const qty = cafe24Num_(qKey ? v[qKey] : '');
      const soldFlag = String(v.display_soldout || v.sold_out || '') === 'T';
      out.stock.push({ label: label, stock: qty, soldout: (soldFlag || qty <= 0) });
    });
  });
  return out;
}

/* ── 4. 주간 원장 병합 ──────────────────────────────────── */

function weeklyRowId_(weekStart, channelKey) {
  const i = WEEKLY_CHANNELS.map(function (c) { return c.key; }).indexOf(channelKey);
  const base = Number(String(weekStart).replace(/-/g, ''));
  return base * 10 + (i < 0 ? 9 : i);
}

// 채널별 매출 기준 표기
function weeklyBasis_(channelKey) {
  return (channelKey === 'cafe_normal' || channelKey === 'gonggu') ? '주문금액' : '결제금액';
}

function weeklyMergeRows_(data, cafeDays, market, now) {
  const notes = [];
  let changed = false;
  const today = weeklyYmd_(now);
  const weekStart = weeklyMonday_(now);
  const weekEnd = weeklyAddDays_(weekStart, 6);
  if (!data.settings) data.settings = {};
  // 구 추정치(3.0 / 5.5 / 10.8)로 저장된 요율을 실측치(3.03 / 2.57 / 9.8)로 한 번 교체
  if (data.settings.feeVersion !== WEEKLY_FEE_VERSION) {
    data.settings.channelFees = weeklyFees_({ settings: { channelFees: {} } });
    data.settings.feeVersion = WEEKLY_FEE_VERSION;
    changed = true;
  }
  const fees = weeklyFees_(data);
  if (!data.settings.channelFees) { data.settings.channelFees = fees; changed = true; }
  if (data.settings.stockAlertThreshold == null) { data.settings.stockAlertThreshold = WEEKLY_STOCK_DEFAULT; changed = true; }
  if (!Array.isArray(data.records)) data.records = [];

  const prevStart = weeklyAddDays_(weekStart, -7);
  const weeks = [{ start: weekStart, end: weekEnd }];
  if (prevStart >= weeklyAddDays_(today, -7)) weeks.push({ start: prevStart, end: weeklyAddDays_(prevStart, 6) });

  weeks.forEach(function (wk) {
    const label = weeklyLabel_(wk.start);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = weeklyAddDays_(wk.start, i);
      if (d > today) break;
      days.push(d);
    }
    WEEKLY_CHANNELS.forEach(function (ch) {
      const fresh = {};
      days.forEach(function (d) {
        let rec = null;
        if (ch.key === 'cafe_normal' || ch.key === 'gonggu') {
          const c = cafeDays[d] && cafeDays[d][ch.key === 'gonggu' ? 'gonggu' : 'normal'];
          if (c) rec = { orders: c.orders, revenue: c.ordered, qty: c.items };
        } else {
          const mk = ((market && market.channels && market.channels[ch.key]) || {}).daily || [];
          mk.forEach(function (r) { if (r.d === d) rec = { orders: r.orders, revenue: r.revenue, qty: r.qty }; });
        }
        if (rec) fresh[d] = rec;
      });

      const existing = data.records.filter(function (r) { return r && r.autoSync && r.weekStart === wk.start && r.channelKey === ch.key; })[0];
      if (!existing && !Object.keys(fresh).length) return;   // 아직 자료 없음 → 빈 행 만들지 않음

      // 같은 주차에 사용자가 직접 입력한 같은 채널 행이 있으면 자동 행을 만들지 않는다(수동 우선)
      const manual = data.records.filter(function (r) {
        return r && !r.autoSync && r.channel === ch.label && (r.weekStart === wk.start || r.period === label);
      })[0];
      if (!existing && manual) { notes.push(label + ' ' + ch.label + ': 수동 입력 행이 있어 자동 생략'); return; }

      const daily = {};
      const keep = (existing && existing.daily) || {};
      Object.keys(keep).forEach(function (d) { if (d >= wk.start && d <= wk.end) daily[d] = keep[d]; });
      Object.keys(fresh).forEach(function (d) { daily[d] = fresh[d]; });

      const dayKeys = Object.keys(daily).sort();
      let revenue = 0, orders = 0, units = 0;
      dayKeys.forEach(function (d) {
        revenue += Number(daily[d].revenue) || 0;
        orders += Number(daily[d].orders) || 0;
        units += Number(daily[d].qty) || 0;
      });
      const rate = weeklyFeeRate_(fees, ch.label);
      const feeCost = Math.round(revenue * rate / 100);
      const updatedAt = Utilities.formatDate(now, 'Asia/Seoul', 'yyyy-MM-dd HH:mm');

      if (existing) {
        const before = JSON.stringify([existing.revenue, existing.orders, existing.units, existing.feeRate, existing.feeCost, existing.daily, existing.period, existing.weekEnd, existing.date]);
        existing.period = label;
        existing.date = weeklyMonthDate_(wk.start);
        existing.weekEnd = wk.end;
        existing.channel = ch.label;
        existing.revenue = revenue;
        existing.orders = orders;
        existing.units = units;
        existing.feeRate = rate;
        existing.feeCost = feeCost;
        existing.netSettlement = revenue - feeCost;
        existing.daily = daily;
        existing.basis = weeklyBasis_(ch.key);
        existing.autoSync = true;
        existing.updatedAt = updatedAt;
        if (typeof existing.adSpend !== 'number') existing.adSpend = Number(existing.adSpend) || 0;
        const after = JSON.stringify([existing.revenue, existing.orders, existing.units, existing.feeRate, existing.feeCost, existing.daily, existing.period, existing.weekEnd, existing.date]);
        if (before !== after) changed = true;
      } else {
        data.records.push({
          id: weeklyRowId_(wk.start, ch.key),
          period: label,
          date: weeklyMonthDate_(wk.start),
          weekStart: wk.start,
          weekEnd: wk.end,
          channel: ch.label,
          channelKey: ch.key,
          revenue: revenue,
          orders: orders,
          units: units,
          adSpend: 0,
          feeRate: rate,
          feeCost: feeCost,
          netSettlement: revenue - feeCost,
          daily: daily,
          basis: weeklyBasis_(ch.key),
          autoSync: true,
          detailCost: false,
          updatedAt: updatedAt
        });
        changed = true;
      }
    });
  });

  return { changed: changed, weekStart: weekStart, weekEnd: weekEnd, fees: fees, notes: notes };
}

/* ── 5. 상태 저장(원장 스프레드시트) ───────────────────── */

function weeklySaveState_(data) {
  const json = JSON.stringify(data);
  if (json.length > (typeof MAX_SIZE === 'number' ? MAX_SIZE : 700000)) {
    throw Error('원장 용량 초과로 주간 자동 저장을 건너뜁니다 (' + json.length + '자).');
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const st = readRaw_();
    const store = ensureStore_();
    const state = store.state, audit = store.audit;
    const parts = json.match(/[\s\S]{1,40000}/g) || [];
    const oldParts = Number(state.getRange(2, 3).getValue()) || 0;
    state.getRange(2, 1, 1, 3 + Math.max(parts.length, oldParts, 1)).clearContent();
    state.getRange(2, 1, 1, 3 + parts.length).setValues([[new Date().toISOString(), st.revision + 1, parts.length].concat(parts)]);
    audit.appendRow([new Date(), 'auto-sync', 'weeklyLedger', st.revision + 1]);
    return { revision: st.revision + 1, from: st.revision };
  } finally {
    lock.releaseLock();
  }
}

/* ── 6. 주간 원장 동기화 ───────────────────────────────── */

function weeklyLedgerSync(cafePull) {
  const now = new Date();
  const out = { ok: false, atKst: Utilities.formatDate(now, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') };
  const weekStart = weeklyMonday_(now);
  const today = weeklyYmd_(now);
  let market = null;
  try { if (typeof marketLoad_ === 'function') market = marketLoad_(); } catch (e) { out.marketError = e.message; }

  const cafe = cafePull || weeklyCafePull_(weeklyAddDays_(today, -7), today);
  out.cafe24 = { ok: cafe.ok, orders: cafe.orders, error: cafe.error, days: Object.keys(cafe.days).length, stock: cafe.stock.length };
  if (!cafe.ok && !market) { out.skipped = '카페24·마켓 자료 없음'; return out; }

  const st = readRaw_();
  if (!st.data) { out.skipped = '원장 데이터 없음'; return out; }

  const data = JSON.parse(JSON.stringify(st.data));
  const res = weeklyMergeRows_(data, cafe.days, market, now);
  out.weekStart = weekStart;
  out.weekEnd = weeklyAddDays_(weekStart, 6);
  out.changed = res.changed;
  out.notes = res.notes;
  out.rows = data.records.filter(function (r) { return r && r.autoSync && r.weekStart === weekStart; })
    .map(function (r) { return { channel: r.channel, revenue: r.revenue, orders: r.orders, feeRate: r.feeRate, feeCost: r.feeCost, net: r.netSettlement, adSpend: r.adSpend }; });
  if (res.changed) {
    try {
      const sv = weeklySaveState_(data);
      out.saved = true;
      out.revision = sv.revision;
    } catch (e) {
      out.ok = false;
      out.saveError = e.message;
      Logger.log('주간 원장 저장 실패: ' + e.message);
      return out;
    }
  } else {
    out.saved = false;
    out.revision = st.revision;
  }
  out.ok = true;
  Logger.log('WEEKLY ' + JSON.stringify(out));
  return out;
}

/* ── 7. 품절·재고부족 카톡 알림 ─────────────────────────── */

function weeklyStockItems_(cafeStock) {
  const items = [];
  (cafeStock || []).forEach(function (v) {
    items.push({ key: 'cafe24|' + v.label, channel: '자사몰', label: v.label, stock: Number(v.stock) || 0, soldout: !!v.soldout });
  });
  let market = null;
  try { if (typeof marketLoad_ === 'function') market = marketLoad_(); } catch (e) { }
  const mk = (market && market.channels) || {};
  const cp = mk.coupang;
  ((cp && cp.products) || []).forEach(function (p) {
    (p.options || []).forEach(function (o) {
      const label = (p.name || '(이름없음)') + ' / ' + (o.option || '기본');
      const sold = o.state === '품절' || Number(o.stock) <= 0;
      items.push({ key: 'coupang|' + label, channel: '쿠팡', label: label, stock: Number(o.stock) || 0, soldout: sold });
    });
  });
  const nv = mk.naver;
  ((nv && nv.products) || []).forEach(function (p) {
    const label = p.name || '(이름없음)';
    const sold = p.status === '품절' || (p.status === '판매중' && Number(p.stock) <= 0);
    items.push({ key: 'naver|' + label, channel: '스마트스토어', label: label, stock: Number(p.stock) || 0, soldout: sold });
  });
  return items;
}

function weeklyStockAlertJob(cafeStock) {
  // 2026-12-04 사장님 요청: 각 채널(카페24·쿠팡·스마트스토어)의 자체 재고 알림을 쓰므로 자동 카톡 발송은 끈다.
  // 재고·매출 동기화(weeklyCafePull_ / weeklyMergeRows_)는 그대로 돌아간다.
  return { ok: true, sent: false, skipped: '품절 알림 사용 안 함 (채널 자체 알림 사용)' };
}

function weeklyStockAlertJobLegacy(cafeStock) {
  const out = { ok: false, sent: false };
  let data = null;
  try { data = readRaw_().data; } catch (e) { out.error = e.message; return out; }
  const threshold = Number((data && data.settings && data.settings.stockAlertThreshold));
  const T = isFinite(threshold) && threshold > 0 ? threshold : WEEKLY_STOCK_DEFAULT;
  out.threshold = T;

  const all = weeklyStockItems_(cafeStock);
  const watch = all.filter(function (it) { return it.soldout || it.stock <= T; });
  out.watch = watch.length;
  out.soldout = watch.filter(function (it) { return it.soldout; }).length;
  out.low = watch.filter(function (it) { return !it.soldout; }).length;
  if (!all.length) { out.skipped = '재고 자료 없음'; return out; }

  const props = PropertiesService.getScriptProperties();
  let state = {};
  try { state = JSON.parse(props.getProperty(WEEKLY_STOCK_STATE) || '{}') || {}; } catch (e) { state = {}; }
  const today = weeklyYmd_(new Date());

  const live = {};
  watch.forEach(function (it) { live[it.key] = 1; });
  Object.keys(state).forEach(function (k) {
    if (!live[k]) delete state[k];
    else if (!state[k] || !state[k].d || state[k].d < weeklyAddDays_(today, -7)) delete state[k];
  });

  const target = watch.filter(function (it) {
    const prev = state[it.key];
    const level = it.soldout ? 'soldout' : 'low';
    if (!prev || prev.d !== today) return true;
    if (level === 'soldout' && prev.level !== 'soldout') return true;
    return false;
  });

  if (!target.length) {
    props.setProperty(WEEKLY_STOCK_STATE, JSON.stringify(state));
    out.ok = true;
    out.skipped = '새 알림 없음';
    return out;
  }

  const now = new Date();
  const lines = target.slice(0, 8).map(function (it) {
    return '· [' + it.channel + '] ' + it.label + ' — ' + (it.soldout ? '품절' : '재고 ' + it.stock + '개');
  });
  const text = '📦 모이르 재고 알림 (' + Utilities.formatDate(now, 'Asia/Seoul', 'MM-dd HH:mm') + ')\n'
    + '품절 ' + out.soldout + '건 · 기준 ' + T + '개 이하 ' + out.low + '건'
    + (target.length > 8 ? ' · 새 알림 ' + target.length + '건' : '')
    + '\n' + lines.join('\n')
    + (target.length > 8 ? '\n외 ' + (target.length - 8) + '건' : '');

  try {
    if (typeof sendKakaoToMe_ !== 'function') throw Error('카톡 발송 함수 없음');
    sendKakaoToMe_(text);
    out.sent = true;
  } catch (e) {
    out.error = e.message;
    return out;   // 발송 실패 시 쿨다운을 기록하지 않고 다음 주기에 재시도
  }

  target.forEach(function (it) {
    state[it.key] = { d: today, level: it.soldout ? 'soldout' : 'low', stock: it.stock };
  });
  props.setProperty(WEEKLY_STOCK_STATE, JSON.stringify(state));
  out.ok = true;
  out.message = text;
  Logger.log('STOCK ALERT ' + JSON.stringify({ sent: out.sent, n: target.length }));
  return out;
}

/* ── 8. 5분 실행 + 트리거 ──────────────────────────────── */

function weeklyAfterSync_() {
  const out = {};
  const today = weeklyYmd_(new Date());
  let cafe = null;
  try { cafe = weeklyCafePull_(weeklyAddDays_(today, -7), today); } catch (e) { Logger.log('weekly cafe pull: ' + (e.message || e)); }
  try { out.ledger = weeklyLedgerSync(cafe); } catch (e) { out.ledger = { ok: false, error: e.message }; Logger.log('weekly ledger: ' + e.message); }
  // 품절·재고부족 자동 카톡은 사용하지 않는다(2026-12-04 요청). 실시간 매출·재고 동기화만 유지.
  out.stock = { ok: true, skipped: '품절 알림 사용 안 함' };
  return out;
}

function weeklyInstallTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'weeklyAfterSync_') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('weeklyAfterSync_').timeBased().everyMinutes(5).create();
  const n = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'weeklyAfterSync_'; }).length;
  Logger.log('주간 자동 연동 트리거 ' + n + '개 등록');
  return '주간 자동 연동 트리거 ' + n + '개 등록(5분)';
}

// 편집기에서 손으로 돌려보는 확인용(카톡은 보내지 않음)
function weeklyPreview() {
  const now = new Date();
  const today = weeklyYmd_(now);
  const ws = weeklyMonday_(now);
  const cafe = weeklyCafePull_(weeklyAddDays_(today, -7), today);
  const out = { weekStart: ws, weekEnd: weeklyAddDays_(ws, 6), label: weeklyLabel_(ws), cafeOk: cafe.ok, orders: cafe.orders, channels: {} };
  WEEKLY_CHANNELS.forEach(function (ch) {
    let rev = 0, ord = 0, n = 0;
    Object.keys(cafe.days).forEach(function (d) {
      if (d < ws || d > out.weekEnd) return;
      const c = cafe.days[d][ch.key === 'gonggu' ? 'gonggu' : 'normal'];
      if (!c) return;
      if (ch.key === 'cafe_normal' || ch.key === 'gonggu') { rev += c.ordered; ord += c.orders; n++; }
    });
    out.channels[ch.label] = { revenue: rev, orders: ord, days: n };
  });
  Logger.log(JSON.stringify(out));
  return out;
}

/* ── 9. 지난 주차 자사몰 다시 계산(편집기에서 손으로 실행) ─────────
 *  실결제 → 주문금액 기준 전환(2026-12-23)용. fromYmd(월요일)부터 오늘까지 자사몰 일반·태원빠 공구 자동 행의
 *  매출·주문·수량·수수료만 다시 적는다. 광고비·수동 입력 행·쿠팡·스마트스토어는 건드리지 않는다. */

function weeklyRebaseCafeRows_(data, cafeDays, fromYmd, today, now) {
  const fees = weeklyFees_(data);
  const log = [];
  (data.records || []).forEach(function (r) {
    if (!r || !r.autoSync || (r.channelKey !== 'cafe_normal' && r.channelKey !== 'gonggu')) return;
    if (!r.weekStart || r.weekStart < fromYmd || r.weekStart > today) return;
    const daily = {};
    let revenue = 0, orders = 0, units = 0;
    for (let i = 0; i < 7; i++) {
      const d = weeklyAddDays_(r.weekStart, i);
      if (d > today) break;
      const c = (cafeDays[d] || {})[r.channelKey === 'gonggu' ? 'gonggu' : 'normal'] || { orders: 0, ordered: 0, items: 0 };
      daily[d] = { orders: c.orders, revenue: c.ordered, qty: c.items };
      revenue += c.ordered; orders += c.orders; units += c.items;
    }
    log.push({ period: r.period, channel: r.channel, before: r.revenue, after: revenue, ordersBefore: r.orders, ordersAfter: orders });
    const rate = weeklyFeeRate_(fees, r.channel);
    r.daily = daily; r.revenue = revenue; r.orders = orders; r.units = units;
    r.feeRate = rate; r.feeCost = Math.round(revenue * rate / 100); r.netSettlement = revenue - r.feeCost;
    r.basis = weeklyBasis_(r.channelKey);
    r.updatedAt = Utilities.formatDate(now, 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
  });
  return log;
}

function weeklyRebaseDecember(save) {
  const from = '2026-11-30', now = new Date(), today = weeklyYmd_(now);
  const cafe = weeklyCafePull_(from, today);
  if (!cafe.ok || !cafe.orders) throw Error('카페24 주문을 읽지 못해 중단했습니다. ' + cafe.error);
  const st = readRaw_();
  if (!st.data) throw Error('원장 데이터가 없습니다.');
  const data = JSON.parse(JSON.stringify(st.data));
  const log = weeklyRebaseCafeRows_(data, cafe.days, from, today, now);
  const out = { saved: false, orders: cafe.orders, rows: log };
  if (save === true) {
    if (readRaw_().revision !== st.revision) throw Error('그 사이 원장이 바뀌었습니다. 다시 실행해 주세요.');
    out.revision = weeklySaveState_(data).revision;
    out.saved = true;
  }
  Logger.log('REBASE ' + JSON.stringify(out));
  return out;
}
function weeklyRebaseDecemberApply() { return weeklyRebaseDecember(true); }

// 자사몰을 네이버/카카오/일반으로 나눌 수 있는지 확인용: 최근 30일 결제 표기 조합별 건수·금액만 적는다(고객 정보 없음).
function weeklyPayProbe() {
  const today = weeklyYmd_(new Date()), map = {};
  cafe24FetchOrdersSafe_(weeklyAddDays_(today, -29), today).forEach(function (o) {
    if (cafe24IsCanceled_(o)) return;
    const k = JSON.stringify([o.order_place_id, o.order_place_name, o.payment_gateway_names || o.payment_gateway_name, o.payment_method, o.payment_method_name, o.easypay_name]);
    const m = map[k] || (map[k] = { n: 0, ordered: 0, paid: 0 }), a = cafe24OrderAmounts_(o);
    m.n++; m.ordered += a.ordered; m.paid += a.paid;
  });
  Logger.log('PAYPROBE ' + JSON.stringify(map, null, 1));
  return map;
}
