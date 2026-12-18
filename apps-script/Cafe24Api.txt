/** MOYRE Business OS · Cafe24 실시간 연동 (Cafe24Api v2)
 *  - OAuth 2.0(authorization code) 토큰 발급 + refresh_token 자동 갱신
 *  - 주문/상품 조회 → 4개 카테고리 집계 스냅샷 저장(숨김시트 + 캐시)
 *  - 조회(readCafe24Realtime)는 로그인한 모든 계정(owner/taewon/manager) 허용
 *  - 동기화(syncCafe24Now)·인증(cafe24Redeem)은 오너 전용
 *  - 붙이는 doPost 액션: readCafe24Realtime, syncCafe24Now, cafe24Redeem
 */

const CAFE24_MALL = 'moyre';
const CAFE24_API = 'https://moyre.cafe24api.com/api/v2';
const CAFE24_SITE = 'https://moyre.cafe24.com';
const CAFE24_REDIRECT = 'https://moyre.co.kr';
const CAFE24_SHEET = '__MOYRE_CAFE24';
const CAFE24_VER = '2026-09-01';

// 주문상태 코드 (카페24 Admin API v2 기준)
const CAFE24_STATUS = {
  N00: '입금전', N02: '주문접수중', N10: '상품준비중', N20: '배송준비중', N21: '배송대기',
  N22: '배송보류', N30: '배송중', N40: '배송완료', N50: '구매확정',
  C00: '취소신청', C10: '취소접수', C11: '취소접수거부', C34: '취소처리중(환불전)',
  C35: '취소처리중(환불완료)', C36: '취소처리중(환불보류)', C40: '취소완료', C41: '취소완료(환불전)',
  C42: '취소완료(환불요청중)', C43: '취소완료(환불보류)', C47: '입금전취소(구매자)',
  C48: '입금전취소(자동)', C49: '입금전취소(관리자)',
  R00: '반품신청', R10: '반품접수', R11: '반품접수거부', R12: '반품보류', R20: '반품수거완료',
  R30: '반품처리중', R40: '반품완료(환불완료)', R41: '반품완료(환불전)', R42: '반품완료(환불요청중)',
  R43: '반품완료(환불보류)', E00: '교환신청', E10: '교환접수', E20: '교환준비', E30: '교환처리중', E40: '교환완료'
};
// 매출에서 빼야 하는 상태: 취소(C*) 전부 + 반품 완료(R40~R43)
const CAFE24_CANCEL = {
  C00: 1, C10: 1, C11: 1, C34: 1, C35: 1, C36: 1, C40: 1, C41: 1, C42: 1, C43: 1,
  C47: 1, C48: 1, C49: 1, R40: 1, R41: 1, R42: 1, R43: 1
};

