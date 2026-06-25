# 02. Tasker(폰) 설치 가이드

> ⚠️ **이 문서는 Phase 2(나중에) 입니다. 현재 단계에서는 필요 없습니다.**
> 현재(Phase 1)는 Tasker 없이 구글(Apps Script)만으로 동작합니다 — 신청이 들어오면
> 텔레그램으로 **완성된 문안 + 번호**가 오고, 운영자가 **직접 문자로 발송**하며, 구글 연락처는
> 서버가 자동 저장합니다(`README.md`/`docs/01` 참고). 아래 Tasker 자동 발송은 추후 "직접 발송"
> 단계를 자동화하고 싶을 때 적용하세요. 내용은 그대로 보존되어 있습니다.

이 문서는 운영자 개인 안드로이드폰에서 **Tasker**로
"(텔레그램 알림 수신) → 대기건 확인 버튼 → 문안 확인 → SMS 발송 → 상태 갱신 → 연락처 저장 → 결과 요약"
흐름을 구성하는 단계별 가이드입니다.

> 신청이 들어오면 **텔레그램으로 즉시 알림**이 옵니다(구글 쪽 설정, `01-google-setup.md`).
> 그 알림을 보고 아래 "대기건 확인" 버튼을 누르면 Tasker가 발송 처리를 합니다.

> 먼저 `01-google-setup.md`를 끝내고 **웹앱 URL**과 **SECRET_TOKEN**을 준비하세요.

---

## A. 사전 준비 (필수)

1. **앱 설치**
   - Tasker (유료, Play 스토어) — 이거 하나면 됩니다.
   - (이 구성은 **Join을 사용하지 않습니다.** 즉시 푸시가 필요해지면 그때 Join을 추가하세요.)
2. **Tasker 권한 부여**
   - 설정 → 앱 → Tasker → 권한: **SMS(전송)**, **연락처(읽기/쓰기)**, **알림** 허용.
   - **배터리 최적화 예외**: 설정 → 배터리 → Tasker → "최적화 안 함(제한 없음)".
     (트리거가 백그라운드에서 죽지 않도록 — 핵심)
   - **잠금화면 발송**: 제조사에 따라 잠금 상태에서 SMS 전송이 막힐 수 있습니다.
     테스트(섹션 E)에서 잠금 상태로 한 번 확인하세요.
3. **(권장) 기본 SMS 앱 경고**: 안드로이드는 기본 문자 앱이 아닌 앱의 SMS 전송에
   제약이 있을 수 있습니다. Tasker `Send SMS`가 막히면 섹션 F의 대안을 사용하세요.

---

## B. 전역 변수 설정 (한 번만)

Tasker → 변수(Vars) 탭에서 전역 변수 2개를 만듭니다. (이름은 `%`로 시작, 대문자 = 전역)

| 변수 | 값 |
|---|---|
| `%WEBAPP` | `01`에서 복사한 웹앱 URL (`https://script.google.com/macros/s/XXXX/exec`) |
| `%TOKEN` | `CONFIG.SECRET_TOKEN`과 **동일한** 비밀 토큰 |

> 변수 추가: 변수 탭 → `+` → 이름 입력 → 길게 눌러 값 편집.
> 토큰을 코드에 직접 적지 않고 변수로 두면 관리가 쉽습니다.

---

## C. 핵심 Task 만들기 — "신규신청처리"

Tasker → Tasks 탭 → `+` → 이름 `신규신청처리`. 아래 액션을 **순서대로** 추가합니다.
(각 액션은 `+` 버튼 → 카테고리에서 선택)

### 1) READY 행 가져오기 — HTTP Request (GET)
- 액션: **Net → HTTP Request**
- Method: `GET`
- URL: `%WEBAPP?action=next&token=%TOKEN`
- (응답은 Tasker 변수 `%http_data`에 저장됩니다)

### 2) 응답 파싱 — JSON Read 또는 변수 추출
- 액션: **Code → Variable Convert** 가 아니라, 간단히 **Structure Output (JSON)** 사용:
  - HTTP Request 액션의 하단 옵션 **"Structure Output (JSON, etc)"** 를 **켜면**
    `%http_data.ok`, `%http_data.none`, `%http_data.row`, `%http_data.name`,
    `%http_data.domestic`, `%http_data.message`, `%http_data.contactName`
    형태로 바로 접근할 수 있습니다.
- 결과를 다루기 쉽게 지역 변수로 복사(액션: **Variable Set**):
  - `%row` ← `%http_data.row`
  - `%name` ← `%http_data.name`
  - `%num` ← `%http_data.domestic`
  - `%msg` ← `%http_data.message`
  - `%cname` ← `%http_data.contactName`

### 3) 대기 건 없으면 종료
- 액션: **Task → If** `%http_data.none ~ true`
  - **Flash** `대기 중인 신청이 없습니다.`
  - **Stop**
