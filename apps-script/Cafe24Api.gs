/** MOYRE Business OS · Cafe24 실시간 연동 (Cafe24Api v1)
 *  - OAuth 2.0(authorization code) 토큰 발급 + refresh_token 자동 갱신
 *  - 주문/상품 조회 → 4개 카테고리 집계 스냅샷 저장(숨김시트 + 캐시)
 *  - 기존 Code.gs의 로그인/권한(authenticated_)을 그대로 사용한다.
 *  - 붙이는 doPost 액션: cafe24AuthUrl, cafe24Exchange, cafe24Probe,
 *    readCafe24Realtime, syncCafe24Now
 */

const CAFE24_MALL = 'moyre';
const CAFE24_API = 'https://moyre.cafe24api.com/api/v2';
const CAFE24_SITE = 'https://moyre.cafe24.com';
const CAFE24_REDIRECT = 'https://moyre.co.kr';
const CAFE24_SHEET = '__MOYRE_CAFE24';
const CAFE24_VER = '2025-06-01';

// 주문상태 코드 (몰에서 다른 코드가 오면 코드를 그대로 표기한다)
const CAFE24_STATUS = {
  N00: '주문접수', N10: '입금전', N20: '배송준비중', N21: '배송보류', N22: '배송대기',
  N30: '배송중', N40: '배송완료', N50: '주문취소', N51: '취소신청', N52: '취소처리중',
  N54: '취소완료', N60: '교환신청', N61: '교환처리중', N62: '교환완료',
  N70: '반품신청', N71: '반품처리중', N72: '반품완료', N80: '환불신청', N81: '환불처리중',
  N82: '환불완료', N90: '구매확정'
};
const CAFE24_CANCEL = { N50: 1, N51: 1, N52: 1, N54: 1, N80: 1, N81: 1, N82: 1 };

function cafe24Props_() { return PropertiesService.getScriptProperties(); }
function cafe24Now_() { return new Date(); }
function cafe24Ymd_(d) {
  return Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd');
}
function cafe24Num_(v) {
  if (v === null || v === undefined) return 0;
  const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? 0 : n;
}
function cafe24Owner_(token) {
  if (!token) return 'editor';
  const role = authenticated_(token);
  if (role !== 'owner') throw Error('오너 권한이 필요한 화면입니다.');
  return role;
}

/* ── 1. OAuth ───────────────────────────────────────────── */

function cafe24AuthUrl(token) {
  cafe24Owner_(token);
  const p = cafe24Props_();
  const cid = p.getProperty('CAFE24_CLIENT_ID');
  if (!cid) throw Error('CAFE24_CLIENT_ID 스크립트 속성이 없습니다.');
  const state = Utilities.getUuid().slice(0, 12);
  p.setProperty('CAFE24_STATE', state);
  return CAFE24_SITE + '/oauth/authorize?response_type=code'
    + '&client_id=' + encodeURIComponent(cid)
    + '&state=' + state
    + '&redirect_uri=' + encodeURIComponent(CAFE24_REDIRECT);
}

function cafe24Basic_() {
  const p = cafe24Props_();
  const cid = p.getProperty('CAFE24_CLIENT_ID');
  const sec = p.getProperty('CAFE24_CLIENT_SECRET');
  if (!cid || !sec) throw Error('카페24 Client ID/Secret 스크립트 속성이 필요합니다.');
  return 'Basic ' + Utilities.base64Encode(cid + ':' + sec, Utilities.Charset.UTF_8);
}

