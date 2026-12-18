# MOYRE Business OS — 인수인계 문서

최종 갱신 **2026-12-18 (KST)** · 대상: 대표(마지호) · 새 사무실 PC · 클로드 코드(Claude Code)
이 문서는 저장소 최상위 `HANDOFF_README.md`로 함께 들어 있습니다. 비밀값(키·비밀번호·토큰)은 **이 문서에 적지 않았습니다**.
어디에 어떤 이름으로 있는지만 적었으니, 값은 해당 위치에서 직접 꺼내 쓰세요.

---

## 0. 한눈에 보는 구성

```
[브라우저]  https://mepeulho-netizen.github.io/moyre-business-os/   ← index.html (GitHub Pages)
   │  로그인(owner/taewon/manager) 후 GAS doPost 호출
   ▼
[Google Apps Script 웹앱]  .../macros/s/AKfycbzrhCJ_.../exec        ← 로그인·저장·백업·doPost 라우터(Code.gs)
   │   ├─ 구글 시트에 원장(records)·설정 저장, Drive JSON 백업
   │   ├─ 카페24 Open API 직접 호출 (Cafe24Api.gs)
   │   └─ 쿠팡·네이버 Open API는 아래 중계 서버 경유 (MarketApi.gs)
   ▼
[AWS Lightsail 중계 서버]  15.165.220.18  ·  https://15.165.220.18.sslip.io
   │  FastAPI(uvicorn 127.0.0.1:8000) + nginx(80/443) + Let's Encrypt
   ├─ GET /coupang/orders/summary · /coupang/products · /coupang/ping
   └─ GET /naver/orders · /naver/products · /naver/status
```

- 화면은 **Apps Script가 만드는 대시보드 HTML**을 GitHub Pages의 `index.html`이 iframe으로 띄우고,
  그 위에 `weekly-v5.js`·`ledger-input-fix.js`를 **주입**해서 「주차별 매출」 패널과 실적 입력 보정을 붙입니다.
  → **주차별 매출·카드 화면은 Apps Script를 고치지 않아도 됩니다.** (저장소 JS만 고치고 푸시하면 반영)

---

## 1. 저장소 · 배포 (GitHub)

| 항목 | 값 |
|---|---|
| 저장소 | `https://github.com/mepeulho-netizen/moyre-business-os` (계정 `mepeulho-netizen`, 커밋 작성자 `moyre-os <mepeulho@gmail.com>`) |
| 브랜치 | `main` (저장소 루트가 그대로 배포됨) |
| 배포 주소 | `https://mepeulho-netizen.github.io/moyre-business-os/` (GitHub Pages) |
| 반영 시간 | `git push` 후 보통 30~60초 |

### 저장소 파일

| 파일 | 역할 |
|---|---|
| `index.html` | 셸 화면(로그인·탭·실시간 채널 뷰). 대시보드 HTML을 iframe에 넣고 아래 스크립트를 주입한다. `GAS_URL`도 여기 있다. |
| `weekly-v5.js` | **주차별 매출 v6** — 대시보드 카드 6개 + 주차 표·막대그래프, 매출·광고 실적 탭의 주차 표/광고비 입력. (이번 개편 대상) |
| `ledger-input-fix.js` | 「실적 추가」 금액칸 콤마(`1,360,000`)가 NaN→0원으로 저장되던 문제를 `addRecord` 교체로 막는다. |
| `weekly-fixed-v1.js` | 옛 주차별 매출 v1 — **주입하지 않음**, 롤백용 보관. |
| `preview-3ch.html` | 실시간 채널(3채널) 화면 단독 검수용 페이지. |
| `apps-script/` | Apps Script 백엔드 소스 사본(+편집기 붙여넣기용 `.txt`) — 5장 참고. |
| `gas.sh`, `gas_call.py` | Apps Script doPost를 터미널에서 호출하는 도구. |
| `manifest.json`, `icon-*.png`, `favicon.png`, `apple-touch-icon.png` | PWA·홈화면 아이콘. |