// 결제수단 코드(카페24) → 화면 표기
const CAFE24_PAYCODE = {
  cash: { key: 'bank', label: '무통장입금', note: '입금 확인 전' },
  card: { key: 'card', label: '신용카드', note: '' },
  icash: { key: 'vbank', label: '가상계좌', note: '' },
  tcash: { key: 'transfer', label: '실시간계좌이체', note: '' },
  cell: { key: 'mobile', label: '휴대폰결제', note: '' },
  deferpay: { key: 'deferpay', label: '후불결제', note: '' },
  cvs: { key: 'cvs', label: '편의점결제', note: '' },
  point: { key: 'point', label: '선불금결제', note: '' },
  mileage: { key: 'point', label: '적립금결제', note: '' },
  deposit: { key: 'point', label: '예치금결제', note: '' },
  giftcard: { key: 'giftcard', label: '제휴상품권', note: '' },
  pointcard: { key: 'giftcard', label: '제휴포인트', note: '' },
  etc: { key: 'etc', label: '기타', note: '' }
};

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
// 오너 전용 액션
function cafe24Owner_(token) {
  if (!token) return 'editor';
  const role = authenticated_(token);
  if (role !== 'owner') throw Error('오너 권한이 필요한 화면입니다.');
  return role;
}
// 로그인한 계정이면 누구나 (owner / taewon / manager) — 조회 전용 액션에 쓴다
function cafe24User_(token) {
  if (!token) throw Error('로그인이 필요합니다.');
  const role = authenticated_(token);
  if (!role) throw Error('로그인이 필요합니다.');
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

// 오너 전용: 승인 후 moyre.co.kr 주소창의 code 값으로 토큰 발급·저장 (code는 1분 만료)
function cafe24Redeem(token, code) {
  cafe24Owner_(token);
  const c = String(code || '').trim();
  if (!c) throw Error('승인 코드가 없습니다.');
  const t = cafe24TokenPost_({
    grant_type: 'authorization_code',
    code: c,
    redirect_uri: CAFE24_REDIRECT
  });
  const p = cafe24Props_();
  return {
    ok: true, access: t ? 'saved' : 'none',
    scopes: p.getProperty('CAFE24_SCOPES') || '',
    refreshSaved: !!p.getProperty('CAFE24_REFRESH_TOKEN')
  };
}

// 스크립트 속성의 code로 교환 (편집기에서 직접 실행할 때용)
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
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
      'X-Cafe24-Api-Version': CAFE24_VER
    },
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
  for (let guard = 0; guard < 20; guard++) {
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
  const gw = Array.isArray(o.payment_gateway_names) ? o.payment_gateway_names.join(',') : String(o.payment_gateway_name || '');
  const place = String(o.order_place_id || '');
  const nameArr = Array.isArray(o.payment_method_name) ? o.payment_method_name : null;
  const codeArr = Array.isArray(o.payment_method) ? o.payment_method : null;
  const raw = String(nameArr ? nameArr.join(',') : (o.payment_method_name || '')).trim();
  const code = String(codeArr ? codeArr[0] : (o.payment_method || '')).trim().toLowerCase();
  // 네이버페이로 들어온 주문(주문경로 NCHECKOUT / PG명)
  if (place === 'NCHECKOUT' || gw.indexOf('네이버') >= 0 || raw.indexOf('네이버') >= 0) {
    return { key: 'naverpay', label: '네이버페이', note: '포인트·머니 포함 결제' };
  }
  if (CAFE24_PAYCODE[code]) {
    const d = CAFE24_PAYCODE[code];
    return { key: d.key, label: d.label, note: d.note };
  }
  const s = raw.replace(/\s/g, '');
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

function cafe24OrderAmounts_(o) {
  const ini = o.initial_order_amount || {};
  const act = o.actual_order_amount || {};
  const ordered = cafe24Num_(act.order_price_amount || ini.order_price_amount) || cafe24Num_(o.payment_amount);
  const paid = cafe24Num_(act.payment_amount || ini.payment_amount) || cafe24Num_(o.payment_amount);
  const points = cafe24Num_(act.points_spent_amount || ini.points_spent_amount);
  const shipping = cafe24Num_(act.shipping_fee || ini.shipping_fee);
  return { ordered: ordered, paid: paid, actual: paid, points: points, shipping: shipping };
}

// 주문 상태는 품주(item) 단위로 온다. 대표 상태는 첫 품주 상태를 쓴다.
function cafe24OrderStatus_(o) {
  const items = o.items || [];
  for (let i = 0; i < items.length; i++) {
    const s = String(items[i].order_status || items[i].status_code || '');
    if (s) return s;
  }
  if (String(o.canceled) === 'T') return 'C40';
  return '';
}
function cafe24IsCanceled_(o) {
  if (String(o.canceled) === 'T') return true;
  const items = o.items || [];
  for (let i = 0; i < items.length; i++) {
    const s = String(items[i].order_status || '');
    if (/^C/.test(s) || CAFE24_CANCEL[s]) return true;
  }
  return false;
}

function cafe24BuildSnapshot_(orders, products, extra) {
  const todayStr = cafe24Ymd_(cafe24Now_());
  const win = { today: cafe24EmptyWin_('오늘'), d7: cafe24EmptyWin_('최근 7일'), d30: cafe24EmptyWin_('최근 30일') };
  const ch = {
    gonggu: { key: 'gonggu', label: '태원빠 공구', orders: 0, items: 0, ordered: 0, actual: 0, refund: 0, share: 0 },
    normal: { key: 'normal', label: '자사몰 일반', orders: 0, items: 0, ordered: 0, actual: 0, refund: 0, share: 0 }
  };
  const payMap = {};
  const prodMap = {};
  const productDaily = [];
  const statusMap = {};
  const dayMap = {};
  const hourlyMap = {};   // 'YYYY-MM-DD' → 'HH' → { orders, revenue(주문금액), qty }  · 최근 8일, 취소·반품 제외
  const sums = { orders: 0, canceled: 0, ordered: 0, paid: 0, itemRevenue: 0, refund: 0 };
  const d7Str = cafe24Ymd_(new Date(cafe24Now_().getTime() - 6 * 86400000));
  const d8Str = cafe24Ymd_(new Date(cafe24Now_().getTime() - 7 * 86400000));
  const d30Str = cafe24Ymd_(new Date(cafe24Now_().getTime() - 29 * 86400000));

  (orders || []).forEach(function (o) {
    const day = String(o.order_date || '').slice(0, 10);
    const st = cafe24OrderStatus_(o);
    statusMap[st || '기타'] = (statusMap[st || '기타'] || 0) + 1;
    const refunded = cafe24IsCanceled_(o);

    const amt = cafe24OrderAmounts_(o);
    const refund = refunded ? amt.paid : cafe24Num_(o.refund_amount);
    const items = o.items || [];
    const qty = items.reduce(function (a, it) { return a + cafe24Num_(it.quantity || 1); }, 0) || 1;
    const itemRev = items.reduce(function (a, it) { return a + cafe24Num_(it.product_price) * cafe24Num_(it.quantity || 1); }, 0);

    if (day >= d30Str) {
      const dm = dayMap[day] || (dayMap[day] = { d: day, orders: 0, items: 0, ordered: 0, paid: 0, itemRevenue: 0 });
      dm.orders++; dm.items += qty; dm.ordered += amt.ordered; dm.paid += amt.paid; dm.itemRevenue += itemRev;
      // 취소·반품 주문도 일별 표에는 남기되(주문 접수 이력), 얼마인지 따로 적어 둔다.
      // 실시간 채널의 자사몰 매출은 이 값을 빼서 '취소·반품 제외' 기준으로 맞춘다.
      if (refunded) {
        dm.canceledOrders = (dm.canceledOrders || 0) + 1;
        dm.canceledItems = (dm.canceledItems || 0) + qty;
        dm.canceledOrdered = (dm.canceledOrdered || 0) + amt.ordered;
      }
      sums.orders++; sums.ordered += amt.ordered; sums.paid += amt.paid; sums.itemRevenue += itemRev;
      sums.refund += refund;
      if (refunded) sums.canceled++;
    }

    // 시간대별(최근 8일, 취소·반품 제외) — order_date 는 'YYYY-MM-DDTHH:MM:SS+09:00' (KST)
    if (!refunded && day >= d8Str) {
      const hh = String(o.order_date || '').slice(11, 13);
      if (/^[0-9]{2}$/.test(hh)) {
        const hd = hourlyMap[day] || (hourlyMap[day] = {});
        const hb = hd[hh] || (hd[hh] = { orders: 0, revenue: 0, qty: 0 });
        hb.orders++; hb.revenue += amt.ordered; hb.qty += qty;
      }
    }

    let isG = false;
    items.forEach(function (it) {
      if (cafe24ItemChannel_(it) === 'gonggu') isG = true;
      if (refunded) return;
      const opt = String(it.option_value || (Array.isArray(it.options) ? it.options.map(function (x) { return x.option_value || x.value || ''; }).join(' / ') : '') || '기본');
      const key = String(it.product_name || '(이름없음)') + ' | ' + opt;
      const p = prodMap[key] || (prodMap[key] = {
        name: String(it.product_name || '(이름없음)'), option: opt,
        qty: 0, revenue: 0, channel: cafe24ItemChannel_(it)
      });
      p.qty += cafe24Num_(it.quantity || 1);
      p.revenue += cafe24Num_(it.product_price || it.price) * cafe24Num_(it.quantity || 1);
      // 품목별 일자 수량: 최근 8일만 따로 남긴다(실시간 탭 품목 표·일별 상세용)
      if (day >= d8Str) {
        productDaily.push({
          d: day, name: String(it.product_name || '(이름없음)'), option: opt,
          qty: cafe24Num_(it.quantity || 1),
          revenue: cafe24Num_(it.product_price || it.price) * cafe24Num_(it.quantity || 1),
          channel: cafe24ItemChannel_(it)
        });
      }
    });

    if (!refunded) {
      [['today', day === todayStr], ['d7', day >= d7Str], ['d30', day >= d30Str]].forEach(function (w) {
        if (!w[1]) return;
        const t = win[w[0]];
        t.orders++; t.items += qty; t.ordered += amt.ordered; t.paid += amt.paid; t.actual += amt.actual;
      });
      const c = ch[isG ? 'gonggu' : 'normal'];
      c.orders++; c.items += qty; c.ordered += amt.ordered; c.actual += amt.actual;
    }

    if (day >= d30Str) {
      ch[isG ? 'gonggu' : 'normal'].refund += refund;
      win.d7.refund += (day >= d7Str ? refund : 0);
      win.d30.refund += refund;
      const pk = cafe24PayKey_(o);
      const pm = payMap[pk.key] || (payMap[pk.key] = { key: pk.key, label: pk.label, note: pk.note, orders: 0, ordered: 0, paid: 0, actual: 0, points: 0, refund: 0 });
      pm.orders++; pm.ordered += amt.ordered; pm.paid += amt.paid; pm.actual += amt.actual; pm.points += amt.points; pm.refund += refund;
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

  const payList = Object.keys(payMap).map(function (k) { return payMap[k]; })
    .sort(function (a, b) { return b.actual - a.actual; });

  const logistics = [
    { code: 'N00', label: '입금전', count: statusMap.N00 || 0 },
    { code: 'N20', label: '배송준비중', count: statusMap.N20 || 0 },
    { code: 'N21', label: '배송대기', count: statusMap.N21 || 0 },
    { code: 'N22', label: '배송보류', count: statusMap.N22 || 0 },
    { code: 'N30', label: '배송중', count: statusMap.N30 || 0 }
  ];

  const soldout = [], low = [], unmanaged = [];
  (products || []).forEach(function (p) {
    const name = String(p.product_name || '');
    const variants = p.variants || [];
    const vList = variants.length ? variants : [p];
    vList.forEach(function (v) {
      const label = name + (v.option_value ? ' / ' + v.option_value : '');
      const vKeys = Object.keys(v || {});
      const qKey = vKeys.indexOf('quantity') >= 0 ? 'quantity' : vKeys.filter(function (k) { return /stock/i.test(k); })[0];
      const managed = String(v.use_inventory || '') === 'T' || (!variants.length && !!qKey);
      const qty = cafe24Num_(qKey ? v[qKey] : '');
      const soldFlag = String(v.display_soldout || v.sold_out || '') === 'T';
      if (!managed) { unmanaged.push(label); return; }
      if (soldFlag || qty <= 0) soldout.push({ label: label, stock: qty });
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
    productDaily: productDaily,
    logistics: logistics,
    stock: { soldout: soldout, low: low, unmanaged: unmanaged, managedCount: soldout.length + low.length },
    orderCount: (orders || []).length,
    hourlyDays: hourlyMap,
    daily: Object.keys(dayMap).sort().map(function (k) { return dayMap[k]; }),
    sums: sums,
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

// 조회: 로그인한 모든 계정(owner/taewon/manager) — 대표·팀장 모두 같은 자료를 본다
function readCafe24Realtime(token) {
  cafe24User_(token);
  const snap = cafe24Load_();
  if (!snap) return { ok: false, empty: true, message: '아직 카페24 동기화 전입니다. [지금 동기화]를 눌러주세요.' };
  return snap;
}

// 동기화: 오너 전용
function syncCafe24Now(token) {
  if (!token) throw Error('로그인이 필요합니다.');
  cafe24Owner_(token);
  return cafe24SyncJob();
}

function cafe24SyncJob() {
  const now = cafe24Now_();
  const from = cafe24Ymd_(new Date(now.getTime() - 29 * 86400000));
  const to = cafe24Ymd_(now);
  const orders = cafe24FetchOrdersSafe_(from, to);
  let products = [];
  try { products = cafe24FetchProducts_(); } catch (e) { }
  const snap = cafe24BuildSnapshot_(orders, products, '');
  cafe24Save_(snap);
  return snap;
}

// 응답 필드 확인용(오너 전용)
function cafe24Probe(token) {
  if (token) cafe24Owner_(token);
  const now = cafe24Now_();
  const to = cafe24Ymd_(now);
  const from = cafe24Ymd_(new Date(now.getTime() - 2 * 86400000));
  const res = cafe24Get_('/admin/orders?start_date=' + from + '&end_date=' + to + '&date_type=order_date&shop_no=1&limit=5&embed=items');
  const o = (res.orders || [])[0] || {};
  const it = (o.items || [])[0] || {};
  let products = [];
  try { products = cafe24FetchProducts_(); } catch (e) { }
  const pick = {};
  ['order_id', 'order_date', 'order_status', 'payment_status', 'order_price_amount', 'payment_amount',
    'actual_payment_amount', 'paid_amount', 'order_price', 'total_price', 'shipping_fee', 'payment_method',
    'payment_method_name', 'payment_gateway_name', 'order_place_id', 'refund_amount', 'points_spent_amount',
    'total_supply_price', 'tax'].forEach(function (k) { pick[k] = o[k]; });
  const itPick = {};
  ['product_name', 'product_code', 'option_value', 'quantity', 'product_price', 'price', 'item_price', 'option_price', 'product_total_price', 'item_total_price', 'order_status'].forEach(function (k) { itPick[k] = it[k]; });
  const productKeys = (products || [])[0] ? Object.keys(products[0]) : [];
  const variantKeys = (products || [])[0] && (products[0].variants || [])[0] ? Object.keys(products[0].variants[0]) : [];
  const out = {
    count: (res.orders || []).length,
    orderKeys: Object.keys(o),
    itemKeys: Object.keys(it),
    orderPick: pick,
    itemPick: itPick,
    productKeys: productKeys,
    variantKeys: variantKeys
  };
  Logger.log('PROBE ' + JSON.stringify(out, null, 1));
  Logger.log('SAMPLE ' + JSON.stringify(o).slice(0, 3000));
  return out;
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
