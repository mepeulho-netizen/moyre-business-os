# MOYRE OS 백엔드 소스 보관용 (Apps Script)

이 폴더는 MOYRE Business OS의 Apps Script 프로젝트에 들어 있는 백엔드 소스를 그대로 복사해 둔 백업입니다.
Apps Script 편집기(`script.google.com`)에 접속할 수 없을 때 원본 확인·복구용으로 씁니다.

| 파일 | 역할 |
|---|---|
| `Cafe24Api.gs` | 카페24 OAuth 토큰 발급·자동 갱신, 주문/상품 조회, 4개 카테고리 집계 스냅샷(`daily`·`sums`·`productDaily` 포함), 5분 자동 동기화 트리거 |
| `Cafe24Api.txt` | `Cafe24Api.gs`의 평문 사본 — Apps Script 편집기에 붙여넣기용. 고칠 때는 `.gs`와 `.txt`를 함께 갱신한다. |
| `MarketApi.gs` | 쿠팡·스마트스토어 실시간 연동 — Lightsail 중계 서버(`https://15.165.220.18.sslip.io`) 경유, 3채널 병합(`readChannelsRealtime`), 5분 동기화(`marketSyncJob`), 오너 전용 `syncChannelsNow`/`marketSetup` |
| `MarketApi.txt` | `MarketApi.gs`의 평문 사본 — Apps Script 편집기에 **Ctrl+A → Ctrl+V로 붙여넣기** 할 때만 쓴다(편집기 코드 영역은 파일 업로드를 지원하지 않음). 고칠 때는 `.gs`와 `.txt`를 함께 갱신한다. |
| `Dashboard.v28.txt` | 배포 중인 `Dashboard.html` 원본(v28) — 경영 대시보드 [일별] 탭 포함. `DashboardV20_addon.js` 말미에 같은 코드가 읽기용으로 들어 있다. |
| `Setup.gs` | 최초 1회용 도우미(인증 코드 교환, API 응답 확인). 설정이 끝나면 지워도 됩니다. |
| `Code.gs` (보관 안 함) | 로그인·저장·백업·doPost 라우터. 85KB라 이 폴더에는 사본이 없고 편집기에서 직접 관리한다. |

## doPost 허용 함수 (v19)
`login, logout, readData, saveData, backupNow, embeddedDashboard, readCafe24Realtime, syncCafe24Now, readChannelsRealtime, syncChannelsNow, marketSetup`

- 조회(`readCafe24Realtime`, `readChannelsRealtime`): 로그인한 모든 계정(owner/taewon/manager)
- 동기화(`syncCafe24Now`, `syncChannelsNow`, `marketSetup`): 오너 전용

## MarketApi.gs 동작 방식
- 인증: `PROXY_URL` · `PROXY_AUTH_TOKEN`을 **스크립트 속성**에만 저장(코드 하드코딩 없음). 최초 1회 `marketSetup(오너토큰, 프록시주소, 프록시토큰)`을 호출하면 속성 저장 + 5분 트리거 등록 + 첫 동기화까지 끝난다.
- 수집: `/coupang/orders/summary?days=8`, `/coupang/products?stock=true`, `/naver/orders?days=8`, `/naver/products` (8일 = 오늘 + 어제까지 7일)
- 저장: 숨김 시트 `__MOYRE_MARKET` + CacheService(6시간). 화면은 저장된 스냅샷을 읽는다.
- 갱신: `marketSyncJob` 5분 트리거(2026-12-04 등록) · 화면 [지금 동기화]는 `syncChannelsNow`(카페24+마켓 동시 갱신, 약 45초)
- 매출 기준: 자사몰=주문금액, 쿠팡=결제금액(상품가+배송비), 스마트스토어=결제금액, 취소·반품 제외
- 상태 건수 기준: 카페24=최근 30일 주문의 현재 상태, 쿠팡·스마트스토어=조회 구간(최근 8일)의 상태
- v28 추가: 채널별 `yday`(전날 KST) 창, `prodDays`(날짜→품목별 수량·금액), 병합 결과 `productLines`·`productGroups`(제품군 자동 분류) — 실시간 채널의 전날 매출·품목별 판매 수량과 경영 대시보드 [일별]이 이 값을 쓴다.
- 쿠팡 중계 서버(`/coupang/orders/summary`)가 v28에서 `products`·`products_by_date`를 함께 내려준다(같은 수집 결과로 계산, 추가 호출 없음). 네이버는 주문 items(상품명·수량·결제금액)를, 자사몰은 카페24 `productDaily`를 쓴다.

