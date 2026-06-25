/**
 * 구글폼 신청 기반 안내문자 반자동 발송 시스템 (기능1)
 * 시트 측 두뇌 — Google Apps Script
 *
 * 역할:
 *   1) 폼 제출(onFormSubmit) 시 검증 → 전화번호 정규화 → 문안 생성 → 상태 READY 기록
 *   2) 웹앱(doGet/doPost)으로 Tasker(폰)에 READY 행을 넘겨주고, 발송 결과를 다시 받아 상태 갱신
 *   3) 모든 동작을 Log 시트에 기록(관측성)
 *
 * 감지: 이 구성은 즉시 푸시(Join)를 사용하지 않음. 폰이 폴링/수동 버튼으로 READY 행을
 *       가져감. (JOIN_ENABLED=true로 켜면 폼 제출 즉시 푸시 통지도 가능 — 기본 off)
 *
 * 전역 원칙:
 *   - 멱등성: 발송 직후 markSent 가 상태를 SENT 로 바꾸고, 낙관적 체크로 중복 발송을 서버에서 한 번 더 차단
 *   - 관측성: 모든 단계 success/fail 을 Log 시트에 기록. 보류/실패 건수는 action=pending 으로 노출
 *   - 반자동: 외부 발송(SMS)은 Tasker 쪽에서 운영자 확인 후 실행(여기서는 발송하지 않음)
 *   - 무음 누락 금지: 검증 실패(HOLD)/전송 실패(FAILED)는 시트 상태+Log 기록, 폰 버튼/폴링 시 알림
 *
 * 설치/배포 절차는 docs/01-google-setup.md 참고.
 */

/* ====================================================================== *
 * CONFIG — 운영자가 채워야 하는 설정값 (실제 비밀값은 커밋하지 말 것)
 * ====================================================================== */
var CONFIG = {
  // 웹앱 요청을 보호하는 비밀 토큰. 길고 무작위한 값으로 교체.
  // (예: Math.random 결과나 패스워드 생성기 사용. 절대 리포지토리에 실값 커밋 금지)
  SECRET_TOKEN: 'CHANGE_ME_TO_A_LONG_RANDOM_TOKEN',

  // 연락처 저장명 / 문안에 사용할 프로그램명
  PROGRAM_NAME: '긁적긁적',

  // ── 알림(텔레그램) ───────────────────────────────────────────────────
  // 신청/보류/실패 발생 시 즉시 텔레그램으로 푸시. 설정 방법은 docs/01-google-setup.md 참고.
  //  1) 텔레그램에서 @BotFather 로 봇 생성 → 받은 토큰을 TELEGRAM_BOT_TOKEN 에 입력
  //  2) 만든 봇과 대화 시작(아무 메시지 전송) 후, getChatId() 함수 실행 → 나온 chat id 입력
  TELEGRAM_ENABLED: true,
  TELEGRAM_BOT_TOKEN: 'CHANGE_ME_TELEGRAM_BOT_TOKEN',  // 예: 123456789:AAxxxxxxxx
  TELEGRAM_CHAT_ID: 'CHANGE_ME_TELEGRAM_CHAT_ID',      // 예: 1234567890 (본인 chat id)

  // (선택) Join 푸시 — 미사용. 쓰려면 JOIN_ENABLED=true + 키 입력.
  JOIN_ENABLED: false,
  JOIN_API_KEY: '',
  JOIN_DEVICE_ID: '',

  // 폼 응답이 적재되는 시트 탭 이름. 이 폼의 응답 탭은 '설문지 응답 시트1'.
  // 빈 문자열이면 첫 번째 시트를 사용.
  RESPONSE_SHEET_NAME: '설문지 응답 시트1',

  // 로그가 쌓일 탭 이름(없으면 자동 생성)
  LOG_SHEET_NAME: '_Log',

  // ── 컬럼 매핑 ────────────────────────────────────────────────────────
  // 헤더(1행)의 "정확한 컬럼명"을 적는다. 폼 질문 텍스트와 동일해야 함.
  // (헤더 앞뒤 공백은 자동으로 무시되므로 공백 없이 적으면 됨)
  // 시스템이 관리하는 헬퍼 컬럼(STATUS 등)은 없으면 자동으로 헤더에 추가된다.
  // ↓ 이 폼('[긁적긁적] 글쓰기 모임 신청서')의 실제 항목으로 채워져 있음.
  COLS: {
    NAME: '이름',              // 신청자명 (필수)
    PHONE: '연락처',           // 원본 전화번호 (필수) — 이 폼은 '연락처' 항목
    // 문안 템플릿에서 쓰는 추가 항목(키 이름은 자유, 값은 실제 헤더명)
    SESSION: '참여희망 회차',  // 예: "2026년 5월 31일(일) : 'AI'"
    JOB: '직업(학생, 직장인, 프리랜서 등 대략적인 일)',
    AGE: '나이'
  },

  // 시스템이 관리하는 헬퍼 컬럼들의 헤더명 (없으면 자동 생성)
  SYS_COLS: {
    STATUS: '_status',            // PENDING/READY/HOLD/SENT/FAILED
    PHONE_DOMESTIC: '_phone_010', // 국내 발송용 010XXXXXXXX
    PHONE_E164: '_phone_e164',    // 연락처용 +8210XXXXXXXX
    MESSAGE: '_message',          // 생성된 문안
    SENT_AT: '_sent_at',          // 발송 시각
    CONTACT_SAVED: '_contact',    // 연락처 저장 여부(Y)
    HOLD_REASON: '_hold_reason'   // 보류/실패 사유
  },

  // ── 문안 템플릿 ──────────────────────────────────────────────────────
  // {PROGRAM_NAME} 은 CONFIG.PROGRAM_NAME, 그 외 {키} 는 COLS 의 키 이름.
  // 실제 운영 문구로 교체할 것.
  MESSAGE_TEMPLATE:
    '[{PROGRAM_NAME}] {NAME}님, 글쓰기 모임 신청이 정상 접수되었습니다.\n' +
    '신청하신 회차: {SESSION}\n' +
    '모임 관련 자세한 안내는 추후 개별 연락드리겠습니다. 감사합니다.'
};

