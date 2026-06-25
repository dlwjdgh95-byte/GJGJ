# 01. 구글(시트/Apps Script) 설정 가이드

이 문서는 **시트 측 두뇌**인 Google Apps Script를 폼 응답 시트에 붙이고,
폰(Tasker)이 접근할 웹앱으로 배포하는 절차를 설명합니다.

소요 시간: 약 15분. 한 번만 설정하면 됩니다.

---

## 0. 사전 준비물

- 구글폼 1개와, 그 응답이 적재되는 **응답 시트**(구글폼 편집 → 응답 → 시트로 연결)
- 폼에 최소 **이름**, **연락처(전화번호)** 질문이 있어야 합니다. 안내 문안에 쓸 추가 질문(참여 회차 등)이 있으면 더 좋습니다.
- (이 구성은 즉시 푸시 Join을 **사용하지 않습니다.** 폰에서 "대기건 확인" 버튼/저빈도 폴링으로 가져옵니다.)

---

## 1. Apps Script 프로젝트 만들기

1. 응답 시트를 엽니다.
2. 상단 메뉴 **확장 프로그램 → Apps Script** 클릭.
3. 기본으로 생긴 `Code.gs` 내용을 모두 지우고, 이 저장소의 **`apps-script/Code.gs`** 내용을 붙여넣습니다.
4. 좌측 **프로젝트 설정(톱니바퀴) → "appsscript.json 매니페스트 파일 표시"** 체크.
   생성된 `appsscript.json` 내용을 이 저장소의 **`apps-script/appsscript.json`** 으로 교체합니다.
5. **저장**(Ctrl/Cmd+S).

---

## 2. CONFIG 값 채우기

`Code.gs` 상단의 `CONFIG` 객체를 본인 환경에 맞게 수정합니다.

| 항목 | 설명 | 예시 |
|---|---|---|
| `SECRET_TOKEN` | 웹앱 보호용 비밀 토큰. **길고 무작위**하게. 폰의 Tasker에도 같은 값을 넣습니다. | `k9Xq2_7fLm...` |
| `PROGRAM_NAME` | 문안/연락처 저장명에 쓰일 프로그램명 | `긁적긁적` |
| `JOIN_ENABLED` | 푸시 사용 여부. **이 구성은 `false`(폴링/수동 버튼)**. 나중에 즉시 푸시 원하면 `true`로 바꾸고 아래 두 값 채움 | `false` |
| `JOIN_API_KEY` / `JOIN_DEVICE_ID` | (Join 사용 시에만) Join 계정 API Key / 폰 deviceId. 미사용이면 빈 값 | `''` |
| `RESPONSE_SHEET_NAME` | 응답 탭 이름. 비우면 첫 번째 시트 사용 | `'설문지 응답 시트1'` |
| `COLS.NAME` / `COLS.PHONE` | **헤더(1행)와 정확히 일치하는** 컬럼명 (이 폼은 이미 채워둠) | `'이름'`, `'연락처'` |
| `COLS.*` (추가) | 문안 템플릿에서 쓸 추가 질문의 헤더명 | `'참여희망 회차'` |
| `MESSAGE_TEMPLATE` | 안내 문안. `{NAME}`, `{SESSION}` 등 `COLS` 키와 `{PROGRAM_NAME}` 치환 | 본문 참고 |

> **토큰 만드는 법(예)**: 브라우저 콘솔에서
> `crypto.randomUUID()+crypto.randomUUID()` 실행 → 결과 복사.
> 또는 비밀번호 생성기. **절대 이 저장소에 실제 토큰/키를 커밋하지 마세요.**

### 헬퍼 컬럼은 자동 생성됩니다
`_status`, `_phone_010`, `_phone_e164`, `_message`, `_sent_at`,
`_contact`, `_hold_reason` 컬럼은 스크립트가 시트 헤더 끝에 **자동으로 추가**합니다.
직접 만들 필요 없습니다(이름을 바꾸려면 `CONFIG.SYS_COLS`에서 변경).

---

## 3. 권한 승인 + 트리거 생성

1. 에디터 상단 함수 선택 드롭다운에서 **`setupTrigger`** 선택 → **실행**.
2. 처음 실행 시 권한 동의창이 뜹니다.
   - "이 앱은 Google에서 확인하지 않았습니다" 경고가 나오면
     **고급 → (안전하지 않음으로 이동) 프로젝트명으로 이동** 클릭 → 권한 허용.
   - 본인 소유 스크립트이므로 안전합니다. (요청 스코프: 시트 읽기/쓰기, 외부 요청, 트리거)