### 캐시 주의
`weekly-v5.js`를 고치면 **`index.html`의 `?v=` 숫자를 올려야** 브라우저 캐시에 옛 파일이 남지 않습니다.
현재: `weekly-v5.js?v=13`, `ledger-input-fix.js?v=1`

---

## 2. AWS Lightsail 중계 서버 (`moyre-proxy`)

쿠팡·네이버 Open API는 **서명(HMAC/bcrypt) 계산과 IP 제한** 때문에 서버에서만 호출합니다. Apps Script는 이 서버에 토큰 하나만 붙여 요청합니다.

| 항목 | 값 |
|---|---|
| 인스턴스 | Lightsail **15.165.220.18** (월 $5, 512MB) |
| 공개 주소 | `https://15.165.220.18.sslip.io` (http → https 301) |
| 앱 | `/opt/moyre-proxy/app.py` (FastAPI), 실행 `uvicorn app:app --host 127.0.0.1 --port 8000 --workers 1` |
| 서비스 | `moyre-proxy.service` (systemd, User=ubuntu, `Restart=always`, `MemoryMax=300M`) |
| 웹서버 | nginx `sites-enabled/moyre-proxy` — 80→443 리다이렉트, `proxy_pass http://127.0.0.1:8000`, read timeout 120s |
| 인증서 | Let's Encrypt(sslip.io), 자동 갱신 `certbot.timer` (만료 2027-03-04) |
| 로그 | `/var/log/moyre-proxy/service.log`, `/var/log/nginx/moyre-proxy.*.log` |
| SSH 키 | 대표 보관 (`work/aws/lightsail.pem`, 저장소에는 두지 않음) |

### 운영 명령 (서버에서)
```bash
sudo systemctl status moyre-proxy
sudo systemctl restart moyre-proxy        # app.py 수정 후
sudo tail -f /var/log/moyre-proxy/service.log
curl -s https://15.165.220.18.sslip.io/health
sudo systemctl list-timers certbot.timer
```

### 인증 규칙
- 모든 `/coupang/*`·`/naver/*` 요청에 헤더 `X-Proxy-Token: <PROXY_AUTH_TOKEN>` 필수. 없으면 `401`.
- `/health`, `/docs`는 토큰 없이 열린다.
- 쿠팡 주문 요약은 48회 업스트림 호출(40~55초)이라 **서버가 마지막 정상 결과를 캐시**하고 즉시 응답한다
  (`cached`, `cache_age_sec`, `stale` 필드 / `SUMMARY_TTL=300`, `SUMMARY_MAX_STALE=3600`, `SUMMARY_WARM_INTERVAL=210`).
  이 캐시가 없으면 Apps Script 60초·nginx 앞에서 504가 나 **쿠팡 채널이 통째로 사라진다**(2026-12-06 실제 발생).