/* ====================================================================== *
 * 상태 상수
 * ====================================================================== */
var STATUS = {
  PENDING: 'PENDING',
  READY: 'READY',
  HOLD: 'HOLD',
  SENT: 'SENT',
  FAILED: 'FAILED'
};

/* ====================================================================== *
 * 폼 제출 트리거 핸들러 (설치형 트리거로 연결 — setupTrigger 참고)
 * ====================================================================== */
function onFormSubmit(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    log_('ERROR', 0, 'onFormSubmit', 'lock 실패: ' + err);
    return;
  }
  try {
    var sheet = getResponseSheet_();
    // 새로 추가된 행 번호. e.range 가 있으면 그것을 우선 사용.
    var rowNum = (e && e.range) ? e.range.getRow() : sheet.getLastRow();
    processRow_(sheet, rowNum, /*notify=*/true);
  } catch (err) {
    log_('ERROR', 0, 'onFormSubmit', String(err && err.stack || err));
    pushToPhone_('[신청 처리 오류]', '폼 처리 중 오류: ' + err);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 한 행을 검증 → 정규화 → 문안 생성 → 상태 기록.
 * notify=true 면 결과를 푸시로 통지(Join 사용 시에만 — 기본 off면 no-op).
 * 반환: {status, reason}
 */
function processRow_(sheet, rowNum, notify) {
  var hdr = getHeaderMap_(sheet);
  ensureSysColumns_(sheet, hdr); // 헬퍼 컬럼이 없으면 추가하고 hdr 갱신
  hdr = getHeaderMap_(sheet);

  var values = sheet.getRange(rowNum, 1, 1, sheet.getLastColumn()).getValues()[0];
  var get = function (headerName) {
    var idx = hdr[headerName];
    return (idx == null) ? '' : String(values[idx - 1] == null ? '' : values[idx - 1]).trim();
  };
  var setSys = function (sysKey, val) {
    var idx = hdr[CONFIG.SYS_COLS[sysKey]];
    if (idx != null) sheet.getRange(rowNum, idx).setValue(val);
  };

  // 이미 처리된 행이면 건너뜀(멱등성 — 트리거 중복/재실행 대비)
  var cur = get(CONFIG.SYS_COLS.STATUS);
  if (cur === STATUS.SENT || cur === STATUS.READY) {
    log_('INFO', rowNum, 'processRow', '이미 ' + cur + ' 상태 — 건너뜀');
    return { status: cur, reason: 'already ' + cur };
  }

  // ── 검증 ──
  var name = get(CONFIG.COLS.NAME);
  var phoneRaw = get(CONFIG.COLS.PHONE);
  var missing = [];
  if (!name) missing.push(CONFIG.COLS.NAME);
  if (!phoneRaw) missing.push(CONFIG.COLS.PHONE);

  if (missing.length) {
    var reason = '필수값 누락: ' + missing.join(', ');
    setSys('STATUS', STATUS.HOLD);
    setSys('HOLD_REASON', reason);
    log_('WARN', rowNum, 'validate', reason);
    if (notify) pushToPhone_('[보류] 신청 검증 실패', name || '(이름없음)' + ' — ' + reason);
    return { status: STATUS.HOLD, reason: reason };
  }

  var phone = normalizePhone_(phoneRaw);
  if (!phone) {
    var reason2 = '전화번호 형식 불량: ' + phoneRaw;
    setSys('STATUS', STATUS.HOLD);
    setSys('HOLD_REASON', reason2);
    log_('WARN', rowNum, 'validate', reason2);
    if (notify) pushToPhone_('[보류] 번호 불량', name + ' — ' + reason2);
    return { status: STATUS.HOLD, reason: reason2 };
  }

  // ── 정규화 결과 기록 ──
  setSys('PHONE_DOMESTIC', phone.domestic);
  setSys('PHONE_E164', phone.e164);

  // ── 문안 생성 ──
  var rowObj = { NAME: name };
  for (var k in CONFIG.COLS) {
    if (CONFIG.COLS.hasOwnProperty(k)) rowObj[k] = get(CONFIG.COLS[k]);
  }
  var message = buildMessage_(rowObj);
  setSys('MESSAGE', message);

  // ── 상태 READY ──
  setSys('STATUS', STATUS.READY);
  setSys('HOLD_REASON', '');
  log_('INFO', rowNum, 'ready', name + ' / ' + phone.domestic);

  if (notify) {
    pushToPhone_('[신규 신청] ' + name, '발송 대기 1건. 폰에서 확인 후 발송하세요.');
  }
  return { status: STATUS.READY, reason: '' };
}

/* ====================================================================== *
 * 전화번호 정규화
 *   - 하이픈/공백/점/괄호 제거
 *   - 국가코드 +82 / 0082 / 82 처리
 *   - 한국 휴대폰(010) 표준화
 * 반환: { domestic: '010XXXXXXXX', e164: '+8210XXXXXXXX' } 또는 불량 시 null
 * ====================================================================== */
function normalizePhone_(raw) {
  if (raw == null) return null;
  var s = String(raw).trim();
  if (!s) return null;

  // 선행 + 표시 보존 후 숫자만 추출
  var hasPlus = /^\s*\+/.test(s);
  var digits = s.replace(/[^0-9]/g, '');
  if (!digits) return null;

  // 국가코드 제거 → 국내 표기로 환원
  if (hasPlus && digits.indexOf('82') === 0) {
    digits = digits.substring(2);          // +82 10 ... → 10 ...
  } else if (digits.indexOf('0082') === 0) {
    digits = digits.substring(4);          // 0082 10 ...
  } else if (digits.indexOf('82') === 0 && digits.length === 12) {
    digits = digits.substring(2);          // 8210XXXXXXXX (12자리)
  }

  // 국가코드 제거 후 앞에 0이 없으면 보정 (10... → 010...)
  if (digits.indexOf('10') === 0 && digits.length === 10) {
    digits = '0' + digits;
  }

  // 한국 휴대폰 형식 검증: 010 + 8자리 = 11자리
  if (!/^010[0-9]{8}$/.test(digits)) {
    return null;
  }

  return {
    domestic: digits,                       // 010XXXXXXXX
    e164: '+82' + digits.substring(1)        // +8210XXXXXXXX
  };
}

/* ====================================================================== *
 * 문안 생성 — 템플릿의 {KEY} 를 rowObj 값으로 치환
 * ====================================================================== */
function buildMessage_(rowObj) {
  var msg = CONFIG.MESSAGE_TEMPLATE;
  msg = msg.replace(/\{PROGRAM_NAME\}/g, CONFIG.PROGRAM_NAME);
  msg = msg.replace(/\{([A-Za-z0-9_]+)\}/g, function (m, key) {
    return (rowObj[key] != null && rowObj[key] !== '') ? rowObj[key] : '';
  });
  return msg;
}

/* ====================================================================== *
 * 웹앱 — GET: Tasker 가 READY 행을 가져감
 *   ?action=next&token=...   → 가장 오래된 READY 행 1건 JSON
 *   ?action=pending&token=...→ READY 건수만
 * ====================================================================== */
function doGet(e) {
  try {
    if (!checkToken_(e)) return jsonOut_({ ok: false, error: 'unauthorized' });
    var action = (e && e.parameter && e.parameter.action) || 'next';
    var sheet = getResponseSheet_();
    var hdr = getHeaderMap_(sheet);
    ensureSysColumns_(sheet, hdr);
    hdr = getHeaderMap_(sheet);

    if (action === 'pending') {
      // 폴링/수동 버튼이 한눈에 보도록 보류·실패 건수도 함께 반환(푸시 미사용 대비 관측성)
      return jsonOut_({
        ok: true,
        count: countByStatus_(sheet, hdr, STATUS.READY),
        hold: countByStatus_(sheet, hdr, STATUS.HOLD),
        failed: countByStatus_(sheet, hdr, STATUS.FAILED)
      });
    }

    // action=next: 가장 오래된 READY 행
    var found = findFirstByStatus_(sheet, hdr, STATUS.READY);
    if (!found) return jsonOut_({ ok: true, none: true });

    var get = function (headerName) {
      var idx = hdr[headerName];
      return (idx == null) ? '' : String(found.values[idx - 1] == null ? '' : found.values[idx - 1]);
    };
    return jsonOut_({
      ok: true,
      none: false,
      row: found.row,
      name: get(CONFIG.COLS.NAME),
      domestic: get(CONFIG.SYS_COLS.PHONE_DOMESTIC),
      e164: get(CONFIG.SYS_COLS.PHONE_E164),
      message: get(CONFIG.SYS_COLS.MESSAGE),
      contactName: '[' + CONFIG.PROGRAM_NAME + '] ' + get(CONFIG.COLS.NAME)
    });
  } catch (err) {
    log_('ERROR', 0, 'doGet', String(err && err.stack || err));
    return jsonOut_({ ok: false, error: String(err) });
  }
}

/* ====================================================================== *
 * 웹앱 — POST: Tasker 가 발송 결과를 보고
 *   action=markSent     row=N           → 상태 SENT + 발송시각 (낙관적 체크)
 *   action=markFailed   row=N reason=..  → 상태 FAILED + 사유
 *   action=markContact  row=N           → 연락처 저장됨 표시
 * 본문은 application/x-www-form-urlencoded 권장.
 * ====================================================================== */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (err) {
    return jsonOut_({ ok: false, error: 'busy' });
  }
  try {
    if (!checkToken_(e)) return jsonOut_({ ok: false, error: 'unauthorized' });
    var p = (e && e.parameter) || {};
    var action = p.action;
    var rowNum = parseInt(p.row, 10);
    if (!action || !rowNum) return jsonOut_({ ok: false, error: 'missing action/row' });

    var sheet = getResponseSheet_();
    var hdr = getHeaderMap_(sheet);
    ensureSysColumns_(sheet, hdr);
    hdr = getHeaderMap_(sheet);
    var setSys = function (sysKey, val) {
      var idx = hdr[CONFIG.SYS_COLS[sysKey]];
      if (idx != null) sheet.getRange(rowNum, idx).setValue(val);
    };
    var getSys = function (sysKey) {
      var idx = hdr[CONFIG.SYS_COLS[sysKey]];
      return (idx == null) ? '' : String(sheet.getRange(rowNum, idx).getValue() || '');
    };

    if (action === 'markSent') {
      // 낙관적 체크: 이미 SENT 면 중복 발송 방지 차원에서 거부
      var cur = getSys('STATUS');
      if (cur === STATUS.SENT) {
        log_('WARN', rowNum, 'markSent', '이미 SENT — 중복 무시');
        return jsonOut_({ ok: true, duplicate: true });
      }
      setSys('STATUS', STATUS.SENT);
      setSys('SENT_AT', new Date());
      setSys('HOLD_REASON', '');
      log_('INFO', rowNum, 'markSent', 'SENT');
      return jsonOut_({ ok: true });
    }

    if (action === 'markFailed') {
      setSys('STATUS', STATUS.FAILED);
      setSys('HOLD_REASON', p.reason || 'SMS 전송 실패');
      log_('ERROR', rowNum, 'markFailed', p.reason || '');
      pushToPhone_('[발송 실패]', 'row ' + rowNum + ' — ' + (p.reason || '전송 실패'));
      return jsonOut_({ ok: true });
    }

    if (action === 'markContact') {
      setSys('CONTACT_SAVED', 'Y');
      log_('INFO', rowNum, 'markContact', 'saved');
      return jsonOut_({ ok: true });
    }

    return jsonOut_({ ok: false, error: 'unknown action: ' + action });
  } catch (err) {
    log_('ERROR', 0, 'doPost', String(err && err.stack || err));
    return jsonOut_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/* ====================================================================== *
 * 운영자 통지 (관측성) — 활성화된 채널로 푸시 (텔레그램 / Join)
 * ====================================================================== */
function pushToPhone_(title, text) {
  if (CONFIG.TELEGRAM_ENABLED) sendTelegram_(title, text);
  if (CONFIG.JOIN_ENABLED) sendJoin_(title, text);
}

/** 텔레그램 봇으로 메시지 전송 */
function sendTelegram_(title, text) {
  var token = CONFIG.TELEGRAM_BOT_TOKEN;
  var chatId = CONFIG.TELEGRAM_CHAT_ID;
  if (!token || token.indexOf('CHANGE_ME') === 0 || !chatId || String(chatId).indexOf('CHANGE_ME') === 0) {
    log_('WARN', 0, 'telegram', '텔레그램 미설정 — 알림 생략: ' + title);
    return;
  }
  try {
    var url = 'https://api.telegram.org/bot' + token + '/sendMessage';
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      payload: { chat_id: String(chatId), text: title + '\n' + text },
      muteHttpExceptions: true
    });
    log_('INFO', 0, 'telegram', title + ' (' + res.getResponseCode() + ')');
  } catch (err) {
    log_('ERROR', 0, 'telegram', '텔레그램 실패: ' + err);
  }
}