3. 실행이 끝나면 **설치형 onFormSubmit 트리거**가 생성됩니다.
   (좌측 **트리거(시계 아이콘)** 메뉴에서 확인 가능)
4. `_Log` 탭과 헬퍼 컬럼이 자동 생성되었는지 시트에서 확인합니다.

> **왜 설치형 트리거인가?** 폼 제출 시 검증·정규화·문안 생성을 **구글 서버에서 자동**으로
> 끝내두기 위함입니다(폰이 꺼져 있어도 동작). 폰은 나중에 폴링/버튼으로 결과만 가져갑니다.
> (설치형 트리거는 나중에 Join 푸시를 켤 때도 그대로 재사용됩니다.)

### (선택) 기존 응답 일괄 처리
도입 전에 이미 쌓인 응답이 있다면, `backfillPending` 함수를 1회 실행하면
빈 상태 행들을 검증·문안 생성 후 `READY`로 전환합니다.
> ⚠️ 이 폼에는 2024년부터 쌓인 신청이 **수십 건** 있습니다. backfill을 돌리면 그게 전부
> 발송 대기(`READY`)로 잡힙니다. **앞으로 들어올 신규 신청만** 처리하려면 실행하지 마세요.

---

## 4. 웹앱으로 배포 (폰이 접근할 엔드포인트)

1. 에디터 우상단 **배포 → 새 배포**.
2. 톱니바퀴 → **웹 앱** 선택.
3. 설정:
   - **설명**: 예) `gjgj sms v1`
   - **실행 주체(Execute as)**: **나(본인 계정)**
   - **액세스 권한(Who has access)**: **모든 사용자(Anyone)**
     - Tasker는 구글 OAuth 로그인을 할 수 없으므로 익명 접근이 필요합니다.
     - 대신 **모든 요청은 `SECRET_TOKEN`으로 보호**됩니다(토큰 없으면 거부).
4. **배포** → 권한 한 번 더 승인 → **웹 앱 URL** 복사.
   (형식: `https://script.google.com/macros/s/XXXX/exec`)
5. 이 URL과 `SECRET_TOKEN`을 폰의 Tasker 변수에 넣습니다(`02-tasker-setup.md` 참고).

> **코드를 수정한 뒤에는** 반드시 **배포 → 배포 관리 → (연필) 편집 → 버전: 새 버전 → 배포**
> 로 재배포해야 변경이 반영됩니다. URL은 그대로 유지됩니다.

---

## 5. 웹앱 동작 빠른 점검 (브라우저)

배포 URL 뒤에 파라미터를 붙여 브라우저에서 직접 확인할 수 있습니다.

- 대기 건수 확인:
  `…/exec?action=pending&token=당신의_토큰`
  → `{"ok":true,"count":N,"hold":H,"failed":F}` (발송대기/보류/실패 건수)
- 다음 READY 행 가져오기(읽기 전용, 상태 안 바꿈):
  `…/exec?action=next&token=당신의_토큰`
  → `{"ok":true,"none":false,"row":3,"name":"...","domestic":"010...","message":"..."}`
- 토큰을 틀리게 주면 `{"ok":false,"error":"unauthorized"}` 가 나와야 정상.

> POST 액션(`markSent` 등)은 Tasker가 호출하므로 브라우저로 테스트하지 않아도 됩니다.

---

## API 요약 (Tasker 연동용)

| 메서드 | 파라미터 | 동작 |
|---|---|---|
| GET | `action=next&token=` | 가장 오래된 `READY` 행 1건 JSON 반환(없으면 `none:true`) |
| GET | `action=pending&token=` | 발송대기(`READY`)/보류(`HOLD`)/실패(`FAILED`) 건수 |
| POST | `action=markSent&row=N&token=` | 상태 `SENT`+발송시각(이미 SENT면 `duplicate:true`로 무시 — 멱등성) |
| POST | `action=markFailed&row=N&reason=...&token=` | 상태 `FAILED`+사유 기록 |
| POST | `action=markContact&row=N&token=` | 연락처 저장됨 표시(`_contact=Y`) |

---

## 문제 해결

- **웹앱이 unauthorized**: Tasker의 토큰과 `CONFIG.SECRET_TOKEN`이 정확히 같은지 확인.
- **컬럼을 못 찾음(문안이 비어 있음)**: `CONFIG.COLS` 값이 시트 1행 헤더와 **글자 그대로**
  일치하는지 확인(앞뒤 공백 주의).
- **수정했는데 반영 안 됨**: 4번의 **재배포(새 버전)** 를 했는지 확인.