- **End If**
- (또는 `%http_data.ok ~ false` 일 때도 Flash 후 Stop — 토큰 오류/네트워크 오류 통지)

### 4) 확인 발송 — 미리보기 띄우고 운영자 선택 받기 (반자동 핵심)
- 액션: **Alert → Popup** 또는 **Alert → Notify**(액션 버튼 포함). 권장은 **Popup**:
  - 액션: **Alert → Popup**
    - Title: `발송 확인: %name (%num)`
    - Text: `%msg`
    - **Timeout**: 0 (자동으로 닫히지 않게)
  - Popup만으로는 "예/아니오"를 받기 어려우므로, 다음 액션으로 **선택 대화상자**를 둡니다:
  - 액션: **Alert → Menu** (또는 **Input → Variable Query** 의 버튼)
    - 항목: `발송`, `취소`
    - 결과가 `%select` 같은 변수에 들어오도록 설정
- **If** `%select ~ 취소` → **Flash** `발송 취소됨` → **Stop**.

> **더 단순한 대안**: **Notify(알림)** 액션에 **Action Button** 2개(`발송`/`건너뜀`)를 달고,
> 각 버튼이 별도 Task를 실행하게 하는 방식도 됩니다. 잠금화면에서 버튼만 눌러 발송할 수 있어
> 편리합니다(섹션 D 참고). 처음엔 Popup+Menu가 직관적입니다.

### 5) SMS 발송 (운영자가 "발송" 선택했을 때만 도달)
- 액션: **Phone → Send SMS**
  - Number: `%num`
  - Message: `%msg`
  - **Store Result In**: `%smsok` (선택 — 일부 버전 지원)

### 6) 발송 성공 → 즉시 상태 갱신 (멱등성 핵심)
- 액션: **Net → HTTP Request**
  - Method: `POST`
  - URL: `%WEBAPP`
  - Body / Content-Type: `application/x-www-form-urlencoded`
  - Body: `action=markSent&row=%row&token=%TOKEN`
- (서버가 `duplicate:true`를 주면 이미 발송된 건 — 무시해도 안전)

### 7) 연락처 저장 (번호 중복이면 건너뜀)
- 먼저 기존 연락처 조회 — 액션: **Phone → Test (Type: Contact Number? )** 또는
  **Contacts** 관련 액션으로 `%num` 존재 여부 확인. 결과 변수 `%exists`.
  - 간단히: **Variable Set** `%exists` ← (조회 결과)
- **If** `%exists` 가 비어있음(=없음):
  - 액션: **App → Insert Contact** 사용 가능하면 사용. 미지원 버전은
    **System → Send Intent** 로 연락처 추가 인텐트 호출:
    - Action: `android.intent.action.INSERT`
    - Mime Type: `vnd.android.cursor.dir/contact`
    - Extra: `name:%cname`
    - Extra: `phone:%num`
    - (이 방식은 연락처 앱 추가 화면을 띄움 — 저장만 탭하면 됨)
  - 또는 완전 무인 저장을 원하면 **AutoContacts** 플러그인의 "Create/Update Contact"
    액션을 사용(이름=`%cname`, 번호=`%num`). 권장.
- **End If**
- 저장 후 보고 — 액션: **Net → HTTP Request** POST `action=markContact&row=%row&token=%TOKEN`

### 8) 결과 카운터 누적 + 다음 건 확인
- **Variable Add** `%cnt_sent` (+1)
- (여러 건 연속 처리) **Goto Action 1** 또는 이 Task를 다시 호출해
  남은 READY가 없을 때까지 반복. 종료 시 섹션 D의 요약 알림.

### 9) (발송 실패 처리) — 5)에서 실패 시 분기
- `Send SMS` 직후 **If** `%smsok ~ false`(또는 에러 감지):
  - 액션: **Net → HTTP Request** POST
    `action=markFailed&row=%row&reason=SMS+%send+fail&token=%TOKEN`
  - **Notify** `발송 실패: %name (%num)` (소리/우선순위 높게)
  - `%cnt_fail` (+1)

---

## D. Profile / 버튼 만들기 (트리거 연결)

신청 알림은 **텔레그램으로** 옵니다(구글 쪽이 보냄). 알림을 본 뒤 아래 방법으로
대기 신청을 가져와 처리합니다. 모두 같은 `신규신청처리` Task를 실행합니다.

### ① 수동 버튼 (권장 — 가장 단순)
- 홈 화면을 길게 눌러 위젯 추가 → **Tasker → Task** 위젯 → `신규신청처리` 연결.
- **텔레그램 알림을 보면** 이 버튼을 **탭 한 번** → 대기 신청 확인·발송.

### ② 저빈도 자동 폴링 (선택 — 알림을 못 본 날 대비)
- Tasker → Profiles → `+` → **Time** → 매 3시간(또는 하루 2~3회) → Task `신규신청처리`.
- 텔레그램 알림을 놓쳐도 누락되지 않도록 하는 안전망. 자주 돌릴 필요 없음.
- 폴링은 `action=next`가 READY가 없으면 즉시 종료하므로 부담 없음.