/** (선택) Join 푸시 */
function sendJoin_(title, text) {
  if (!CONFIG.JOIN_API_KEY || CONFIG.JOIN_API_KEY.indexOf('CHANGE_ME') === 0) return;
  try {
    var url = 'https://joinjoaomgcd.appspot.com/_ah/api/messaging/v1/sendPush'
      + '?apikey=' + encodeURIComponent(CONFIG.JOIN_API_KEY)
      + '&deviceId=' + encodeURIComponent(CONFIG.JOIN_DEVICE_ID)
      + '&title=' + encodeURIComponent(title)
      + '&text=' + encodeURIComponent(text);
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    log_('INFO', 0, 'join', title + ' (' + res.getResponseCode() + ')');
  } catch (err) {
    log_('ERROR', 0, 'join', 'Join 실패: ' + err);
  }
}

/**
 * 텔레그램 chat id 확인용 — 봇과 대화 시작(아무 메시지 전송) 후 이 함수를 실행하면
 * 로그(또는 알림창)에 chat id 가 표시됩니다. 그 값을 CONFIG.TELEGRAM_CHAT_ID 에 입력하세요.
 */
function getChatId() {
  var token = CONFIG.TELEGRAM_BOT_TOKEN;
  if (!token || token.indexOf('CHANGE_ME') === 0) {
    Logger.log('먼저 CONFIG.TELEGRAM_BOT_TOKEN 을 입력하세요.');
    return;
  }
  var res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getUpdates', { muteHttpExceptions: true });
  var data = JSON.parse(res.getContentText());
  if (!data.ok || !data.result || !data.result.length) {
    Logger.log('업데이트가 없습니다. 텔레그램에서 봇에게 아무 메시지나 먼저 보낸 뒤 다시 실행하세요.');
    return;
  }
  var last = data.result[data.result.length - 1];
  var chat = (last.message && last.message.chat) || (last.my_chat_member && last.my_chat_member.chat);
  Logger.log('chat id = ' + (chat && chat.id) + ' (이 값을 CONFIG.TELEGRAM_CHAT_ID 에 입력)');
}