### 서버 파일·비밀값 위치 (값은 여기 적지 않음)
| 이름 | 위치 | 설명 |
|---|---|---|
| `PROXY_URL`, `PROXY_AUTH_TOKEN` | 서버 `/opt/moyre-proxy/.env` (600 ubuntu) | systemd `EnvironmentFile` |
| `COUPANG_ACCESS_KEY`, `COUPANG_SECRET_KEY`, `COUPANG_VENDOR_ID` | 서버 `/opt/moyre-proxy/secrets.enc` (암호문) | 복호화 마스터 키는 `/etc/moyre-proxy/master.key`(root 전용) → systemd `LoadCredential`로 넘김 |
| `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | 위와 같은 `secrets.enc` | 네이버 커머스 API |
| (로컬 사본) `PROXY_URL`, `PROXY_AUTH_TOKEN` | 작업 PC `work/aws/.env.proxy` | **저장소에 넣지 않는다** |

> **메모**: 서버 코드(`app.py`)와 `secrets_tool.py`는 저장소에 없다(서버에만 있음). 새 PC로 옮길 때는
> 서버에서 `/opt/moyre-proxy/`를 `scp`로 한 번 내려받아 `work/aws/moyre-proxy/`처럼 보관하는 것을 권장.

### 키 만료
- 쿠팡 Open API 키: **2027-06-02 10:56** 만료(180일). 만료 14일 전 재발급 → `secrets.enc` 교체 → `systemctl restart moyre-proxy`.
- 카페24 액세스 토큰 2시간 / 리프레시 2주 (자동 갱신, 3분 전 갱신 로직).

---

## 3. 채널 연동 구조

### 3-1. 카페24 (자사몰) — Apps Script가 직접 호출
- 앱: 카페24 개발자센터 `MOYRE Business OS` / Redirect URI `https://moyre.co.kr`
- 수집: `/api/v2/admin/orders`(최근 30일, `embed=items`) + `/api/v2/admin/products`(`embed=variants`)
- 토큰·Client ID/Secret: Apps Script **스크립트 속성** `CAFE24_CLIENT_ID` · `CAFE24_CLIENT_SECRET` · `CAFE24_ACCESS_TOKEN` · `CAFE24_ACCESS_EXP` · `CAFE24_REFRESH_TOKEN` · `CAFE24_REFRESH_EXP` · `CAFE24_SCOPES`
- 저장: 스프레드시트 숨김 시트 `__MOYRE_CAFE24` + CacheService(6시간). 갱신: `cafe24SyncJob` 5분 트리거
- 채널 분리: 상품코드 `P000000Z` = **태원빠 공구**, 그 외 = **자사몰 일반**
- 매출 기준: 실결제(`actual_order_amount.payment_amount`), 취소·반품 제외

### 3-2. 쿠팡 · 스마트스토어(네이버) — 중계 서버 경유
- `MarketApi.gs`가 `PROXY_URL`+`PROXY_AUTH_TOKEN`(스크립트 속성)으로 `/coupang/orders/summary?days=8`,
  `/coupang/products?stock=true`, `/naver/orders?days=8`, `/naver/products`를 읽는다.
- 저장: 숨김 시트 `__MOYRE_MARKET` + CacheService(6시간). 갱신: `marketSyncJob` 5분 트리거.
- 한 채널만 실패하면 그 채널은 **직전 정상 스냅샷을 이어받아**(`stale:true`) 보여 주고, 둘 다 실패하면 스냅샷을 덮어쓰지 않는다.
- 매출 기준: 쿠팡=결제금액(상품가+배송비), 스마트스토어=결제금액, 취소·반품 제외.

### 3-3. 메타(Meta) 광고 — **API 연동 없음(의도된 상태)**
- 2026-12-13 연동을 시도했지만 인증 루프로 중단했고, 대표 판단으로 **“광고 API는 긁지 않는다”**로 정리됐다.
- 그래서 **광고비는 사람이 입력**한다: 「매출·광고 실적」 탭 → **주차별 광고비 직접 입력 표**(네이버 / 쿠팡 / 카페24 3칸).
  메타 광고비는 자사몰 몫이므로 **카페24 칸**에 넣는다. 입력 즉시 저장되고 총 광고비·ROAS에 반영된다.
- 캠페인 운영·확인은 메타 광고관리자에서 대표가 직접 한다(코드·서버 작업 없음).

### 3-4. 주차별 매출 패널이 읽는 자료
- 원장(`state.records`) 중 **자동연동(`autoSync`) 행의 `daily`**(채널·일자별 실결제 매출/주문/수량) — 별도 API 호출 없음.
- 사람이 넣은 **직접 입력 주차**(`autoSync` 없음) 행 — 기준일이 속한 구간에 그대로 올린다(날짜로 쪼개지 않음).
- 같은 구간에 둘 다 있으면 **직접 입력 값을 쓰고 그 구간의 일별 값은 합계에서 뺀다**(두 번 더하지 않음).
- 채널 수수료율은 `state.settings.channelFees`(대시보드에서 수정, 실측: 쿠팡 9.80% · 네이버 2.57% · 카페24 3.03%).

---

## 4. Google Apps Script 구조와 재배포