## 카페24 실시간 (Cafe24Api.gs)
- 인증: 카페24 개발자센터 앱 `MOYRE Business OS`(Client ID `XmQ4RxFeCCiEDPKuwLAIQE`) / Redirect URI `https://moyre.co.kr`
- 토큰: 액세스 2시간, 리프레시 2주. 만료 3분 전에 자동으로 `refresh_token` 갱신.
- Client ID·Secret·토큰은 Apps Script **스크립트 속성**(`CAFE24_*`)에만 저장한다. 코드에는 비밀값이 없다.
- 수집: `/api/v2/admin/orders`(최근 30일, `embed=items`) + `/api/v2/admin/products`(`embed=variants`)
- 저장: 스프레드시트 숨김 시트 `__MOYRE_CAFE24` + CacheService(6시간).
- 갱신: `cafe24SyncJob` 트리거를 5분마다 실행(2026-12-02 등록). 화면의 [지금 동기화]는 오너 전용.

### 카페24 API v2 응답 필드 (2026-12-02 실제 응답으로 확인)
- 주문 금액: `initial_order_amount` / `actual_order_amount` 안의 `order_price_amount`(주문금액) · `payment_amount`(결제금액) · `points_spent_amount` · `shipping_fee`
- 주문 상태: 주문 레벨에는 없고 **품주(item)의 `order_status`** 로 온다 (`N00` 입금전 `N10` 상품준비중 `N20` 배송준비중 `N21` 배송대기 `N22` 배송보류 `N30` 배송중 `N40` 배송완료 `N50` 구매확정, 취소 `C*`, 반품 `R*`, 교환 `E*`)
- 취소 여부: 주문 `canceled`(T/F), 품주 상태 `C*`
- 결제수단: `payment_method`(코드 배열), `payment_method_name`(한글 배열), `payment_gateway_names`
- 재고: 상품 `variants[]` 의 `quantity`(재고수량) `use_inventory`(T/F) `display_soldout`(T/F) `inventory_control_type`

### 집계 4개 카테고리
1. **판매 채널** — 상품코드 `P000000Z`(태원빠 공구)와 그 외(자사몰 일반) 분리. 주문·수량·주문금액·실결제·비중(최근 30일, 취소·반품 제외).
2. **결제·정산** — 결제수단별 건수·주문금액·결제금액·실결제·포인트(최근 30일).
3. **상품·옵션** — 상품명+옵션 단위 수량·매출액·비중 순위(상위 30).
4. **물류·재고** — 입금전·배송준비중·배송대기·배송보류·배송중 건수 + 품절/재고부족/재고관리 미사용 품목.

스냅샷에는 위 4개 외에 `daily`(최근 30일 일별 주문·주문금액·결제금액)와 `sums`(30일 합계·취소 건수)가 함께 담긴다.

## doPost 액션과 권한 (카페24)
- `readCafe24Realtime(token)` — 저장된 스냅샷 반환. 로그인한 모든 계정
- `syncCafe24Now(token)` — 즉시 동기화 후 스냅샷 반환. 오너 전용
- `cafe24Redeem` — 인증 코드 교환용. 테스트 후 `Code.gs` 허용 목록에서 제거함(v18). 다시 인증이 필요하면 허용 목록에 한 번 넣고 배포한 뒤 호출하고 다시 제거한다.

## MarketApi v1.1 (2026-12-06) — 쿠팡 채널 유실 방지
- `marketGet_`: 5xx·429·네트워크 예외만 최대 3회 재시도, 4xx 는 즉시 실패
- `marketSyncJob`: 한 채널만 실패하면 그 채널은 **이전 정상 스냅샷을 그대로 이어받아**(`stale:true`, `staleReason`, `staleFrom`) 보여주고, 두 채널 모두 실패하면 스냅샷을 덮어쓰지 않는다. 이전 자료도 없으면 빈 채널이라도 넣어 카드가 사라지지 않게 한다.
- 채널별 `syncedAtKst` 기록 (`실시간 채널` 카드 우측 상단 시각)
- 배포 버전 29 (2026-12-06 09:42). 중계 서버는 `/coupang/orders/summary` 를 캐시해 즉답(≈0.4초) → 504 로 채널이 빠지던 원인 제거

## 주차별 매출 v1 (2026-12-08) — 1~7일 고정 · 날짜 직접 지정
- 파일: `weekly-fixed-v1.js` (저장소 루트). **Apps Script 편집기는 건드리지 않는다.**
- 붙는 방식: GitHub Pages `index.html`의 `dashboardHtml()`가 대시보드 HTML(`embeddedDashboard`) `</body>` 앞에
  `<script src="…/weekly-fixed-v1.js?v=N">` 를 주입한다. 이미 `setAggUnit` 주입에 쓰던 자리와 같다.
- 읽는 데이터: 원장 `state.records` 중 **자동연동(`autoSync`) 행의 `daily`** — 채널·일자별 실결제 매출/주문/수량.
  별도 API 호출 없음(이미 받아 둔 원장을 그대로 합산).
- 버전① `1~7일 고정`: 매월 1-7 / 8-14 / 15-21 / 22-28 / 29-말일 구간으로 집계, 라벨은 `12월 1일-7일`.
  월~일 자동연동 주차 행(WeeklyAuto)은 그대로 두고 이 화면에서만 1~7일 기준으로 다시 끊는다.
