/** MOYRE Business OS · 주간(월~일) 자동 연동 원장 + 채널 수수료 + 품절 알림 (WeeklyAuto v1.0)
 *  - 경영 대시보드 원장(state.records)에 이번 주(월 00:00 ~ 일 23:59 KST) 실적을 자동 누적한다.
 *  - 채널: 자사몰 일반 · 태원빠 공구(P000000Z) · 쿠팡 · 스마트스토어 4개로 분리
 *  - 매출 기준: 실결제(자사몰 actual_order_amount.payment_amount, 쿠팡·스마트스토어 결제금액), 취소·반품 제외
 *  - 수동 입력 주차(autoSync 없음)는 절대 건드리지 않고, 자동 주차의 광고비(adSpend)는 보존한다.
 *  - 채널별 판매수수료율은 state.settings.channelFees (대시보드에서 수정), 없으면 아래 기본값
 *  - 품절·재고부족 카톡 알림: 상품별 1일 1회 + 악화(부족→품절) 시 1회 추가, 최대 5분 주기 중복 방지
 */

const WEEKLY_FEE_DEFAULT = {
  '자사몰 일반': 3.0,
  '태원빠 공구': 3.0,
  '쿠팡': 10.8,
  '스마트스토어': 5.5,
  '네이버': 5.5,
  '기타': 0
};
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

/* ── 2. 수수료율 ────────────────────────────────────────── */

function weeklyFees_(data) {
  const saved = (data && data.settings && data.settings.channelFees) || {};
  const out = {};
  Object.keys(WEEKLY_FEE_DEFAULT).forEach(function (k) {
    const v = Number(saved[k]);
    out[k] = Number.isFinite(v) && v >= 0 ? v : WEEKLY_FEE_DEFAULT[k];
  });
  return out;
}

function weeklyFeeRate_(fees, channel) {
  const v = Number(fees[channel]);
  return Number.isFinite(v) && v >= 0 ? v : (WEEKLY_FEE_DEFAULT[channel] || 0);
}

/* ── 3. 일별 채널 인덱스 ────────────────────────────────── */

// { cafe_normal: { '2026-12-01': {orders, revenue, qty} }, gonggu: {...}, coupang: {...}, naver: {...} }
function weeklyDayIndex_(cafe, market) {
  const idx = {};
  const put = function (key, d, rec) {
    if (!d) return;
    if (!idx[key]) idx[key] = {};
    idx[key][d] = { orders: Number(rec.orders) || 0, revenue: Number(rec.revenue) || 0, qty: Number(rec.qty) || 0 };
  };
  ((cafe && cafe.dailyChannel) || []).forEach(function (row) {
    if (!row || !row.d) return;
    const n = row.normal || {};
    const g = row.gonggu || {};
    put('cafe_normal', row.d, { orders: n.orders, revenue: n.paid, qty: n.items });
    put('gonggu', row.d, { orders: g.orders, revenue: g.paid, qty: g.items });
  });
  const mk = (market && market.channels) || {};
  ['coupang', 'naver'].forEach(function (k) {
    const ch = mk[k];
    ((ch && ch.daily) || []).forEach(function (r) {
      put(k, r.d, { orders: r.orders, revenue: r.revenue, qty: r.qty });
    });
  });
  return idx;
}

/* ── 4. 주간 원장 병합 ──────────────────────────────────── */

function weeklyRowId_(weekStart, channelKey) {
  const i = WEEKLY_CHANNELS.map(function (c) { return c.key; }).indexOf(channelKey);
  const base = Number(String(weekStart).replace(/-/g, ''));
  return base * 10 + (i < 0 ? 9 : i);
}