### 구성
| 파일 | 역할 |
|---|---|
| `Code.gs` (**저장소 사본 없음**, 편집기에서 직접 관리, 약 85KB) | 로그인·권한, 저장(`saveData`), Drive 백업, `doPost` 라우터, `embeddedDashboard`(Dashboard.html 반환) |
| `Dashboard.*` | 대시보드 화면 HTML. 배포본은 `apps-script/Dashboard.v28.txt`(v28, [일별] 탭 포함) |
| `Cafe24Api.gs` / `.txt` | 카페24 OAuth·수집·집계 스냅샷, 5분 트리거 |
| `MarketApi.gs` / `.txt` | 쿠팡·네이버(중계 서버 경유) 수집, 3채널 병합 `readChannelsRealtime`, 5분 `marketSyncJob` |
| `WeeklyAuto.gs` / `.txt` | 원장에 **월~일 주 단위** 자동 주차 적재(4채널 분리), 수수료율 기본값, 품절 알림 |
| `Setup.gs` | 최초 1회용 도우미(카페24 인증 코드 교환 등). 설정 끝나면 지워도 됨 |

- doPost 허용 함수(v19): `login, logout, readData, saveData, backupNow, embeddedDashboard, readCafe24Realtime, syncCafe24Now, readChannelsRealtime, syncChannelsNow, marketSetup`
- 조회는 로그인 계정 모두, **동기화(`syncCafe24Now`·`syncChannelsNow`·`marketSetup`)는 오너 전용**.
- 스크립트 속성 키 이름: `PROXY_URL`, `PROXY_AUTH_TOKEN`, `CAFE24_*` (4장·2장 표 참고)

### 재배포 절차 (Apps Script 편집기는 파일 업로드를 못 받는다)
1. `script.google.com` → 해당 프로젝트(스프레드시트에 붙은 스크립트) 열기
2. 고친 파일을 편집기에서 **Ctrl+A → Ctrl+V**로 붙여넣기 (`.txt` 사본이 붙여넣기용. `.gs`와 `.txt`를 함께 갱신하는 규칙)
   - `Dashboard` 변경 시 `Dashboard.html`에, `MarketApi`·`Cafe24Api`·`WeeklyAuto` 변경 시 각 `.gs`에
3. **배포 → 배포 관리 → 편집(연필) → 버전: 새 버전 → 배포**
   - 기존 배포를 편집하면 **URL(`/exec`)이 그대로 유지**된다. 새 배포를 만들면 `index.html`의 `GAS_URL`도 바꿔야 한다.
4. 확인 (터미널, 저장소 루트에서)
```bash
python3 gas_call.py login '["owner","<비밀번호>"]'        # → token
python3 gas_call.py readChannelsRealtime '["<token>"]'    # 3채널 스냅샷
python3 gas_call.py syncChannelsNow '["<token>"]'         # 오너 전용 즉시 동기화(약 45초)
```
> `gas_call.py`는 `@file:` 접두사로 값을 파일에서 읽을 수 있다(비밀값을 인자에 남기지 않을 때).
> 예: `python3 gas_call.py marketSetup '["<token>","https://15.165.220.18.sslip.io","@file:../aws/.env.proxy"]'` → `PROXY_AUTH_TOKEN=` 줄을 읽는다.

### 최초 세팅(새로 만들 때만)
1. 스크립트 속성에 `PROXY_URL`, `PROXY_AUTH_TOKEN` 넣기
2. 오너 토큰으로 `marketSetup` 한 번 호출 → 속성 저장 + 5분 트리거 등록 + 첫 동기화
3. 카페24는 인증 코드 교환(`Setup.gs`) 후 `CAFE24_*` 속성이 채워졌는지 확인

---

## 5. 새 사무실 PC 세팅 (git clone → 클로드 코드 → 푸시)

### 한 번만 하는 세팅
```bash
# 1) 도구 확인 (Git, Python 3.10+, Node/npm)
git --version && python3 --version && node -v

# 2) 저장소 복제 (GitHub 계정: mepeulho-netizen 로그인/토큰 필요)
git clone https://github.com/mepeulho-netizen/moyre-business-os.git
cd moyre-business-os
git config user.name  "moyre-os"
git config user.email "mepeulho@gmail.com"

# 3) 클로드 코드 설치 (없을 때)
npm install -g @anthropic-ai/claude-code
claude --version

# 4) 파이썬 의존성 (gas_call.py 실행용)
python3 -m pip install --user requests
```