/* ====================================================================== *
 * 헬퍼들
 * ====================================================================== */
function getResponseSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (CONFIG.RESPONSE_SHEET_NAME) {
    var s = ss.getSheetByName(CONFIG.RESPONSE_SHEET_NAME);
    if (s) return s;
  }
  return ss.getSheets()[0];
}

/** 헤더명 → 1-기반 컬럼 인덱스 맵 */
function getHeaderMap_(sheet) {
  var lastCol = sheet.getLastColumn();
  if (lastCol < 1) return {};
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var map = {};
  for (var i = 0; i < headers.length; i++) {
    var h = String(headers[i]).trim();
    if (h) map[h] = i + 1;
  }
  return map;
}

/** SYS_COLS 헬퍼 컬럼이 헤더에 없으면 끝에 추가 */
function ensureSysColumns_(sheet, hdr) {
  var added = false;
  for (var key in CONFIG.SYS_COLS) {
    if (!CONFIG.SYS_COLS.hasOwnProperty(key)) continue;
    var name = CONFIG.SYS_COLS[key];
    if (hdr[name] == null) {
      var col = sheet.getLastColumn() + 1;
      sheet.getRange(1, col).setValue(name);
      hdr[name] = col;
      added = true;
    }
  }
  return added;
}

function countByStatus_(sheet, hdr, status) {
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var idx = hdr[CONFIG.SYS_COLS.STATUS];
  if (idx == null) return 0;
  var col = sheet.getRange(2, idx, last - 1, 1).getValues();
  var n = 0;
  for (var i = 0; i < col.length; i++) if (String(col[i][0]) === status) n++;
  return n;
}