function weeklyMergeRows_(data, cafe, market, now) {
  const notes = [];
  let changed = false;
  const today = weeklyYmd_(now);
  const weekStart = weeklyMonday_(now);
  const weekEnd = weeklyAddDays_(weekStart, 6);
  const fees = weeklyFees_(data);

  if (!data.settings) data.settings = {};
  if (!data.settings.channelFees) { data.settings.channelFees = fees; changed = true; }
  if (data.settings.stockAlertThreshold == null) { data.settings.stockAlertThreshold = WEEKLY_STOCK_DEFAULT; changed = true; }
  if (!Array.isArray(data.records)) data.records = [];

  const idx = weeklyDayIndex_(cafe, market);
  const minDay = weeklyAddDays_(today, -7);   // 8일 창(오늘 포함) 중 가장 이른 날
  const prevStart = weeklyAddDays_(weekStart, -7);
  const weeks = [{ start: weekStart, end: weekEnd }];
  if (prevStart >= minDay) weeks.push({ start: prevStart, end: weeklyAddDays_(prevStart, 6) });

  weeks.forEach(function (wk) {
    const label = weeklyLabel_(wk.start);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = weeklyAddDays_(wk.start, i);
      if (d > today) break;
      days.push(d);
    }
    WEEKLY_CHANNELS.forEach(function (ch) {
      const src = idx[ch.key] || {};
      const fresh = {};
      days.forEach(function (d) { if (src[d]) fresh[d] = src[d]; });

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
        const before = JSON.stringify([existing.revenue, existing.orders, existing.units, existing.feeRate, existing.feeCost, existing.daily, existing.period, existing.weekEnd]);
        existing.period = label;
        existing.date = wk.start;
        existing.weekEnd = wk.end;
        existing.channel = ch.label;
        existing.revenue = revenue;
        existing.orders = orders;
        existing.units = units;
        existing.feeRate = rate;
        existing.feeCost = feeCost;
        existing.netSettlement = revenue - feeCost;
        existing.daily = daily;
        existing.basis = '실결제';
        existing.autoSync = true;
        existing.updatedAt = updatedAt;
        if (typeof existing.adSpend !== 'number') existing.adSpend = Number(existing.adSpend) || 0;
        const after = JSON.stringify([existing.revenue, existing.orders, existing.units, existing.feeRate, existing.feeCost, existing.daily, existing.period, existing.weekEnd]);
        if (before !== after) changed = true;
      } else {
        data.records.push({
          id: weeklyRowId_(wk.start, ch.key),
          period: label,
          date: wk.start,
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
          basis: '실결제',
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

function weeklyLedgerSync() {
  const out = { ok: false, atKst: Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') };
  let cafe = null, market = null;
  try { if (typeof cafe24Load_ === 'function') cafe = cafe24Load_(); } catch (e) { out.cafeError = e.message; }
  try { if (typeof marketLoad_ === 'function') market = marketLoad_(); } catch (e) { out.marketError = e.message; }
  if (!cafe && !market) { out.skipped = '스냅샷 없음'; return out; }
  const st = readRaw_();
  if (!st.data) { out.skipped = '원장 데이터 없음'; return out; }

  const data = JSON.parse(JSON.stringify(st.data));
  const res = weeklyMergeRows_(data, cafe, market, new Date());
  out.weekStart = res.weekStart;
  out.weekEnd = res.weekEnd;
  out.changed = res.changed;
  out.notes = res.notes;
  out.rows = data.records.filter(function (r) { return r && r.autoSync && r.weekStart === res.weekStart; })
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

function weeklyStockItems_() {
  const items = [];
  let cafe = null, market = null;
  try { if (typeof cafe24Load_ === 'function') cafe = cafe24Load_(); } catch (e) { }
  try { if (typeof marketLoad_ === 'function') market = marketLoad_(); } catch (e) { }
  const st = (cafe && cafe.stock) || {};
  (st.stockAll || st.soldout || []).forEach(function (v) {
    items.push({ key: 'cafe24|' + v.label, channel: '자사몰', label: v.label, stock: Number(v.stock) || 0, soldout: !!v.soldout });
  });
  if (!st.stockAll) {
    (st.soldout || []).forEach(function (v) { items.push({ key: 'cafe24|' + v.label, channel: '자사몰', label: v.label, stock: Number(v.stock) || 0, soldout: true }); });
    (st.low || []).forEach(function (v) { items.push({ key: 'cafe24|' + v.label, channel: '자사몰', label: v.label, stock: Number(v.stock) || 0, soldout: false }); });
  }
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

function weeklyStockAlertJob() {
  const out = { ok: false, sent: false };
  let data = null;
  try { data = readRaw_().data; } catch (e) { out.error = e.message; return out; }
  const threshold = Number((data && data.settings && data.settings.stockAlertThreshold));
  const T = Number.isFinite(threshold) && threshold > 0 ? threshold : WEEKLY_STOCK_DEFAULT;
  out.threshold = T;

  const all = weeklyStockItems_();
  const watch = all.filter(function (it) { return it.soldout || it.stock <= T; });
  out.watch = watch.length;
  out.soldout = watch.filter(function (it) { return it.soldout; }).length;
  out.low = watch.filter(function (it) { return !it.soldout; }).length;

  const props = PropertiesService.getScriptProperties();
  let state = {};
  try { state = JSON.parse(props.getProperty(WEEKLY_STOCK_STATE) || '{}') || {}; } catch (e) { state = {}; }
  const today = weeklyYmd_(new Date());

  // 회복·판매중단 품목은 기록에서 제거해 다음 하락 때 다시 알린다
  const live = {};
  all.forEach(function (it) { if (it.soldout || it.stock <= T) live[it.key] = 1; });
  Object.keys(state).forEach(function (k) {
    if (!live[k]) delete state[k];
  });
  // 오래된 기록 정리
  Object.keys(state).forEach(function (k) {
    if (!state[k] || !state[k].d || state[k].d < weeklyAddDays_(today, -7)) delete state[k];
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

/* ── 8. 5분 동기화 후크 ────────────────────────────────── */

function weeklyAfterSync_() {
  const out = {};
  try { out.ledger = weeklyLedgerSync(); } catch (e) { out.ledger = { ok: false, error: e.message }; Logger.log('weekly ledger: ' + e.message); }
  try { out.stock = weeklyStockAlertJob(); } catch (e) { out.stock = { ok: false, error: e.message }; Logger.log('weekly stock: ' + e.message); }
  return out;
}

// 편집기에서 손으로 돌려보는 확인용(알림은 보내지 않음)
function weeklyPreview() {
  const cafe = (typeof cafe24Load_ === 'function') ? cafe24Load_() : null;
  const market = (typeof marketLoad_ === 'function') ? marketLoad_() : null;
  const idx = weeklyDayIndex_(cafe, market);
  const ws = weeklyMonday_(new Date());
  const out = { weekStart: ws, weekEnd: weeklyAddDays_(ws, 6), label: weeklyLabel_(ws), days: {} };
  WEEKLY_CHANNELS.forEach(function (ch) {
    const src = idx[ch.key] || {};
    let rev = 0, ord = 0, n = 0;
    Object.keys(src).forEach(function (d) {
      if (d < ws || d > out.weekEnd) return;
      rev += src[d].revenue; ord += src[d].orders; n++;
    });
    out.days[ch.label] = { revenue: rev, orders: ord, days: n };
  });
  Logger.log(JSON.stringify(out));
  return out;
}
