# 카페24 실시간 연동 (Apps Script 쪽 소스 보관용)

이 폴더는 MOYRE Business OS의 Apps Script 프로젝트에 들어 있는 백엔드 소스를 그대로 복사해 둔 백업입니다.
Apps Script 편집기(`script.google.com`)에 접속할 수 없을 때 원본 확인·복구용으로 씁니다.

| 파일 | 역할 |
|---|---|
| `Cafe24Api.gs` | 카페24 OAuth 토큰 발급·자동 갱신, 주문/상품 조회, 4개 카테고리 집계 스냅샷, 5분 자동 동기화 트리거 |
| `Setup.gs` | 최초 1회용 도우미(인증 코드 교환, API 응답 확인). 설정이 끝나면 지워도 됩니다. |

## 동작 방식
- 인증: 카페24 개발자센터 앱 `MOYRE Business OS`(Client ID `XmQ4RxFeCCiEDPKuwLAIQE`) / Redirect URI `https://moyre.co.kr`
- 토큰: 액세스 2시간, 리프레시 2주. 만료 3분 전에 자동으로 `refresh_token` 갱신.
- Client ID·Secret·토큰은 Apps Script **스크립트 속성**(`CAFE24_*`)에만 저장한다. 코드에는 비밀값이 없다.
- 수집: `/api/v2/admin/orders`(최근 30일, `embed=items`) + `/api/v2/admin/orders/count`(입금전·배송준비중·배송보류·배송대기·배송중) + `/api/v2/admin/products`
- 저장: 스프레드시트 숨김 시트 `__MOYRE_CAFE24` + CacheService(6시간). 화면은 저장된 스냅샷을 읽으므로 빠르다.
- 갱신: `cafe24SyncJob` 트리거를 5분마다 실행. 화면에서 [지금 동기화]를 누르면 즉시 갱신.

## 집계 4개 카테고리
1. **판매 채널** — 상품코드 `P000000Z`(태원빠 공구)와 그 외(자사몰 일반) 분리. 주문·수량·주문금액·실결제·비중.
2. **결제·정산** — 결제수단별 건수·주문금액·결제금액·실결제·포인트(결제금액−실결제). 네이버페이/무통장/카드/계좌이체/가상계좌 구분.
3. **상품·옵션** — 상품명+옵션 단위 수량·매출액·비중 순위(상위 30).
4. **물류·재고** — 입금전·배송준비중·배송보류·배송대기·배송중 건수 + 품절/재고부족/재고관리 미사용 품목.

## doPost 액션
- `readCafe24Realtime(token)` — 저장된 스냅샷 반환(오너 전용)
- `syncCafe24Now(token)` — 즉시 동기화 후 스냅샷 반환(오너 전용)

기존 `login/logout/readData/saveData/backupNow/embeddedDashboard`는 그대로 둔다.