### 클로드 코드에 먼저 물려 줄 것
1. 이 폴더에서 `claude` 실행 → 프로젝트 루트가 `moyre-business-os`인지 확인
2. 함께 읽힐 문서: 이 `HANDOFF_README.md`, `apps-script/README.md`
3. 비밀값은 **채팅에 붙여넣지 않는다.** 필요한 값은 `work/aws/.env.proxy` 같은 로컬 파일 경로만 알려 주고,
   `gas_call.py`의 `@file:` 기능으로 읽게 한다.
4. 대표 승인 원칙: **전화·문자는 사전 승인**, 결제·삭제·계정 변경은 사전 승인, 그 외 읽기·초안은 자유.

### 작업 → 배포 체크리스트
```bash
git pull --rebase                     # 시작 전 최신화
# ... 수정 ...
git status && git diff                # 무엇이 바뀌었는지 확인
git add -A && git commit -m "fix(...): 내용"
git push origin main
# 30~60초 뒤 https://mepeulho-netizen.github.io/moyre-business-os/ 확인
```
- `weekly-v5.js` 등 주입 스크립트를 고쳤으면 **`index.html`의 `?v=` +1** (현재 13)
- 푸시 후에는 시크릿 창 또는 강력 새로고침(Ctrl+Shift+R)으로 확인
- Apps Script를 건드렸으면 **4장 재배포 절차**까지 해야 화면에 반영된다

### 로컬 확인(선택)
```bash
python3 -m http.server 8080     # http://localhost:8080/index.html → GAS 로그인 필요
```

---

## 6. 이번 개편 변경 내역 (2026-12-18 · 미푸시)

**커밋 3개(로컬)** — GitHub 연결이 `needs_reauth` 상태라 **로컬 커밋만 되어 있고 아직 푸시하지 않았다.**
연결이 살아나면 `cd moyre-business-os && git push origin main` 한 번이면 배포된다.

| 커밋 | 내용 |
|---|---|
| `379e4fc` | feat(w5): 기본 보기 '이번 달 1일~오늘' · 핵심 카드 6개로 개편 (+ `gas_call.py` 평문 비밀번호 제거, `.gitignore`) |
| `5fef697` | docs: 인수인계 문서(HANDOFF_README) 추가 |
| `b79b7ee` | docs(handoff): Apps Script 붙여넣기용 `Cafe24Api.txt`·`MarketApi.txt` 추가 |
| `e1fa747` | fix(w5): 기본 보기 달을 **달력 기준 이번 달**로 고정 (연동 자료가 지난달에 멈춰 있어도 이번 달 1일~오늘을 보여 줌) |

### 바뀐 것
| 항목 | 이전 | 이후 |
|---|---|---|
| 기본 보기 | `전체(9월~현재)` — 11/30(자료 시작일)부터 표에 잡힘 | **`이번 달(1일~오늘)`** — 달력 기준 이번 달 1일~오늘만. `월별`·`전체`·`날짜 직접 지정`은 버튼으로 유지 |
| 상단 카드 | 5개(일별 매출·직접 입력 매출·이번 달·광고비·추정 공헌이익) | **6개: 총 매출 · 자사몰 · 쿠팡 · 스마트스토어 · 총 광고비 · ROAS** |
| 추정 공헌이익 | 카드 2개(대시보드·실적 탭) | **삭제**(계산이 부정확하다는 판단) |
| 안내 문구 | `중복 11/30·12/1·12/2 외 12일 22,061,943원 제외` 등 긴 설명 | **삭제**. 상단 안내는 `자동연동 일별 자료 2026-11-30 ~ 2026-12-18 · 매출은 취소·반품 제외 실결제 기준입니다.` 한 줄 |
| 주차 표 열 | 구간·자료·5채널·매출 합계·주문·**수수료**·광고비·**공헌이익** | 구간·자료·5채널·매출 합계·주문·광고비 (수수료·공헌이익 열 제거) |
| 자사몰 카드 | — | `자사몰 일반 + 태원빠 공구` 합산, 보조줄에 `공구 ○원 포함 · 비중 ○%` |
| 실적 탭 | 기간 기본 `전체`, 카드 4개 | 기간 기본 **`이번 달(1일~오늘)`**, 카드 **같은 6개**, 광고비 입력 표는 선택한 달의 4주차 |
| 캐시 | `weekly-v5.js?v=12` | `?v=13` |
| 기타 | `gas_call.py` 사용 예시에 평문 비밀번호가 있었다 | **자리표시자(`<비밀번호>`)로 교체** |

