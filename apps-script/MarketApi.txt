/** MOYRE Business OS · 쿠팡 + 스마트스토어 실시간 연동 (MarketApi v1.1)
 *  - 모든 외부 호출은 Lightsail 중계 서버(https://15.165.220.18.sslip.io)를 거친다.
 *    쿠팡 HMAC 서명·네이버 bcrypt 서명은 서버에서만 계산하고, 키는 서버 secrets.enc(암호문)에만 있다.
 *  - PROXY_URL / PROXY_AUTH_TOKEN 은 코드에 하드코딩하지 않고 스크립트 속성에만 둔다.
 *  - 5분 트리거 marketSyncJob · 오너 전용 [지금 동기화] syncChannelsNow
 *  - 읽기 readChannelsRealtime 은 로그인한 모든 계정(owner/taewon/manager) 허용
 *
 *  v1.1 (2026-12-06) — "쿠팡이 화면에서 사라지는" 장애 방어
 *   · 원인: 쿠팡 8일 요약이 48회 업스트림 호출로 40~55초 걸려 중계 서버 앞단(nginx 60초)이 504 를
 *     돌려주고, marketSyncJob 이 그 채널을 통째로 빼고 스냅샷을 덮어써 쿠팡 카드가 사라졌다.
 *   · marketGet_ 은 5xx·429·네트워크 오류를 최대 3회 재시도(4xx 는 재시도 없음).
 *   · 한 채널만 실패하면 그 채널만 이전 정상 스냅샷을 그대로 이어받아(stale 표시) 보여준다.
 *   · 두 채널이 모두 실패하면 스냅샷을 덮어쓰지 않고 이전 정상 값을 유지한다.
 *   · 이전 자료도 없으면 빈 채널이라도 넣어 화면에서 조용히 사라지지 않게 한다.
 */

const MARKET_SHEET = '__MOYRE_MARKET';
const MARKET_CACHE_KEY = 'MARKET_SNAPSHOT';
const MARKET_CACHE_SEC = 21600;
const MARKET_STATUS_KO = {
  ACCEPT: '결제완료', INSTRUCT: '상품준비중', DEPARTURE: '배송지시',
  DELIVERING: '배송중', FINAL_DELIVERY: '배송완료', NONE_TRACKING: '직접배송'
};
const NAVER_STATUS_ORDER = ['PAYED', 'DELIVERING', 'DELIVERED', 'PURCHASE_DECIDED', 'CANCELED', 'RETURNED'];

/* ── 0. 공통 ────────────────────────────────────────────── */

function marketProps_() { return PropertiesService.getScriptProperties(); }

function marketProxy_() {
  const p = marketProps_();
  const url = String(p.getProperty('PROXY_URL') || '').replace(/\/+$/, '');
  const token = String(p.getProperty('PROXY_AUTH_TOKEN') || '').trim();
  if (!url || !token) throw Error('중계 서버 설정이 없습니다. PROXY_URL / PROXY_AUTH_TOKEN 스크립트 속성을 확인하세요.');
  return { url: url, token: token };
}

// 중계 서버 GET — 5xx·429·네트워크 예외만 최대 tries 회 재시도한다(401 같은 4xx 는 즉시 실패).
function marketGet_(path, tries) {
  const cfg = marketProxy_();
  const max = Math.max(1, Number(tries) || 3);
  let lastErr = null;
  for (let i = 0; i < max; i++) {
    let retryable = true;
    try {
      const res = UrlFetchApp.fetch(cfg.url + path, {
        method: 'get',
        headers: { 'X-Proxy-Token': cfg.token, Accept: 'application/json' },
        muteHttpExceptions: true,
        followRedirects: true
      });
      const code = res.getResponseCode();
      const text = res.getContentText();
      let json; try { json = JSON.parse(text); } catch (e) { json = null; }
      if (code === 429 || code >= 500) {
        lastErr = Error('중계 서버 오류(' + code + ') ' + path + ': 일시 장애');
      } else if (code >= 300 || !json) {
        lastErr = Error('중계 서버 오류(' + code + ') ' + path + ': ' + text.slice(0, 200));
        retryable = false;
      } else {
        return json;
      }
    } catch (e) {
      lastErr = e;   // UrlFetchApp 타임아웃·DNS 등 → 재시도
    }
    if (!retryable || i === max - 1) break;
    Utilities.sleep(3000 * (i + 1));
  }
  throw lastErr || Error('중계 서버 호출 실패: ' + path);
}

