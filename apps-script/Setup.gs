/** MOYRE OS · 카페24 1회성 설정 도구 (완료 후 삭제 가능) */
function setupCafe24Code() {
  const p = PropertiesService.getScriptProperties();
  const code = p.getProperty('CAFE24_CODE');
  if (!code) throw Error('CAFE24_CODE 스크립트 속성에 승인 코드를 넣어주세요.');
  const t = cafe24TokenPost_({ grant_type: 'authorization_code', code: code, redirect_uri: CAFE24_REDIRECT });
  p.deleteProperty('CAFE24_CODE');
  Logger.log('토큰 발급 완료 / scopes=' + p.getProperty('CAFE24_SCOPES'));
  return 'exchange done';
}

function setupCafe24Probe() {
  const now = new Date();
  const from = cafe24Ymd_(new Date(now.getTime() - 2 * 86400000));
  const to = cafe24Ymd_(now);
  const res = cafe24Get_('/admin/orders?start_date=' + from + '&end_date=' + to + '&date_type=order_date&shop_no=1&limit=3&embed=items');
  const o = (res.orders || [])[0] || {};
  const it = (o.items || [])[0] || {};
  Logger.log('orders=' + (res.orders || []).length);
  Logger.log('orderKeys=' + Object.keys(o).join(','));
  Logger.log('itemKeys=' + Object.keys(it).join(','));
  Logger.log('sample=' + JSON.stringify(o).slice(0, 1800));
  return 'probe done';
}