function findFirstByStatus_(sheet, hdr, status) {
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var idx = hdr[CONFIG.SYS_COLS.STATUS];
  if (idx == null) return null;
  var statusCol = sheet.getRange(2, idx, last - 1, 1).getValues();
  for (var i = 0; i < statusCol.length; i++) {
    if (String(statusCol[i][0]) === status) {
      var rowNum = i + 2;
      var values = sheet.getRange(rowNum, 1, 1, sheet.getLastColumn()).getValues()[0];
      return { row: rowNum, values: values };
    }
  }
  return null;
}

function checkToken_(e) {
  var t = (e && e.parameter && e.parameter.token) || '';
  return t && t === CONFIG.SECRET_TOKEN;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Log 시트에 한 줄 기록 */
function log_(level, rowNum, action, detail) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.LOG_SHEET_NAME);
    if (!sheet) {
      sheet = ss.insertSheet(CONFIG.LOG_SHEET_NAME);
      sheet.appendRow(['timestamp', 'level', 'row', 'action', 'detail']);
    }
    sheet.appendRow([new Date(), level, rowNum, action, detail]);
  } catch (err) {
    // 로깅 실패는 본 흐름을 막지 않음
  }
}

/* ====================================================================== *
 * 설치/운영 보조 함수 (에디터에서 1회 실행)
 * ====================================================================== */