### 그대로 둔 것
- 금액 표기: 천 단위 콤마 + `원`, 0원도 `0원`으로 표시(추정치 생성 안 함).
- 4주차 정의: `1-7 / 8-14 / 15-21 / 22-말일` 고정, 표는 최신 월·최신 주차가 위.
- 합산 규칙: 일별 자료와 직접 입력 주차가 같은 구간에서 겹치면 **직접 입력 값을 한 번만** 사용(중복 합산 방지).
- 광고비 입력: 네이버/쿠팡/카페24 주차별 입력 → 총 광고비·ROAS 즉시 반영(자동 저장).
- 「실적 추가」 콤마 입력 보정(`ledger-input-fix.js`).

### 검증 결과 (2026-12-18)
- 문법 검사(esprima) 통과, 실제 렌더 실행 검사 **99건 전부 통과**(가짜 자료 기준):
  카드 6개·순서, 총매출/자사몰/쿠팡/스마트스토어 금액과 비중, 총 광고비·광고비율·ROAS, 주문 건수,
  기본 보기 = 이번 달(1일~오늘), `추정 공헌이익`·`중복`·`11/30` 문구 0건, 실적 탭 카드/기간 기본값,
  자료 없음·광고비 미입력·주차 광고비 입력 반영까지 확인.
- **실데이터 화면 확인은 푸시 후 브라우저에서 한 번 필요**(로그인 세션 필요).

---

## 7. 알아 둘 기술 부채·주의

1. **`Code.gs` 사본이 저장소에 없다** (85KB, 편집기에서만 관리) → PC를 옮기거나 사고가 나면 복구가 어렵다. 조만간 `apps-script/Code.gs.txt`로 한 번 떠 두는 것을 권장.
2. **중계 서버 코드(`app.py`)도 저장소에 없다** → 서버에서 `scp`로 내려받아 `work/aws/moyre-proxy/`에 보관 권장.
3. **`apps-script/Dashboard.v28.txt`는 2026-12-04에 저장한 사본**이다. 그 뒤 편집기의 `Dashboard.html`이 바뀌었다면
   편집기에서 다시 내려받아 `Dashboard.vNN.txt`로 갱신해야 한다(그 전까지는 이 사본이 기준).
   `Cafe24Api.txt`·`MarketApi.txt`는 2026-12-18 기준 `.gs`와 같은 내용으로 맞춰 둔 붙여넣기용 사본이다.
4. 대시보드 HTML(Apps Script 쪽)에는 **추정 공헌이익·손익 패널이 아직 남아 있다** (이번 개편은 저장소 JS 화면만 정리).
   대시보드의 「핵심 지표」·「기간별 집계」·「손익 구조」까지 줄이려면 `Dashboard.html` 수정 + 재배포가 필요하다.
5. 로그인 세션이 자주 풀린다(모이르·아뜰랑 공통). 자동화를 상시 돌리려면 세션 유지 방안이 필요.
6. 카페24 재고관리 미사용 옵션(16개) 때문에 공구 판매가 단품 재고를 차감하지 않는다 — OS 표시와 실재고가 어긋난다.
7. `PROXY_AUTH_TOKEN`이 바뀌면 **서버 `.env`와 Apps Script 스크립트 속성을 함께** 바꿔야 한다.