function cafe24TokenPost_(payload) {
  const res = UrlFetchApp.fetch(CAFE24_API + '/oauth/token', {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    headers: { Authorization: cafe24Basic_() },
    payload: payload,
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  let json; try { json = JSON.parse(text); } catch (e) { json = null; }
  if (code >= 300 || !json || !json.access_token) {
    throw Error('카페24 토큰 발급 실패(' + code + '): ' + text.slice(0, 300));
  }
  const p = cafe24Props_();
  p.setProperty('CAFE24_ACCESS_TOKEN', json.access_token);
  if (json.refresh_token) p.setProperty('CAFE24_REFRESH_TOKEN', json.refresh_token);
  const expAt = json.expires_at ? new Date(json.expires_at).getTime() : Date.now() + 7000 * 1000;
  p.setProperty('CAFE24_ACCESS_EXP', String(expAt));
  if (json.refresh_token_expires_at) p.setProperty('CAFE24_REFRESH_EXP', String(new Date(json.refresh_token_expires_at).getTime()));
  if (Array.isArray(json.scopes)) p.setProperty('CAFE24_SCOPES', json.scopes.join(','));
  return json.access_token;
}

// 최초 1회: 승인 후 moyre.co.kr 주소창의 code 값을 스크립트 속성 CAFE24_CODE 에 넣고 실행
function cafe24Exchange(token) {
  cafe24Owner_(token);
  const p = cafe24Props_();
  const code = p.getProperty('CAFE24_CODE');
  if (!code) throw Error('CAFE24_CODE 스크립트 속성에 승인 코드를 먼저 넣어주세요.');
  const t = cafe24TokenPost_({
    grant_type: 'authorization_code',
    code: code,
    redirect_uri: CAFE24_REDIRECT
  });
  p.deleteProperty('CAFE24_CODE');
  return { ok: true, access: t ? 'saved' : 'none', scopes: p.getProperty('CAFE24_SCOPES') || '' };
}

function cafe24Token_() {
  const p = cafe24Props_();
  const t = p.getProperty('CAFE24_ACCESS_TOKEN');
  const exp = Number(p.getProperty('CAFE24_ACCESS_EXP') || 0);
  if (t && Date.now() < exp - 180000) return t;
  const rt = p.getProperty('CAFE24_REFRESH_TOKEN');
  if (!rt) throw Error('카페24 인증이 없습니다. [카페24 인증]을 먼저 진행해 주세요.');
  return cafe24TokenPost_({ grant_type: 'refresh_token', refresh_token: rt });
}

function cafe24Get_(path) {
  const token = cafe24Token_();
  const res = UrlFetchApp.fetch(CAFE24_API + path, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    muteHttpExceptions: true
  });
  const text = res.getContentText();
  let json; try { json = JSON.parse(text); } catch (e) { json = null; }
  if (res.getResponseCode() >= 300) {
    throw Error('카페24 조회 실패(' + res.getResponseCode() + ') ' + path.slice(0, 60) + ': ' + text.slice(0, 240));
  }
  if (!json) throw Error('카페24 응답 해석 실패: ' + text.slice(0, 200));
  return json;
}

/* ── 2. 조회 ────────────────────────────────────────────── */

function cafe24FetchOrders_(from, to, noEmbed) {
  let out = [], offset = 0;
  for (let guard = 0; guard < 40; guard++) {
    const q = '/admin/orders?start_date=' + from + '&end_date=' + to
      + '&date_type=order_date&shop_no=1&limit=100&offset=' + offset + (noEmbed ? '' : '&embed=items');
    const res = cafe24Get_(q);
    const list = res.orders || [];
    out = out.concat(list);
    if (list.length < 100) break;
    offset += 100;
  }
  return out;
}

function cafe24FetchOrdersSafe_(from, to) {
  try { return cafe24FetchOrders_(from, to, false); }
  catch (e) { return cafe24FetchOrders_(from, to, true); }
}

function cafe24FetchCount_(from, to, status) {
  const q = '/admin/orders/count?start_date=' + from + '&end_date=' + to
    + '&date_type=order_date&shop_no=1' + (status ? '&order_status=' + status : '');
  try {
    const res = cafe24Get_(q);
    return cafe24Num_(res.count);
  } catch (e) {
    return -1;
  }
}

function cafe24FetchProducts_() {
  try {
    const res = cafe24Get_('/admin/products?shop_no=1&limit=100&embed=variants');
    return res.products || [];
  } catch (e) {
    const res = cafe24Get_('/admin/products?shop_no=1&limit=100');
    return res.products || [];
  }
}

/* ── 3. 집계 ────────────────────────────────────────────── */

function cafe24ItemChannel_(it) {
  const code = String(it.product_code || it.item_code || '');
  const name = String(it.product_name || '');
  if (/^P000000Z/.test(code) || name.indexOf('태원빠') >= 0) return 'gonggu';
  return 'normal';
}

function cafe24PayKey_(o) {
  const raw = String(o.payment_method_name || o.payment_method || '').trim();
  const s = raw.replace(/\s/g, '');
  if (s.indexOf('네이버') >= 0) return { key: 'naverpay', label: '네이버페이', note: '포인트·머니 포함 결제' };
  if (s.indexOf('무통장') >= 0) return { key: 'bank', label: '무통장입금', note: '입금 확인 전' };
  if (s.indexOf('가상계좌') >= 0) return { key: 'vbank', label: '가상계좌', note: '' };
  if (s.indexOf('계좌이체') >= 0) return { key: 'transfer', label: '실시간계좌이체', note: '' };
  if (s.indexOf('카드') >= 0) return { key: 'card', label: '신용카드', note: '' };
  if (s.indexOf('휴대폰') >= 0) return { key: 'mobile', label: '휴대폰결제', note: '' };
  if (s.indexOf('포인트') >= 0 || s.indexOf('적립금') >= 0) return { key: 'point', label: '포인트결제', note: '' };
  if (!s) return { key: 'etc', label: '기타', note: '' };
  return { key: 'etc', label: raw, note: '' };
}

function cafe24EmptyWin_(label) {
  return { label: label, orders: 0, items: 0, ordered: 0, paid: 0, actual: 0, refund: 0 };
}

function cafe24BuildSnapshot_(orders, counts, products, extra) {
  const todayStr = cafe24Ymd_(cafe24Now_());
  const win = { today: cafe24EmptyWin_('오늘'), d7: cafe24EmptyWin_('최근 7일'), d30: cafe24EmptyWin_('최근 30일') };
  const ch = {
    gonggu: { key: 'gonggu', label: '태원빠 공구', orders: 0, items: 0, ordered: 0, actual: 0, refund: 0, share: 0 },
    normal: { key: 'normal', label: '자사몰 일반', orders: 0, items: 0, ordered: 0, actual: 0, refund: 0, share: 0 }
  };
  const payMap = {};
  const prodMap = {};
  const statusMap = {};
  const d7From = new Date(cafe24Now_().getTime() - 6 * 86400000);
  const d7Str = cafe24Ymd_(d7From);

  (orders || []).forEach(function (o) {
    const day = String(o.order_date || '').slice(0, 10);
    const st = String(o.order_status || '');
    const refunded = !!CAFE24_CANCEL[st];
    statusMap[st] = (statusMap[st] || 0) + 1;

    const ordered = cafe24Num_(o.order_price_amount || o.payment_amount);
    const paid = cafe24Num_(o.payment_amount);
    const actual = cafe24Num_(o.actual_payment_amount || o.payment_amount);
    const refund = cafe24Num_(o.refund_amount) || (refunded ? paid : 0);
    const items = o.items || [];
    const qty = items.reduce(function (a, it) { return a + cafe24Num_(it.quantity || 1); }, 0) || 1;

    let isG = false;
    items.forEach(function (it) {
      if (cafe24ItemChannel_(it) === 'gonggu') isG = true;
      const opt = String(it.option_value || (Array.isArray(it.options) ? it.options.map(function (o) { return o.option_value || o.value || ''; }).join(' / ') : '') || '기본');
      const key = String(it.product_name || '(이름없음)') + ' | ' + opt;
      const p = prodMap[key] || (prodMap[key] = {
        name: String(it.product_name || '(이름없음)'), option: opt,
        qty: 0, revenue: 0, channel: cafe24ItemChannel_(it)
      });
      p.qty += cafe24Num_(it.quantity || 1);
      p.revenue += cafe24Num_(it.product_price || it.price) * cafe24Num_(it.quantity || 1);
    });

    if (!refunded) {
      [['today', day === todayStr], ['d7', day >= d7Str], ['d30', true]].forEach(function (w) {
        if (!w[1]) return;
        const t = win[w[0]];
        t.orders++; t.items += qty; t.ordered += ordered; t.paid += paid; t.actual += actual;
      });
      const c = ch[isG ? 'gonggu' : 'normal'];
      c.orders++; c.items += qty; c.ordered += ordered; c.actual += actual;
    }

    // 30일 구간의 채널·결제·환불 집계
    if (day >= cafe24Ymd_(new Date(cafe24Now_().getTime() - 29 * 86400000))) {
      ch[isG ? 'gonggu' : 'normal'].refund += refund;
      const pk = cafe24PayKey_(o);
      const pm = payMap[pk.key] || (payMap[pk.key] = { key: pk.key, label: pk.label, note: pk.note, orders: 0, ordered: 0, paid: 0, actual: 0, refund: 0 });
      pm.orders++; pm.ordered += ordered; pm.paid += paid; pm.actual += actual; pm.refund += refund;
    }
  });

  const totalActual = ch.gonggu.actual + ch.normal.actual;
  ['gonggu', 'normal'].forEach(function (k) {
    ch[k].share = totalActual > 0 ? Math.round(ch[k].actual / totalActual * 1000) / 10 : 0;
  });

  const productList = Object.keys(prodMap).map(function (k) { return prodMap[k]; })
    .sort(function (a, b) { return b.revenue - a.revenue; }).slice(0, 30);
  const prodTotal = productList.reduce(function (a, p) { return a + p.revenue; }, 0);
  productList.forEach(function (p) { p.share = prodTotal > 0 ? Math.round(p.revenue / prodTotal * 1000) / 10 : 0; });

  const payList = Object.keys(payMap).map(function (k) {
    const p = payMap[k];
    p.points = Math.max(0, p.paid - p.actual);
    return p;
  }).sort(function (a, b) { return b.actual - a.actual; });

  const logistics = [
    { code: 'N10', label: '입금전', count: counts.n10 },
    { code: 'N20', label: '배송준비중', count: counts.n20 },
    { code: 'N21', label: '배송보류', count: counts.n21 },
    { code: 'N22', label: '배송대기', count: counts.n22 },
    { code: 'N30', label: '배송중', count: counts.n30 }
  ];

  const soldout = [], low = [], unmanaged = [];
  (products || []).forEach(function (p) {
    const name = String(p.product_name || '');
    const variants = p.variants || [];
    const vList = variants.length ? variants : [p];
    vList.forEach(function (v) {
      const label = name + (v.option_value ? ' / ' + v.option_value : '');
      const managed = String(v.use_inventory || v.inventory_control || '') === 'T' || v.stock_quantity !== undefined && v.stock_quantity !== null && v.stock_quantity !== '';
      const qty = cafe24Num_(v.stock_quantity);
      const soldoutFlag = String(v.soldout || v.sold_out || '') === 'T' || (managed && qty <= 0);
      if (!managed) { unmanaged.push(label); return; }
      if (soldoutFlag) soldout.push({ label: label, stock: qty });
      else if (qty <= 10) low.push({ label: label, stock: qty });
    });
  });

  return {
    ok: true,
    syncedAt: new Date().toISOString(),
    syncedAtKst: Utilities.formatDate(cafe24Now_(), 'Asia/Seoul', 'MM-dd HH:mm'),
    today: todayStr,
    windows: win,
    channel: [ch.gonggu, ch.normal],
    payment: payList,
    products: productList,
    logistics: logistics,
    stock: { soldout: soldout, low: low, unmanaged: unmanaged, managedCount: soldout.length + low.length },
    orderCount: (orders || []).length,
    statusRaw: statusMap,
    note: extra || ''
  };
}

/* ── 4. 저장·조회 ───────────────────────────────────────── */

function cafe24Save_(obj) {
  const json = JSON.stringify(obj);
  const cache = CacheService.getScriptCache();
  try { cache.put('CAFE24_SNAPSHOT', json, 21600); } catch (e) { }
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(CAFE24_SHEET);
  if (!sh) { sh = ss.insertSheet(CAFE24_SHEET); sh.hideSheet(); }
  sh.clearContents();
  const chunk = 45000, parts = [];
  for (let i = 0; i < json.length; i += chunk) parts.push([json.slice(i, i + chunk)]);
  if (parts.length) sh.getRange(1, 1, parts.length, 1).setValues(parts);
  sh.getRange(1, 2).setValue(json.length);
  return json.length;
}

function cafe24Load_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('CAFE24_SNAPSHOT');
  if (hit) { try { return JSON.parse(hit); } catch (e) { } }
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sh = ss.getSheetByName(CAFE24_SHEET);
  if (!sh) return null;
  const last = sh.getLastRow();
  if (last < 1) return null;
  const vals = sh.getRange(1, 1, last, 1).getValues().map(function (r) { return r[0]; }).join('');
  try { return JSON.parse(vals); } catch (e) { return null; }
}