/** 설치형 onFormSubmit 트리거를 코드로 생성(중복 방지) */
function setupTrigger() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'onFormSubmit') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }
  ScriptApp.newTrigger('onFormSubmit')
    .forSpreadsheet(ss)
    .onFormSubmit()
    .create();
  // 헬퍼 컬럼도 미리 만들어 둠
  var sheet = getResponseSheet_();
  ensureSysColumns_(sheet, getHeaderMap_(sheet));
  log_('INFO', 0, 'setupTrigger', 'onFormSubmit 트리거 생성 완료');
}

/** 기존에 쌓인 미처리(빈 status) 행들을 일괄 처리(초기 도입 시 1회) */
function backfillPending() {
  var sheet = getResponseSheet_();
  var hdr = getHeaderMap_(sheet);
  ensureSysColumns_(sheet, hdr);
  hdr = getHeaderMap_(sheet);
  var last = sheet.getLastRow();
  var idx = hdr[CONFIG.SYS_COLS.STATUS];
  var n = 0;
  for (var r = 2; r <= last; r++) {
    var cur = String(sheet.getRange(r, idx).getValue() || '');
    if (cur === '' || cur === STATUS.PENDING) {
      processRow_(sheet, r, /*notify=*/false);
      n++;
    }
  }
  log_('INFO', 0, 'backfill', n + '건 처리');
  if (n > 0) pushToPhone_('[일괄 처리]', n + '건 발송 대기로 전환되었습니다.');
}

/** normalizePhone 단위 점검 — 에디터에서 실행 후 로그 확인 */
function _testNormalize() {
  var cases = [
    '010-1234-5678', '01012345678', '010 1234 5678',
    '+82 10-1234-5678', '+821012345678', '8210-1234-5678',
    '0082 10 1234 5678', '02-123-4567', '오류값', ''
  ];
  cases.forEach(function (c) {
    Logger.log(c + ' => ' + JSON.stringify(normalizePhone_(c)));
  });
}