### ③ (선택) 텔레그램 알림으로 자동 실행
- 완전 자동을 원하면 Tasker → Profiles → **Event → UI → Notification** →
  Owner App = 텔레그램 → Task `신규신청처리`. 텔레그램 알림이 뜨면 자동으로 Task가 실행됩니다.
  (알림 접근 권한 필요. 우선은 ①수동 버튼으로 시작하길 권장)

> 여러 경로가 동시에 같은 행을 잡아도, 발송 전 운영자 확인 단계가 있고
> `markSent`가 멱등적이라 **중복 발송은 발생하지 않습니다**.

### (선택) 시작 시 보류/실패 건수 표시
텔레그램 알림과 별개로, Task 시작 시 `action=pending`을 호출해 **밀린 보류·실패 건**을
한눈에 보여줄 수 있습니다. (Task `신규신청처리` 맨 앞 또는 끝에 배치)
- 액션: **Net → HTTP Request** GET `%WEBAPP?action=pending&token=%TOKEN`
  (Structure Output JSON 켜기 → `%http_data.count/.hold/.failed`)
- **If** `%http_data.hold > 0` 또는 `%http_data.failed > 0`:
  - **Notify** `확인 필요: 보류 %http_data.hold / 실패 %http_data.failed (시트 _status 확인)`

### 결과 요약 알림
`신규신청처리`가 더 이상 READY가 없을 때(섹션 C-3 종료 지점) 마지막에:
- 액션: **Alert → Notify**
  - Title: `처리 요약`
  - Text: `성공 %cnt_sent / 실패 %cnt_fail / 보류·실패는 시트 _status 확인`
- 그리고 카운터 초기화(**Variable Clear** `%cnt_sent`, `%cnt_fail`).

> 보류(HOLD)·실패(FAILED) 상세 사유는 시트의 `_status`/`_hold_reason` 컬럼과
> `_Log` 탭에서 확인합니다.

---

## E. 수용 기준 테스트 (폰+시트 통합)

`03-recommendations.md`가 아니라 여기서 끝까지 한 번 돌려보세요.

1. 테스트 폼 1건 제출(정상 이름/번호) → 시트 `_status=READY`, `_phone_010`/`_message` 채워짐 확인.
2. **홈 "대기건 확인" 버튼 탭** → `신규신청처리` 실행 → **문안 미리보기 팝업**이 템플릿+데이터로
   정확히 표시.
3. **발송** 선택 → 테스트 번호로 실제 문자 수신.
4. 시트 `_status=SENT` + `_sent_at` 갱신 즉시 확인.
5. **버튼 한 번 더 탭** → "대기 중인 신청이 없습니다" (같은 건 재발송 안 됨 = 멱등성).
6. 연락처에 `[긁적긁적] 이름` 저장 확인. 같은 번호로 또 신청 → 연락처 **중복 생성 안 됨**.
7. 번호를 일부러 이상하게(예: `123`) 제출 → 시트 `_status=HOLD`, 발송 안 됨. 버튼 탭 시
   **"보류 N건" 알림** 표시(섹션 D의 시작 알림).
8. 비행기모드로 두고 발송 시도 → **실패 알림** + 시트 `_status=FAILED`.
9. 시트 `_Log` 탭에 단계별 기록이 남았는지 확인(관측성).
10. 폰 잠금 상태에서 6~9를 한 번 더(잠금화면 발송 가능 여부 확인).

---

## F. 자주 막히는 지점 / 대안

- **Send SMS가 안 나감**: 기본 문자 앱 제약일 수 있음. 대안:
  (a) AutoTools/AutoNotification 등 플러그인의 SMS 액션,
  (b) Tasker `Send SMS`의 "Use SIM"/"SMS App" 옵션 조정,
  (c) 기본 SMS 앱을 Tasker 호환으로 임시 변경.
- **잠금화면에서 발송 실패**: 배터리 최적화 예외 재확인, 제조사 "백그라운드 활동 허용",
  Tasker "Run In Foreground"(설정) 켜기.
- **버튼을 눌러도 아무 반응 없음**: `%WEBAPP`/`%TOKEN` 값 확인, 브라우저에서
  `%WEBAPP?action=pending&token=...`이 정상 JSON을 주는지 먼저 확인(`01` 섹션 5).
- **JSON 파싱이 안 됨**: HTTP Request 액션의 **Structure Output (JSON)** 옵션을 켰는지 확인.
  안 되면 **Variable Search Replace**/정규식으로 `%http_data`에서 값 추출.
- **연락처 자동저장이 화면을 띄움**: 완전 무인 저장은 **AutoContacts** 플러그인 권장.
  인텐트 방식은 "저장" 한 번 탭이 필요합니다(반자동이라 큰 부담은 아님).