/* ── 5. doPost 액션 ─────────────────────────────────────── */

function readCafe24Realtime(token) {
  if (!token) throw Error('로그인이 필요합니다.');
  cafe24Owner_(token);
  const snap = cafe24Load_();
  if (!snap) return { ok: false, empty: true, message: '아직 카페24 동기화 전입니다. [지금 동기화]를 눌러주세요.' };
  return snap;
}

function syncCafe24Now(token) {
  if (!token) throw Error('로그인이 필요합니다.');
  cafe24Owner_(token);
  const snap = cafe24SyncJob();
  return snap;
}

function cafe24SyncJob() {
  const now = cafe24Now_();
  const from = cafe24Ymd_(new Date(now.getTime() - 29 * 86400000));
  const to = cafe24Ymd_(now);
  const orders = cafe24FetchOrdersSafe_(from, to);
  const counts = {
    n10: cafe24FetchCount_(from, to, 'N10'),
    n20: cafe24FetchCount_(from, to, 'N20'),
    n21: cafe24FetchCount_(from, to, 'N21'),
    n22: cafe24FetchCount_(from, to, 'N22'),
    n30: cafe24FetchCount_(from, to, 'N30')
  };
  let products = [];
  try { products = cafe24FetchProducts_(); } catch (e) { }
  const snap = cafe24BuildSnapshot_(orders, counts, products, '');
  cafe24Save_(snap);
  return snap;
}

function cafe24Probe(token) {
  cafe24Owner_(token);
  const now = cafe24Now_();
  const to = cafe24Ymd_(now);
  const from = cafe24Ymd_(new Date(now.getTime() - 2 * 86400000));
  const res = cafe24Get_('/admin/orders?start_date=' + from + '&end_date=' + to + '&date_type=order_date&shop_no=1&limit=5&embed=items');
  const o = (res.orders || [])[0] || {};
  const it = (o.items || [])[0] || {};
  Logger.log(JSON.stringify({ orderKeys: Object.keys(o), itemKeys: Object.keys(it), sample: o }, null, 1));
  return { count: (res.orders || []).length, orderKeys: Object.keys(o), itemKeys: Object.keys(it) };
}

/* ── 6. 트리거 ──────────────────────────────────────────── */

function installCafe24Trigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'cafe24SyncJob') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('cafe24SyncJob').timeBased().everyMinutes(5).create();
  return '카페24 동기화 트리거 등록 완료(5분)';
}

function cafe24TriggerStatus(token) {
  cafe24Owner_(token);
  const found = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'cafe24SyncJob'; });
  return { triggers: found.length, ready: !!cafe24Props_().getProperty('CAFE24_REFRESH_TOKEN') };
}