- 버전② `날짜 직접 지정`: 시작일·종료일 + 조회, 프리셋(지난 7일·이번 달·지난 달·1~7일).
- 수수료 = 행의 `feeRate`(실측 요율), 광고비 = 주차 단위 `adSpend`를 구간 매출 비중으로 안분,
  공헌이익 = 매출 − 제품원가(추정, `calculate()`) − 배송비(추정) − 수수료 − 광고비.
- 일별 자료는 자동연동이 수집한 구간(현재 2026-11-30 이후)만 있다. 그 밖의 날짜는 `일별 자료 없음/예정`으로 표시하고,
  사람이 직접 넣은 주차 합계는 아래 `참고 · 원장 주차 기록` 박스에 보여 준다.
- 스크립트를 고치면 `index.html`의 `?v=` 숫자를 올려 캐시를 피한다.

## 주차별 매출 v5 (2026-12-08) — 9월~현재 전체 + 매출·광고 실적 탭 1~7일 통일
- 파일: `weekly-v5.js` (저장소 루트). 이전 `weekly-fixed-v1.js`는 롤백용으로 남겨 둔다(주입하지 않음).
- 주입: `index.html`의 `dashboardHtml()`가 `<script src="…/weekly-v5.js?v=N">`를 넣는다. 앱스스크립트는 건드리지 않는다.
- **경영 대시보드 「주차별 매출」**
  - 기본 보기 **전체(9월~현재)**: 2026-09 ~ 현재의 모든 달을 표와 막대그래프에 한 번에 올린다.
    표는 `.w5scroll`(max-height 440px, overflow-y/x auto, 굵은 스크롤바) 안에서 위아래·좌우로 스크롤한다.
  - 구간은 매월 `1-7 / 8-14 / 15-21 / 22-28 / 29-말일`.
  - **일별** 행 = 자동연동 `daily`(현재 2026-11-30~)를 구간 합산. **원장 기록** 행 = 사람이 입력한 주차 합계
    (`state.records` 중 autoSync 아닌 행)를 **기준일이 속한 구간에 그대로** 올린다(값을 날짜로 쪼개지 않음, 배지 `원장 기록`).
  - 일별과 원장 기록은 기간이 겹칠 수 있어(11월 4주차 vs 11/30 일별) **하나의 합계로 더하지 않고 각각 표시**한다.
  - 9월·10월은 원장 기록·일별 자료가 모두 없어 「자료 없음」으로 표시한다(추정치 생성 금지).
  - 월별 보기·날짜 직접 지정(일별 자료만 합산) 보기도 유지.
- **「매출·광고 실적」 탭**
  - 기존 월~일 주차 표(`#salesCockpitWrap`)는 숨기고, 같은 1~7일 기준 표를 이 탭 맨 위에 둔다.
  - 기간(전체/월)·채널 선택, 매출·광고비·추정 공헌이익 카드, 표 안의 원장 행에서 광고비 수정·삭제.
  - 아래 「주간 자동 연동」 패널은 제목을 `자동 연동 원장 · 수수료율 설정`으로 바꿔 원장이 월~일 단위로 저장된다는 점만 남겼다.

## 실적 추가 금액 0원 버그 수정 (2026-12-17)
- 파일: `ledger-input-fix.js` (저장소 루트). `index.html`의 `dashboardHtml()`가 `weekly-v5.js` 뒤에 주입한다(Apps Script 수정 없음).
- 원인: 대시보드 금액 포매터가 `#revenue`·`#adSpend`·`#orders` 입력칸을 `type="text"`로 바꾸고 천 단위 콤마(`1,360,000`)를 넣는데, 대시보드의 `addRecord()`가 그 값을 그대로 `+r`로 변환해 `NaN`이 됐다. `+r < 0` 검증은 `NaN`이라 통과했고, `JSON.stringify(NaN)` → `null`로 저장되어 화면에 매출 `0원`·건수만 표시됐다(예: 2026-12-08 `12월 1주차 · 기타 · orders 7 · revenue null` 행).
- 수정: `ledger-input-fix.js`가 `window.addRecord`를 교체해 콤마·공백·원 표시를 걷어낸 뒤 숫자로 검증·저장한다. 숫자가 아니면 저장하지 않고 해당 칸을 안내한다(광고비 공란은 0).
- 안전장치: `weekly-v5.js`는 `revenue`가 null·빈값·숫자가 아닌 직접 입력 행을 `매출 미입력`으로 표시하고, 그 행 때문에 같은 주차의 일별 합계가 「겹침(합계 제외)」로 빠지지 않게 했다. 단, 이미 null로 저장된 행의 값 자체는 복구되지 않으므로 그 행은 삭제 후 다시 입력해야 한다.