function marketYmd_(d) { return Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd'); }
function marketNum_(v) {
  if (v === null || v === undefined) return 0;
  const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? 0 : n;
}
function marketKst_(d) { return Utilities.formatDate(d || new Date(), 'Asia/Seoul', 'MM-dd HH:mm'); }
function marketWin_() { return { orders: 0, revenue: 0, qty: 0 }; }

/* 채널 하나가 이번 수집에 실패했을 때 쓸 채널 객체.
 *  - 이전 정상 자료가 있으면 그 daily 를 그대로 이어받아 오늘/어제/7일 창만 다시 계산한다(stale=true).
 *  - 이전 자료도 없으면 빈 채널을 만들어 넣는다 — 그래야 화면에서 카드가 사라지지 않고 '지연'으로 보인다.
 */
function marketCarryChannel_(prev, key, label, msg, today) {
  const old = prev && prev.channels && prev.channels[key];
  if (old && (old.daily || []).length) {
    const w = marketWindows_(old.daily || [], today);
    return Object.assign({}, old, {
      ok: false, stale: true, degraded: true, staleReason: String(msg || ''),
      staleFrom: old.syncedAtKst || (prev && prev.syncedAtKst) || '',
      today: w.today, yday: w.yday, d7: w.d7,
      errors: (old.errors || []).concat([String(msg || '')])
    });
  }
  return {
    key: key, label: label, ok: false, stale: true, degraded: true,
    staleReason: String(msg || ''), syncedAtKst: '',
    today: marketWin_(), yday: marketWin_(), d7: marketWin_(),
    daily: [], prodDays: {}, status: [], products: [], soldout: [], low: [],
    errors: [String(msg || '')]
  };
}
function marketAdd_(w, r) { w.orders += marketNum_(r.orders); w.revenue += marketNum_(r.revenue); w.qty += marketNum_(r.qty); }

// 일별 배열 → 오늘 / 어제 / 최근 7일(어제까지, 카페24 탭과 같은 창)
function marketWindows_(daily, today) {
  const t0 = new Date(today + 'T00:00:00+09:00').getTime();
  const y = marketYmd_(new Date(t0 - 86400000));
  const from = marketYmd_(new Date(t0 - 7 * 86400000));
  const out = { today: marketWin_(), yday: marketWin_(), d7: marketWin_() };
  (daily || []).forEach(function (r) {
    if (r.d === today) marketAdd_(out.today, r);
    if (r.d === y) marketAdd_(out.yday, r);
    if (r.d >= from && r.d <= y) marketAdd_(out.d7, r);
  });
  return out;
}

/* ── 품목(상품)별 판매 수량 ─────────────────────────────────
 *  채널마다 내려오는 모양이 달라서 prodDays = { 'YYYY-MM-DD': [{name, qty, amount}] } 로 통일한다.
 *  쿠팡=중계 서버 products_by_date, 네이버=주문 items(상품명·수량·결제금액), 자사몰=카페24 productDaily.
 */

function marketProdLabel_(name, option) {
  const n = String(name || '').trim() || '(이름없음)';
  const o = String(option || '').trim();
  if (!o || o === '기본') return n;
  const opt = o.replace(/^\[필수\]\s*옵션을\s*선택해\s*주세요\.?\s*=?\s*/, '').trim() || o;
  return n + ' / ' + opt;
}

// 화면용 제품군 분류 — 상품명·옵션명에 실제로 들어 있는 말만 보고 나눈다(추정 판매 데이터 아님)
function marketProdGroup_(label) {
  const s = String(label || '');
  if (/세트|SET|쟁여|\+/.test(s)) return '세트';
  if (/노워시|트리트먼트|헤어팩/.test(s)) return '트리트먼트';
  if (/텍스처|스프레이|픽서/.test(s)) return '텍스처라이저';
  if (/샴푸/.test(s)) return '샴푸';
  return '기타';
}

function marketProdPush_(box, day, label, qty, amount) {
  if (!day) return;
  const d = box[day] || (box[day] = {});
  const row = d[label] || (d[label] = { name: label, qty: 0, amount: 0 });
  row.qty += marketNum_(qty);
  row.amount += marketNum_(amount);
}

function marketProdBatches_(box) {
  const out = {};
  Object.keys(box || {}).forEach(function (d) {
    out[d] = Object.keys(box[d]).map(function (k) { return box[d][k]; });
  });
  return out;
}

/* ── 시간대별(00~23시 KST) ──────────────────────────────────
 *  채널마다 모양이 달라서 hourlyDays = { 'YYYY-MM-DD': { 'HH': {orders, revenue, qty} } } 로 통일한다.
 *  쿠팡 = 중계 서버 hourly_by_date, 스마트스토어 = 주문 items 의 payment_at(KST +09:00),
 *  자사몰 = 카페24 스냅샷 hourlyDays. 매출 기준은 각 채널 일별 매출과 같다
 *  (자사몰=주문금액, 쿠팡=결제금액(상품가+배송비), 스마트스토어=결제금액, 취소·반품 제외).
 */
function marketHourlyPush_(box, day, hour, orders, revenue, qty) {
  const hh = String(hour === null || hour === undefined ? '' : hour).replace(/[^0-9]/g, '');
  if (!day || hh.length !== 2) return;
  const d = box[day] || (box[day] = {});
  const row = d[hh] || (d[hh] = { orders: 0, revenue: 0, qty: 0 });
  row.orders += marketNum_(orders);
  row.revenue += marketNum_(revenue);
  row.qty += marketNum_(qty);
}

// chans(3채널) 의 hourlyDays 를 오늘 / 어제 / 최근 7일(어제까지) 00~23시 배열로 합산
function marketHourlyWindows_(chans, today) {
  const t0 = new Date(today + 'T00:00:00+09:00').getTime();
  const yday = marketYmd_(new Date(t0 - 86400000));
  const from7 = marketYmd_(new Date(t0 - 7 * 86400000));
  function emptyHours() {
    const out = [];
    for (let h = 0; h < 24; h++) out.push({ h: (h < 10 ? '0' : '') + h, orders: 0, revenue: 0, qty: 0, ch: {} });
    return out;
  }
  function build(test) {
    const hours = emptyHours();
    const idx = {};
    hours.forEach(function (e, i) { idx[e.h] = i; });
    (chans || []).forEach(function (c) {
      const hd = c.hourlyDays || {};
      Object.keys(hd).forEach(function (d) {
        if (!test(d)) return;
        Object.keys(hd[d] || {}).forEach(function (h) {
          const hh = ('0' + String(h).replace(/[^0-9]/g, '')).slice(-2);
          const i = idx[hh];
          if (i === undefined) return;
          const r = hd[d][h] || {};
          const e = hours[i];
          const o = marketNum_(r.orders), rev = marketNum_(r.revenue), q = marketNum_(r.qty);
          const ce = e.ch[c.key] || (e.ch[c.key] = { orders: 0, revenue: 0, qty: 0 });
          ce.orders += o; ce.revenue += rev; ce.qty += q;
          e.orders += o; e.revenue += rev; e.qty += q;
        });
      });
    });
    return hours;
  }
  return {
    today: { date: today, hours: build(function (d) { return d === today; }) },
    yday: { date: yday, hours: build(function (d) { return d === yday; }) },
    d7: { from: from7, to: yday, days: 7, hours: build(function (d) { return d >= from7 && d <= yday; }) }
  };
}

/* ── 1. 쿠팡 ────────────────────────────────────────────── */

function marketFetchCoupang_(days) {
  const orders = marketGet_('/coupang/orders/summary?days=' + days);
  const byDate = orders.by_date || {};
  const daily = Object.keys(byDate).sort().map(function (d) {
    const r = byDate[d] || {};
    return { d: d, orders: marketNum_(r.orders), revenue: marketNum_(r.total_amount), qty: marketNum_(r.qty) };
  });
  // 시간대별: 서버가 같은 수집 결과로 계산한 hourly_by_date 를 그대로 쓴다(추가 호출 없음)
  const hourlyDays = {};
  const hbd = orders.hourly_by_date || {};
  Object.keys(hbd).forEach(function (d) {
    Object.keys(hbd[d] || {}).forEach(function (h) {
      const r = hbd[d][h] || {};
      marketHourlyPush_(hourlyDays, d, h, r.orders, r.total_amount, r.qty);
    });
  });
  // 품목별 수량: 서버가 같은 수집 결과로 계산한 products_by_date 를 그대로 쓴다(추가 호출 없음)
  const prodDayMap = {};
  const pbd = orders.products_by_date || {};
  Object.keys(pbd).forEach(function (d) {
    (pbd[d] || []).forEach(function (p) {
      marketProdPush_(prodDayMap, d, String(p.product || '(이름없음)').trim(), p.qty, p.amount);
    });
  });
  const status = Object.keys(MARKET_STATUS_KO).map(function (code) {
    const b = (orders.by_status || {})[code] || {};
    return { code: code, label: MARKET_STATUS_KO[code], count: marketNum_(b.orders), amount: marketNum_(b.total_amount) };
  });
  let products = [], soldout = [], low = [];
  try {
    const res = marketGet_('/coupang/products?stock=true');
    products = (res.products || []).map(function (p) {
      const opts = (p.stock || []).map(function (s) {
        const state = s.state || '';
        return {
          option: s.item_name || '기본', stock: marketNum_(s.amount_in_stock),
          state: state, price: marketNum_(s.sale_price)
        };
      });
      opts.forEach(function (o) {
        const label = (p.sellerProductName || '(이름없음)') + ' / ' + o.option;
        if (o.state === '품절') soldout.push({ label: label, stock: o.stock });
        else if (o.state === '판매중' && o.stock <= 10) low.push({ label: label, stock: o.stock });
      });
      return {
        id: p.sellerProductId, name: p.sellerProductName, status: p.statusName || '',
        options: opts, summary: p.stock_summary || null
      };
    });
  } catch (e) {
    products = [];
  }
  return {
    key: 'coupang', label: '쿠팡', ok: orders.ok !== false,
    syncedAtKst: marketKst_(new Date()),
    daily: daily, status: status, products: products,
    prodDays: marketProdBatches_(prodDayMap),
    hourlyDays: hourlyDays,
    soldout: soldout, low: low,
    errors: (orders.errors || []).length ? ['쿠팡 주문 오류 ' + orders.errors.length + '건'] : []
  };
}

/* ── 2. 스마트스토어(네이버) ────────────────────────────── */

function marketFetchNaver_(days) {
  const orders = marketGet_('/naver/orders?days=' + days);
  const dayMap = {};
  const prodDayMap = {};
  const hourMap = {};   // 'YYYY-MM-DD' → 'HH' → {orders, revenue, qty, orderIds}
  (orders.items || []).forEach(function (it) {
    // payment_at 은 네이버가 '2026-12-13T23:05:33.438+09:00' 형식(KST)으로 준다 → 앞 10자=날짜, 11~13자=시
    const paidAt = String(it.payment_at || '');
    const d = paidAt.slice(0, 10);
    if (!d) return;
    if (it.status === 'CANCELED' || it.status === 'RETURNED') return;
    const m = dayMap[d] || (dayMap[d] = { d: d, orders: 0, revenue: 0, qty: 0, orderIds: {} });
    m.orders += 1;
    m.revenue += marketNum_(it.paid_amount);
    m.qty += marketNum_(it.qty);
    if (it.order_id) m.orderIds[it.order_id] = 1;
    const hh = paidAt.slice(11, 13);
    if (/^[0-9]{2}$/.test(hh)) {
      const hd = hourMap[d] || (hourMap[d] = {});
      const b = hd[hh] || (hd[hh] = { orders: 0, revenue: 0, qty: 0, orderIds: {} });
      b.orders += 1;
      b.revenue += marketNum_(it.paid_amount);
      b.qty += marketNum_(it.qty);
      if (it.order_id) b.orderIds[it.order_id] = 1;
    }
    marketProdPush_(prodDayMap, d, String(it.product || '(이름없음)').trim(), it.qty, it.paid_amount);
  });
  // 주문 건수는 order_id 중복 제거(같은 주문의 상품주문이 여러 줄일 수 있다)
  const hourlyDays = {};
  Object.keys(hourMap).forEach(function (d) {
    hourlyDays[d] = {};
    Object.keys(hourMap[d]).forEach(function (h) {
      const b = hourMap[d][h];
      hourlyDays[d][h] = { orders: Object.keys(b.orderIds).length || b.orders, revenue: b.revenue, qty: b.qty };
    });
  });
  const daily = Object.keys(dayMap).sort().map(function (d) {
    const m = dayMap[d];
    return { d: d, orders: Object.keys(m.orderIds).length || m.orders, revenue: m.revenue, qty: m.qty };
  });
  const status = NAVER_STATUS_ORDER.map(function (code) {
    const b = (orders.by_status || {})[code] || {};
    return {
      code: code, label: ({ PAYED: '결제완료', DELIVERING: '배송중', DELIVERED: '배송완료', PURCHASE_DECIDED: '구매확정', CANCELED: '취소', RETURNED: '반품' })[code] || code,
      count: marketNum_(b.product_orders), amount: marketNum_(b.paid_amount)
    };
  });
  let products = [], soldout = [], low = [];
  try {
    const res = marketGet_('/naver/products');
    products = (res.products || []).map(function (p) {
      return {
        id: p.channel_product_no, name: p.name, status: p.status_ko || p.status,
        stock: marketNum_(p.stock_quantity), price: marketNum_(p.discounted_price || p.sale_price), options: []
      };
    });
    products.forEach(function (p) {
      if (p.status === '품절' || (p.status === '판매중' && p.stock <= 0)) soldout.push({ label: p.name, stock: p.stock });
      else if (p.status === '판매중' && p.stock <= 10) low.push({ label: p.name, stock: p.stock });
    });
  } catch (e) {
    products = [];
  }
  return {
    key: 'naver', label: '스마트스토어', ok: orders.ok !== false,
    syncedAtKst: marketKst_(new Date()),
    daily: daily, status: status, products: products,
    prodDays: marketProdBatches_(prodDayMap),
    hourlyDays: hourlyDays,
    soldout: soldout, low: low,
    errors: (orders.errors || []).length ? ['네이버 주문 오류 ' + orders.errors.length + '건'] : []
  };
}

/* ── 3. 동기화·저장 ─────────────────────────────────────── */

function marketSyncJob() {
  const days = 8;                       // 오늘 + 어제까지 7일
  const now = new Date();
  const today = marketYmd_(now);
  const prev = marketLoad_();           // 직전 정상 스냅샷 — 한 채널이 실패해도 이걸로 메운다
  const errors = [], channels = {}, carried = [];

  try {
    channels.coupang = marketFetchCoupang_(days);
  } catch (e) {
    errors.push('쿠팡: ' + e.message);
    channels.coupang = marketCarryChannel_(prev, 'coupang', '쿠팡', e.message, today);
    carried.push('쿠팡');
  }
  try {
    channels.naver = marketFetchNaver_(days);
  } catch (e) {
    errors.push('스마트스토어: ' + e.message);
    channels.naver = marketCarryChannel_(prev, 'naver', '스마트스토어', e.message, today);
    carried.push('스마트스토어');
  }
  ['coupang', 'naver'].forEach(function (k) {
    const c = channels[k];
    if (!c) return;
    if (!c.syncedAtKst) c.syncedAtKst = marketKst_(now);
    const w = marketWindows_(c.daily || [], today);
    c.today = w.today;
    c.yday = w.yday;
    c.d7 = w.d7;
  });
  const snap = {
    ok: errors.length === 0,
    syncedAt: now.toISOString(),
    syncedAtKst: marketKst_(now),
    today: today,
    channels: channels,
    carried: carried,
    errors: errors
  };

  // 두 채널이 모두 실패했고 이전 정상 스냅샷이 있으면 → 덮어쓰지 않는다(화면 유지).
  if (carried.length === 2 && prev && prev.channels) {
    const keep = Object.assign({}, prev);
    keep.lastAttemptAtKst = snap.syncedAtKst;
    keep.carried = carried;
    keep.errors = errors.concat(prev.errors || []).slice(0, 5);
    return keep;
  }

  marketSave_(snap);
  return snap;
}

function marketSave_(obj) {
  const json = JSON.stringify(obj);
  try { CacheService.getScriptCache().put(MARKET_CACHE_KEY, json, MARKET_CACHE_SEC); } catch (e) { }
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(MARKET_SHEET);
  if (!sh) { sh = ss.insertSheet(MARKET_SHEET); sh.hideSheet(); }
  sh.clearContents();
  const chunk = 45000, parts = [];
  for (let i = 0; i < json.length; i += chunk) parts.push([json.slice(i, i + chunk)]);
  if (parts.length) sh.getRange(1, 1, parts.length, 1).setValues(parts);
  return json.length;
}

function marketLoad_() {
  try {
    const hit = CacheService.getScriptCache().get(MARKET_CACHE_KEY);
    if (hit) return JSON.parse(hit);
  } catch (e) { }
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sh = ss.getSheetByName(MARKET_SHEET);
  if (!sh) return null;
  const last = sh.getLastRow();
  if (last < 1) return null;
  const vals = sh.getRange(1, 1, last, 1).getValues().map(function (r) { return r[0]; }).join('');
  try { return JSON.parse(vals); } catch (e) { return null; }
}

/* ── 4. 3채널 병합 ──────────────────────────────────────── */

function marketCafe24Channel_(cafe, today) {
  if (!cafe || !cafe.ok) {
    return { key: 'cafe24', label: '자사몰', ok: false, reason: cafe ? '동기화 자료 없음' : '동기화 전', today: marketWin_(), yday: marketWin_(), d7: marketWin_(), daily: [], prodDays: {}, hourlyDays: {}, status: [], soldout: [], low: [] };
  }
  const daily = (cafe.daily || []).map(function (r) {
    // 자사몰 매출은 '취소·반품 제외' 기준 — Cafe24 일별 표의 취소·반품 몫을 뺀다(시간대 집계와 같은 기준).
    const canceledOrders = marketNum_(r.canceledOrders), canceledItems = marketNum_(r.canceledItems), canceledOrdered = marketNum_(r.canceledOrdered);
    return {
      d: r.d,
      orders: Math.max(0, marketNum_(r.orders) - canceledOrders),
      revenue: Math.max(0, marketNum_(r.ordered) - canceledOrdered),
      paid: marketNum_(r.paid),
      qty: Math.max(0, marketNum_(r.items) - canceledItems)
    };
  });
  const w = marketWindows_(daily, today);
  const st = cafe.stock || {};
  const prodBox = {};
  (cafe.productDaily || []).forEach(function (r) {
    marketProdPush_(prodBox, String(r.d || '').slice(0, 10), marketProdLabel_(r.name, r.option), r.qty, r.revenue);
  });
  // 시간대별: 카페24 스냅샷 hourlyDays(최근 8일, 취소·반품 제외, 주문금액 기준)
  const hourlyDays = {};
  const chd = cafe.hourlyDays || {};
  Object.keys(chd).forEach(function (d) {
    Object.keys(chd[d] || {}).forEach(function (h) {
      const r = chd[d][h] || {};
      marketHourlyPush_(hourlyDays, d, h, r.orders, r.revenue, r.qty);
    });
  });
  return {
    key: 'cafe24', label: '자사몰', ok: true,
    today: w.today, yday: w.yday, d7: w.d7, daily: daily,
    prodDays: marketProdBatches_(prodBox),
    hourlyDays: hourlyDays,
    syncedAtKst: cafe.syncedAtKst || '',
    status: (cafe.logistics || []).map(function (l) { return { code: l.code, label: l.label, count: marketNum_(l.count) }; }),
    products: (cafe.products || []).slice(0, 15).map(function (p) { return { name: p.name, option: p.option, qty: p.qty, revenue: p.revenue }; }),
    soldout: (st.soldout || []).slice(0, 20), low: (st.low || []).slice(0, 20),
    unmanaged: (st.unmanaged || []).length
  };
}

function marketMerge_(cafe, market) {
  const today = market ? market.today : marketYmd_(new Date());
  const chans = [marketCafe24Channel_(cafe, today)];
  if (market && market.channels) {
    ['coupang', 'naver'].forEach(function (k) {
      if (market.channels[k]) chans.push(market.channels[k]);
    });
  }
  const combined = { today: marketWin_(), yday: marketWin_(), d7: marketWin_() };
  chans.forEach(function (c) {
    ['today', 'yday', 'd7'].forEach(function (w) {
      if (!c[w]) return;
      combined[w].orders += marketNum_(c[w].orders);
      combined[w].revenue += marketNum_(c[w].revenue);
      combined[w].qty += marketNum_(c[w].qty);
    });
  });
  const t0 = new Date(today + 'T00:00:00+09:00').getTime();
  const yday = marketYmd_(new Date(t0 - 86400000));
  const from7 = marketYmd_(new Date(t0 - 7 * 86400000));
  const prod = marketProductSummary_(chans, today, yday, from7);
  return {
    ok: true,
    today: today,
    ydayDate: yday,
    d7From: from7,
    basis: '매출 = 자사몰 주문금액 / 쿠팡·스마트스토어 결제금액 (취소·반품 제외)',
    cafe24SyncedAtKst: (cafe && cafe.syncedAtKst) || '',
    marketSyncedAtKst: (market && market.syncedAtKst) || '',
    channels: chans,
    combined: combined,
    hourly: marketHourlyWindows_(chans, today),
    productLines: prod.lines,
    productGroups: prod.groups,
    errors: (market && market.errors) || [],
    cafe24: cafe || null
  };
}

// 3채널 prodDays 를 품목 단위로 합친다 — 오늘 / 어제 / 최근 7일(어제까지)
function marketProductSummary_(chans, today, yday, from7) {
  const map = {};
  chans.forEach(function (c) {
    const pd = c.prodDays || {};
    Object.keys(pd).forEach(function (d) {
      if (!d) return;
      (pd[d] || []).forEach(function (r) {
        const label = String(r.name || '(이름없음)').trim();
        const e = map[label] || (map[label] = {
          name: label, group: marketProdGroup_(label),
          qtyToday: 0, qtyYday: 0, qty7: 0, rev7: 0, ch: {}
        });
        const qty = marketNum_(r.qty), amt = marketNum_(r.amount);
        if (d === today) e.qtyToday += qty;
        if (d === yday) e.qtyYday += qty;
        if (d >= from7 && d <= yday) {
          e.qty7 += qty; e.rev7 += amt;
          const ce = e.ch[c.key] || (e.ch[c.key] = { qty: 0, rev: 0 });
          ce.qty += qty; ce.rev += amt;
        }
      });
    });
  });
  const lines = Object.keys(map).map(function (k) { return map[k]; })
    .sort(function (a, b) { return (b.qty7 - a.qty7) || (b.rev7 - a.rev7); });
  const gm = {};
  lines.forEach(function (l) {
    const g = gm[l.group] || (gm[l.group] = { group: l.group, qtyToday: 0, qtyYday: 0, qty7: 0, rev7: 0, lines: 0 });
    g.qtyToday += l.qtyToday; g.qtyYday += l.qtyYday; g.qty7 += l.qty7; g.rev7 += l.rev7; g.lines += 1;
  });
  const groups = Object.keys(gm).map(function (k) { return gm[k]; })
    .sort(function (a, b) { return (b.qty7 - a.qty7) || (b.rev7 - a.rev7); });
  return { lines: lines.slice(0, 30), groups: groups };
}

/* ── 5. doPost 액션 ─────────────────────────────────────── */

// 조회: 로그인한 모든 계정(owner/taewon/manager)
function readChannelsRealtime(token) {
  if (typeof cafe24User_ === 'function') cafe24User_(token); else if (!token) throw Error('로그인이 필요합니다.');
  return marketMerge_((typeof cafe24Load_ === 'function') ? cafe24Load_() : null, marketLoad_());
}

// 동기화: 오너 전용 — 카페24 + 쿠팡 + 스마트스토어를 함께 갱신
function syncChannelsNow(token) {
  if (typeof cafe24Owner_ === 'function') cafe24Owner_(token); else if (!token) throw Error('로그인이 필요합니다.');
  const errors = [];
  try { cafe24SyncJob(); } catch (e) { errors.push('카페24: ' + e.message); }
  try { marketSyncJob(); } catch (e) { errors.push('마켓: ' + e.message); }
  const out = readChannelsRealtime(token);
  out.syncErrors = errors;
  return out;
}

// 최초 1회 설정: 중계 서버 주소·토큰 저장 + 5분 트리거 등록 + 첫 동기화 (오너 전용)
function marketSetup(token, proxyUrl, proxyToken) {
  if (typeof cafe24Owner_ === 'function') cafe24Owner_(token); else if (!token) throw Error('로그인이 필요합니다.');
  const p = marketProps_();
  if (proxyUrl) p.setProperty('PROXY_URL', String(proxyUrl).replace(/\/+$/, ''));
  if (proxyToken) p.setProperty('PROXY_AUTH_TOKEN', String(proxyToken).trim());
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'marketSyncJob') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('marketSyncJob').timeBased().everyMinutes(5).create();
  let snap = null, err = null;
  try { snap = marketSyncJob(); } catch (e) { err = e.message; }
  return {
    ok: !err,
    proxyUrl: p.getProperty('PROXY_URL') || '',
    hasToken: !!p.getProperty('PROXY_AUTH_TOKEN'),
    triggers: ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'marketSyncJob'; }).length,
    syncedAtKst: snap ? snap.syncedAtKst : '',
    today: snap ? snap.today : '',
    channels: snap ? Object.keys(snap.channels).map(function (k) { return k + (snap.channels[k].ok ? ':OK' : ':ERR'); }) : [],
    errors: (snap && snap.errors) || [],
    error: err
  };
}
