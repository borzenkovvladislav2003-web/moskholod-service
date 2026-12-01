// Comprehensive Offline Unit + In-Memory GAS v2.3 Integration Test Suite
// Targets:
// - netlify/functions/send-lead.mjs
// - sheets/GoogleAppsScript.js (v2.3 executed unmodified in local V8 sandbox)
// - src/services/leadService.js
// ZERO live network calls, ZERO real secrets read, ZERO external side effects.

import fs from 'node:fs';
import crypto from 'node:crypto';
import handler, {
  buildCanonicalJsonString,
  normalizePayloadToCanonicalString,
  buildCanonicalSignString,
  sha256Hex,
  hmacHex,
  sanitizeErrorText
} from '../netlify/functions/send-lead.mjs';
import { submitLead } from '../src/services/leadService.js';

let totalTests = 0;
let passedTests = 0;
const failedList = [];

function assert(condition, testName) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✅ [PASS] ${testName}`);
  } else {
    failedList.push(testName);
    console.error(`  ❌ [FAIL] ${testName}`);
    process.exitCode = 1;
  }
}

// ============================================================================
// LOCAL IN-MEMORY SANDBOX FOR REAL sheets/GoogleAppsScript.js v2.3
// ============================================================================

function createGasSandbox(hmacSecretValue = 'SYNTHETIC_TEST_HMAC_SECRET_V23_ONLY') {
  class MockRange {
    constructor(sheet, startRow, startCol, numRows = 1, numCols = 1) {
      this.sheet = sheet;
      this.startRow = startRow;
      this.startCol = startCol;
      this.numRows = numRows;
      this.numCols = numCols;
    }
    getValues() {
      const res = [];
      for (let r = 0; r < this.numRows; r++) {
        const rowArr = [];
        const rowIndex = this.startRow - 1 + r;
        const rowData = this.sheet.data[rowIndex] || [];
        for (let c = 0; c < this.numCols; c++) {
          const colIndex = this.startCol - 1 + c;
          rowArr.push(rowData[colIndex] !== undefined ? rowData[colIndex] : '');
        }
        res.push(rowArr);
      }
      return res;
    }
    getValue() {
      const vals = this.getValues();
      return vals[0] ? vals[0][0] : '';
    }
    setValues(values) {
      if (this.sheet.failOnSetValue) throw new Error('Simulated GAS setValue error');
      for (let r = 0; r < values.length; r++) {
        const rowIndex = this.startRow - 1 + r;
        while (this.sheet.data.length <= rowIndex) this.sheet.data.push([]);
        for (let c = 0; c < values[r].length; c++) {
          const colIndex = this.startCol - 1 + c;
          this.sheet.data[rowIndex][colIndex] = values[r][c];
        }
      }
    }
    setValue(val) {
      this.setValues([[val]]);
    }
    setNumberFormat() {}
    setBackground() {}
    setFontColor() {}
    setFontWeight() {}
    setFontSize() {}
    setHorizontalAlignment() {}
    setVerticalAlignment() {}
    setDataValidation() {}
  }

  class MockSheet {
    constructor(name) {
      this.name = name;
      this.data = [];
      this.isHidden = false;
      this.failOnAppend = false;
      this.failOnSetValue = false;
    }
    getName() { return this.name; }
    getLastRow() { return this.data.length; }
    getRange(startRow, startCol, numRows = 1, numCols = 1) {
      return new MockRange(this, startRow, startCol, numRows, numCols);
    }
    appendRow(rowArr) {
      if (this.failOnAppend) throw new Error('Simulated GAS appendRow error');
      this.data.push([...rowArr]);
    }
    setRowHeight() {}
    setColumnWidth() {}
    setFrozenRows() {}
    hideSheet() { this.isHidden = true; }
  }

  class MockSpreadsheet {
    constructor() { this.sheets = {}; }
    getSheetByName(name) { return this.sheets[name] || null; }
    insertSheet(name) {
      const s = new MockSheet(name);
      this.sheets[name] = s;
      return s;
    }
  }

  const mockSs = new MockSpreadsheet();
  const cacheStorage = {};
  let lockAvailable = true;

  const SpreadsheetApp = {
    getActiveSpreadsheet: () => mockSs,
    newDataValidation: () => ({
      requireValueInList: () => ({ build: () => ({}) })
    }),
    getUi: () => ({
      alert: () => {},
      createMenu: () => ({
        addItem: function () { return this; },
        addSeparator: function () { return this; },
        addToUi: () => {}
      })
    })
  };

  const LockService = {
    getScriptLock: () => ({
      tryLock: () => lockAvailable,
      releaseLock: () => {}
    })
  };

  const CacheService = {
    getScriptCache: () => ({
      get: (key) => cacheStorage[key] || null,
      put: (key, val) => { cacheStorage[key] = val; }
    })
  };

  const PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (key) => (key === 'HMAC_SECRET' ? hmacSecretValue : null)
    })
  };

  const Utilities = {
    Charset: { UTF_8: 'utf8' },
    DigestAlgorithm: { SHA_256: 'sha256' },
    computeDigest: (_algo, text) => {
      const buf = crypto.createHash('sha256').update(text, 'utf8').digest();
      return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
    },
    computeHmacSha256Signature: (text, key) => {
      const buf = crypto.createHmac('sha256', key).update(text, 'utf8').digest();
      return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
    },
    formatDate: (date, tz, fmt) => {
      if (fmt === 'dd.MM.yyyy') {
        return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: tz });
      }
      if (fmt === 'HH:mm') {
        return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: tz });
      }
      return date.toISOString();
    }
  };

  const ContentService = {
    MimeType: { JSON: 'application/json' },
    createTextOutput: (text) => ({
      setMimeType: () => {},
      getContent: () => text
    })
  };

  const Logger = { log: () => {} };

  const gasSource = fs.readFileSync(new URL('../sheets/GoogleAppsScript.js', import.meta.url), 'utf8');
  const scriptFn = new Function(
    'SpreadsheetApp', 'LockService', 'CacheService', 'PropertiesService', 'Utilities', 'ContentService', 'Logger',
    gasSource + '\nreturn { doPost, doGet, setupSheet, executeReconciliation, buildCanonicalSignString };'
  );

  const gas = scriptFn(SpreadsheetApp, LockService, CacheService, PropertiesService, Utilities, ContentService, Logger);
  gas.setupSheet();

  return {
    gas,
    mockSs,
    setLockAvailable: (v) => { lockAvailable = v; },
    invokePostRaw: (rawBodyStr) => {
      const out = gas.doPost({ postData: { contents: rawBodyStr } });
      return out.getContent();
    },
    invokeGetRaw: () => gas.doGet({}).getContent()
  };
}

async function callHandler(body, env = {}, method = 'POST', rawBodyOverride = null) {
  const savedEnv = { ...process.env };
  // Clear target vars before applying test env
  delete process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  delete process.env.HMAC_SECRET;
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHAT_ID;
  delete process.env.SHEETS_FETCH_TIMEOUT_MS;
  delete process.env.TELEGRAM_FETCH_TIMEOUT_MS;
  delete process.env.CONFIRM_FETCH_TIMEOUT_MS;
  Object.assign(process.env, env);

  const reqInit = { method, headers: { 'Content-Type': 'application/json' } };
  if (method !== 'GET' && method !== 'OPTIONS') {
    reqInit.body = rawBodyOverride !== null ? rawBodyOverride : JSON.stringify(body);
  }
  const req = new Request('https://moskholod.local/api/send-lead', reqInit);

  try {
    const res = await handler(req, {});
    const rawText = await res.text();
    let json = null;
    try { json = JSON.parse(rawText); } catch { json = null; }
    return { status: res.status, json, rawText };
  } finally {
    process.env = savedEnv;
  }
}

console.log('='.repeat(84));
console.log('РАСШИРЕННЫЙ АУДИТ-НАБОР ТЕСТОВ BACKEND + IN-MEMORY GAS v2.3 (OFFLINE, ZERO-PII)');
console.log('='.repeat(84));

// ============================================================================
// БЛОК 1: КАНОНИЧЕСКИЙ JSON, КРИПТОСОВМЕСТИМОСТЬ И МАСКИРОВАНИЕ СЕКРЕТОВ
// ============================================================================
console.log('\n--- БЛОК 1: КАНОНИЧЕСКИЙ JSON, ПОДПИСЬ И ЗАЩИТА СЕКРЕТОВ ---');

const sandbox1 = createGasSandbox('TEST_KEY_1');

const tvVectors = [
  { name: 'Вложенные массивы', obj: { matrix: [[1, 2], [3, [4, 5]]] }, expected: '{"matrix":[[1,2],[3,[4,5]]]}' },
  { name: 'Сортировка ключей и пустые структуры', obj: { z: 1, a: {}, m: [] }, expected: '{"a":{},"m":[],"z":1}' },
  { name: 'Кириллица и эмодзи', obj: { brand: 'Атлант', note: 'Мороз ❄️' }, expected: '{"brand":"Атлант","note":"Мороз ❄️"}' },
  { name: 'NaN и Infinity -> null', obj: { a: NaN, b: Infinity, c: -Infinity, ok: 7 }, expected: '{"a":null,"b":null,"c":null,"ok":7}' }
];

for (const tv of tvVectors) {
  assert(buildCanonicalJsonString(tv.obj) === tv.expected, `RFC 8785 каноника: ${tv.name}`);
}

const sampleSignReq = {
  action: 'record_and_claim_lead',
  leadId: 'REQ-ABCDEF1234567890ABCDEF12',
  payload: { brand: 'Bosch', phone: '+79990001122', metro: 'Сокол' },
  payloadHash: 'abc123hash',
  statusTokenHash: 'tok123hash',
  auth: { timestamp: 1764000000000, nonce: 'req-00112233445566778899aabb' }
};
const nodeSignStr = buildCanonicalSignString(sampleSignReq);
const gasSignStr = sandbox1.gas.buildCanonicalSignString(sampleSignReq);
assert(nodeSignStr === gasSignStr, 'Посимвольное совпадение buildCanonicalSignString между Node.js и GAS v2.3');

const dirtyErr = 'Request to https://api.telegram.org/bot123456789:AAFakeSecretToken_XYZ-99/sendMessage failed (hmac=MY_FAKE_HMAC_999)';
const redacted = sanitizeErrorText(dirtyErr, ['MY_FAKE_HMAC_999', '123456789:AAFakeSecretToken_XYZ-99']);
assert(!redacted.includes('AAFakeSecretToken_XYZ-99'), 'sanitizeErrorText вырезает токен Telegram из URL');
assert(!redacted.includes('MY_FAKE_HMAC_999'), 'sanitizeErrorText вырезает HMAC секрет из текста ошибки');

// ============================================================================
// БЛОК 2: HTTP МЕТОДЫ, JSON, ХОНЕЙПОТ, E.164 И КРИПТОСТОЙКИЙ LEAD_ID
// ============================================================================
console.log('\n--- БЛОК 2: ВАЛИДАЦИЯ ВХОДА, E.164, ХОНЕЙПОТ И ЭНТРОПИЯ LEAD_ID ---');

const optRes = await callHandler({}, {}, 'OPTIONS');
assert(optRes.status === 204, 'OPTIONS возвращает 204 No Content');

const getMethodRes = await callHandler({}, {}, 'GET');
assert(getMethodRes.status === 405 && getMethodRes.json.error === 'METHOD_NOT_ALLOWED', 'GET отклонён со статусом 405');

const badJsonRes = await callHandler(null, {}, 'POST', '{broken-json');
assert(badJsonRes.status === 400 && badJsonRes.json.error === 'INVALID_JSON', 'Битый JSON отклонён со статусом 400 INVALID_JSON');

const spamRes = await callHandler({ phone: '+79990001122', company_website: 'https://spam.example' });
assert(spamRes.status === 200 && spamRes.json.status === 'filtered', 'Хонепот блокирует спам со статусом 200 filtered');

for (const badPhone of ['899911122', '+0123456789', '+7', '+12345678901234567', '=SUM(A1:A2)', 'phone']) {
  const r = await callHandler({ phone: badPhone });
  assert(r.status === 400 && r.json.error === 'INVALID_PHONE_FORMAT', `Невалидный телефон '${badPhone}' отклонён (400)`);
}

// Проверка алгоритма криптостойкой генерации leadId (идентично Quiz.jsx и send-lead.mjs)
const idSet = new Set();
let allIdsValid = true;
for (let i = 0; i < 1000; i++) {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  const id = 'REQ-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  if (id.length !== 28 || id.length < 8 || id.length > 64 || !/^[A-Za-z0-9_\-]+$/.test(id)) {
    allIdsValid = false;
  }
  idSet.add(id);
}
assert(allIdsValid && idSet.size === 1000, '1000 криптостойких leadId (96 бит, 28 символов) уникальны и совместимы с GAS v2.3');

// ============================================================================
// БЛОК 3: ПОЗИТИВНЫЙ ГЕЙТ ФАЗЫ 1, РЕДИРЕКТЫ НА doGet, HTML-ОШИБКИ И ТАЙМАУТЫ
// ============================================================================
console.log('\n--- БЛОК 3: ЗАЩИТА ФАЗЫ 1 (P0-2, P1-1, P2-2) ---');

const originalFetch = globalThis.fetch;
const BASE_ENV = {
  GOOGLE_SHEETS_WEBHOOK_URL: '  https://script.google.local/macros/s/test/exec  ', // с пробелами для проверки .trim()
  HMAC_SECRET: '  SYNTHETIC_TEST_HMAC_SECRET_V23_ONLY\n',                           // с пробелами/переносом для проверки .trim()
  TELEGRAM_BOT_TOKEN: '  111222333:SYNTHETIC_BOT_TOKEN_FOR_TEST\n',
  TELEGRAM_CHAT_ID: ' -100999888777 '
};

// 3.1 HTML 200 от Google (не-JSON ответ) -> должен вернуть 502 (НЕ 400!) и НЕ вызывать Telegram
let tgCalls = 0;
globalThis.fetch = async (url) => {
  if (url.includes('script.google.local')) {
    return new Response('<html><body>Google Drive Quota Exceeded</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' }
    });
  }
  if (url.includes('api.telegram.org')) tgCalls++;
  throw new Error('Unexpected URL');
};
const htmlErrRes = await callHandler({ phone: '+79990001122', name: 'Тест' }, BASE_ENV);
assert(htmlErrRes.status === 502 && htmlErrRes.json.error === 'BAD_GATEWAY_RESPONSE', '[P2-2] HTML-ответ со статусом 200 от GAS маппится в 502 BAD_GATEWAY_RESPONSE (не 400)');
assert(tgCalls === 0, '[P2-2] Telegram НЕ вызывался при HTML-ответе GAS');

// 3.2 Неоднозначный ответ doGet ({ ok: true, status: "active" }) при редиректе POST->GET -> 502, Telegram ЗАБЛОКИРОВАН
tgCalls = 0;
globalThis.fetch = async (url) => {
  if (url.includes('script.google.local')) {
    return new Response(sandbox1.invokeGetRaw(), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  if (url.includes('api.telegram.org')) {
    tgCalls++;
    return new Response(JSON.stringify({ ok: true, result: { message_id: 101 } }), { status: 200 });
  }
  throw new Error('Unexpected URL');
};
const doGetRedirectRes = await callHandler({ phone: '+79990001122', name: 'Тест' }, BASE_ENV);
assert(doGetRedirectRes.status === 502 && doGetRedirectRes.json.error === 'UNEXPECTED_GATEWAY_RESPONSE', '[P0-2] Ответ doGet ({ ok: true, status: "active" }) заблокирован со статусом 502');
assert(tgCalls === 0, '[P0-2] КРИТИЧНО: Telegram НЕ вызван при ответе doGet без подтверждения RECORDED');

// 3.3 Реальный AbortSignal.timeout на Фазе 1 (зависший сокет GAS)
tgCalls = 0;
globalThis.fetch = async (url, opts) => {
  if (url.includes('script.google.local')) {
    return await new Promise((_, reject) => {
      // Имитируем открытый TCP-сокет (ref'd handle), который закрывается по сигналу abort
      const openSocketTimer = setTimeout(() => {}, 10_000);
      opts.signal.addEventListener('abort', () => {
        clearTimeout(openSocketTimer);
        reject(opts.signal.reason || new Error('Aborted'));
      }, { once: true });
    });
  }
  if (url.includes('api.telegram.org')) tgCalls++;
  throw new Error('Unexpected URL');
};
const phase1TimeoutRes = await callHandler(
  { phone: '+79990001122', name: 'Тест' },
  { ...BASE_ENV, SHEETS_FETCH_TIMEOUT_MS: '60' }
);
assert(phase1TimeoutRes.status === 502 && phase1TimeoutRes.json.error === 'GATEWAY_NETWORK_ERROR', '[P1-1] Зависание GAS прервано по AbortSignal.timeout со статусом 502');
assert(tgCalls === 0, '[P1-1] Telegram НЕ вызван при таймауте Фазы 1');

// ============================================================================
// БЛОК 4: СКВОЗНАЯ ИНТЕГРАЦИЯ С РЕАЛЬНЫМ КОДОМ GAS v2.3 В ПАМЯТИ
// ============================================================================
console.log('\n--- БЛОК 4: ИНТЕГРАЦИЯ С РЕАЛЬНЫМ GoogleAppsScript.js v2.3 В ПЕСОЧНИЦЕ ---');

const gasEnv = createGasSandbox('SYNTHETIC_TEST_HMAC_SECRET_V23_ONLY');
let tgMockMode = 'SUCCESS';
let tgMockMsgId = 777888;
let tgSentTexts = [];
let dropConfirmTgNetwork = false;
tgCalls = 0;

globalThis.fetch = async (url, opts) => {
  if (url.includes('script.google.local')) {
    const parsed = JSON.parse(opts.body);
    if (parsed.action === 'confirm_tg' && dropConfirmTgNetwork) {
      throw new Error('ECONNRESET during confirm_tg');
    }
    const rawResp = gasEnv.invokePostRaw(opts.body);
    return new Response(rawResp, { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  if (url.includes('api.telegram.org')) {
    tgCalls++;
    const tgBody = JSON.parse(opts.body);
    tgSentTexts.push(tgBody.text);

    if (tgMockMode === 'SUCCESS') {
      return new Response(JSON.stringify({ ok: true, result: { message_id: tgMockMsgId } }), { status: 200 });
    }
    if (tgMockMode === 'REJECT_403') {
      return new Response(JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was kicked from supergroup' }), { status: 403 });
    }
    if (tgMockMode === 'HANG_TIMEOUT') {
      return await new Promise((_, reject) => {
        const openSocketTimer = setTimeout(() => {}, 10_000);
        opts.signal.addEventListener('abort', () => {
          clearTimeout(openSocketTimer);
          reject(opts.signal.reason || new Error('Telegram Timeout'));
        }, { once: true });
      });
    }
    if (tgMockMode === 'LEAK_SECRET_ERR') {
      throw new TypeError(`Invalid URL: ${url} (hmac=SYNTHETIC_TEST_HMAC_SECRET_V23_ONLY)`);
    }
    if (tgMockMode === 'AMBIGUOUS_502_HTML') {
      return new Response('Bad Gateway', { status: 502 });
    }
  }
  throw new Error('Unexpected fetch URL: ' + url);
};

// 4.1 Полный двухфазный успех (CONFIRMED_FULL) + проверка отсутствия дубля метро (P2-1) + .trim() секретов
const lead1Id = 'REQ-111122223333444455556666';
const res41 = await callHandler(
  {
    id: lead1Id,
    name: 'Алексей',
    phone: '8 (999) 123-45-67',
    brand: 'Liebherr',
    breakdown: 'Не морозит / слабо холодит',
    district: 'САО (Северный)',
    metro: 'м. Сокол',
    urgency: 'Срочно',
    discount: '10%',
    estimatedPrice: 'от 1 710 ₽'
  },
  BASE_ENV
);

assert(res41.status === 200 && res41.json.ok === true, 'Интеграция 4.1: статус 200 OK');
assert(res41.json.deliveryStatus === 'CONFIRMED_FULL', 'Интеграция 4.1: deliveryStatus === CONFIRMED_FULL при валидном messageId и COMMITTED');
assert(res41.json.channels.sheets.fsmState === 'COMMITTED', 'Интеграция 4.1: реальный GAS перевёл FSM в COMMITTED');
assert(res41.json.channels.telegram.messageId === '777888', 'Интеграция 4.1: сохранён валидный messageId 777888');
assert(tgCalls === 1, 'Интеграция 4.1: ровно 1 вызов Telegram');

const leadsSheet = gasEnv.mockSs.getSheetByName('Лиды');
const fsmSheet = gasEnv.mockSs.getSheetByName('_Тех_FSM');
const row2Leads = leadsSheet.data[1];
const row2Fsm = fsmSheet.data[1];

assert(row2Leads[7] === 'САО (Северный) (м. Сокол)', `[P2-1] Колонка H в «Лиды» без задвоения метро: '${row2Leads[7]}'`);
assert(tgSentTexts[0].includes('САО (Северный) (м. Сокол)') && !tgSentTexts[0].includes('м. м.'), '[P2-1] Текст Telegram без задвоения метро');
assert(row2Leads[11] === '🔥 Новый' && row2Leads[12] === '' && row2Leads[13] === '', 'Бизнес-колонки L, M, N диспетчера нетронуты');
assert(row2Leads[14] === '✅ Доставлено', 'Колонка O в «Лиды» === "✅ Доставлено"');
assert(row2Fsm[2] === 'COMMITTED' && row2Fsm[8] === '777888', 'В _Тех_FSM записаны COMMITTED и message_id 777888');

// Проверим выданный statusToken через реальный get_lead_status в GAS
const statusCheckRaw = gasEnv.invokePostRaw(JSON.stringify({
  action: 'get_lead_status',
  leadId: lead1Id,
  statusToken: res41.json.statusToken
}));
const statusCheckJson = JSON.parse(statusCheckRaw);
assert(statusCheckJson.ok === true && statusCheckJson.status === 'DELIVERED', 'Первичный statusToken успешно проходит верификацию в GAS get_lead_status');

// 4.2 Идемпотентный повтор ТОЙ ЖЕ заявки со сдвигом системных часов на +2 минуты (проверка P0-1, P1-3 и запрета CONFIRMED_FULL без messageId)
const realDateNow = Date.now;
Date.now = () => realDateNow() + 125_000; // +2 мин 5 сек (в пределах 5-минутного окна дрейфа GAS)
let retryRes42;
try {
  retryRes42 = await callHandler(
    {
      id: lead1Id,
      name: 'Алексей',
      phone: '+79991234567',
      brand: 'Liebherr',
      breakdown: 'Не морозит / слабо холодит',
      district: 'САО (Северный)',
      metro: 'Сокол', // даже без префикса "м." нормализуется идентично!
      urgency: 'Срочно',
      discount: '10%',
      estimatedPrice: 'от 1 710 ₽'
    },
    BASE_ENV
  );
} finally {
  Date.now = realDateNow;
}

assert(retryRes42.status === 200 && retryRes42.json.ok === true, '[P0-1] Повтор через +2 мин не вызывает 409 PAYLOAD_HASH_MISMATCH (200 OK)');
assert(retryRes42.json.deliveryStatus === 'ALREADY_COMMITTED', '[Req #3] Повтор COMMITTED возвращает ALREADY_COMMITTED (не CONFIRMED_FULL без messageId)');
assert(retryRes42.json.statusToken === null, '[P1-3] При ALREADY_RECORDED не выдаётся фальшивый новый statusToken');
assert(tgCalls === 1, 'При идемпотентном повторе COMMITTED Telegram повторно НЕ вызывался');
assert(leadsSheet.getLastRow() === 2, 'Дублирующая строка в «Лиды» НЕ создана');

// 4.3 Ветка SAVED_TG_SKIPPED (без токена Telegram) + повтор
const leadSkipId = 'REQ-SKIP00001111222233334444';
const skipEnv = {
  GOOGLE_SHEETS_WEBHOOK_URL: BASE_ENV.GOOGLE_SHEETS_WEBHOOK_URL,
  HMAC_SECRET: BASE_ENV.HMAC_SECRET
};
const resSkip1 = await callHandler({ id: leadSkipId, name: 'Мария', phone: '+79992223344' }, skipEnv);
assert(resSkip1.status === 200 && resSkip1.json.deliveryStatus === 'CONFIRMED_SHEETS_ONLY', '[P1-4] Без TG токена возвращается CONFIRMED_SHEETS_ONLY');
assert(resSkip1.json.channels.sheets.fsmState === 'SAVED_TG_SKIPPED', '[P1-4] В GAS зафиксирован SAVED_TG_SKIPPED');

const resSkip2 = await callHandler({ id: leadSkipId, name: 'Мария', phone: '+79992223344' }, skipEnv);
assert(resSkip2.status === 200 && resSkip2.json.deliveryStatus === 'CONFIRMED_SHEETS_ONLY' && resSkip2.json.statusToken === null, '[P1-4] Повтор SAVED_TG_SKIPPED идемпотентен и не выдаёт ложный statusToken');
assert(tgCalls === 1, 'Telegram не вызывался в режиме SKIPPED');

// 4.4 Явный отказ Telegram (403) -> SAVED_TG_FAILED -> повтор блокируется с 409 REPAIR_REQUIRED
tgMockMode = 'REJECT_403';
const leadFailId = 'REQ-FAIL00001111222233334444';
const resFail1 = await callHandler({ id: leadFailId, name: 'Олег', phone: '+79993334455' }, BASE_ENV);
assert(resFail1.status === 200 && resFail1.json.deliveryStatus === 'CONFIRMED_SHEETS_TG_FAILED', 'Отказ TG 403 -> CONFIRMED_SHEETS_TG_FAILED');
assert(resFail1.json.channels.sheets.fsmState === 'SAVED_TG_FAILED', 'FSM переведён в SAVED_TG_FAILED');
assert(tgCalls === 2, 'Выполнен 1 вызов TG для заявки Олега');

const resFailRetry = await callHandler({ id: leadFailId, name: 'Олег', phone: '+79993334455' }, BASE_ENV);
assert(resFailRetry.status === 409 && resFailRetry.json.error === 'REPAIR_REQUIRED' && resFailRetry.json.retryAllowed === false, 'Повтор SAVED_TG_FAILED -> 409 REPAIR_REQUIRED (retryAllowed: false)');
assert(tgCalls === 2, 'Telegram НЕ вызывался повторно для SAVED_TG_FAILED');

// 4.5 Реальный таймаут Telegram (AbortSignal.timeout) -> TG_STATUS_UNKNOWN -> повтор блокируется 409
tgMockMode = 'HANG_TIMEOUT';
const leadTimeoutId = 'REQ-TIME00001111222233334444';
const resTimeout1 = await callHandler(
  { id: leadTimeoutId, name: 'Дмитрий', phone: '+79994445566' },
  { ...BASE_ENV, TELEGRAM_FETCH_TIMEOUT_MS: '60' }
);
assert(resTimeout1.status === 200 && resTimeout1.json.deliveryStatus === 'CONFIRMED_SHEETS_TG_UNKNOWN', '[P1-1] Таймаут сокета TG -> CONFIRMED_SHEETS_TG_UNKNOWN');
assert(resTimeout1.json.channels.sheets.fsmState === 'TG_STATUS_UNKNOWN', '[P1-1] GAS перевёл заявку в TG_STATUS_UNKNOWN до завершения функции');
assert(tgCalls === 3, 'Выполнен ровно 1 вызов TG при таймауте');

const resTimeoutRetry = await callHandler({ id: leadTimeoutId, name: 'Дмитрий', phone: '+79994445566' }, BASE_ENV);
assert(resTimeoutRetry.status === 409 && resTimeoutRetry.json.error === 'REPAIR_REQUIRED', 'Повтор TG_STATUS_UNKNOWN -> 409 REPAIR_REQUIRED');
assert(tgCalls === 3, 'КРИТИЧНО: Telegram НЕ вызван повторно после таймаута');

// ============================================================================
// БЛОК 5: СТРОГИЙ ИНВАРИАНТ CONFIRMED_FULL, СБОЙ confirm_tg (CLAIMED), РУЧНАЯ СВЕРКА И СЕКРЕТЫ
// ============================================================================
console.log('\n--- БЛОК 5: ГРАНИЧНЫЕ СЦЕНАРИИ CONFIRMED_FULL, CLAIMED, СВЕРКА И ЗАЩИТА ТОКЕНОВ ---');

// 5.1 Невалидные message_id от Telegram ("0", 0, "-15", "abc", null) НИКОГДА не дают CONFIRMED_FULL
tgMockMode = 'SUCCESS';
for (const [idx, badMsgId] of ['0', 0, '-15', 'abc', null].entries()) {
  tgMockMsgId = badMsgId;
  const badIdLead = `REQ-BADMSG00000000000000000${idx}`;
  const r = await callHandler({ id: badIdLead, name: 'Проверка', phone: '+79995556677' }, BASE_ENV);
  assert(
    r.json.deliveryStatus === 'CONFIRMED_SHEETS_TG_UNKNOWN' && r.json.deliveryStatus !== 'CONFIRMED_FULL',
    `[P0-3] Невалидный message_id (${JSON.stringify(badMsgId)}) -> CONFIRMED_SHEETS_TG_UNKNOWN (не CONFIRMED_FULL)`
  );
  assert(r.json.channels.sheets.fsmState === 'TG_STATUS_UNKNOWN', `[P0-3] Для message_id=${JSON.stringify(badMsgId)} в GAS записан TG_STATUS_UNKNOWN`);
}

// 5.2 Неоднозначный HTTP 502 от Telegram без JSON -> UNKNOWN (не FAILED и не CONFIRMED_FULL)
tgMockMode = 'AMBIGUOUS_502_HTML';
const ambigTgRes = await callHandler({ id: 'REQ-AMBIGTG0000000000000001', name: 'Игорь', phone: '+79996667788' }, BASE_ENV);
assert(ambigTgRes.json.deliveryStatus === 'CONFIRMED_SHEETS_TG_UNKNOWN' && ambigTgRes.json.channels.telegram.status === 'UNKNOWN', 'HTTP 502 от TG без JSON переводит заявку в безопасный UNKNOWN');

// 5.3 Сбой сети на confirm_tg (заявка зависла в CLAIMED в GAS) -> НЕ CONFIRMED_FULL -> повтор блокируется -> ручная сверка
tgMockMode = 'SUCCESS';
tgMockMsgId = 999111;
dropConfirmTgNetwork = true;
const callsBeforeDualFail = tgCalls;
const leadClaimedId = 'REQ-CLAIMED0000111122223333';

const dualFailRes = await callHandler({ id: leadClaimedId, name: 'Сергей Тест', phone: '+79997778899' }, BASE_ENV);
dropConfirmTgNetwork = false;

assert(dualFailRes.status === 200, 'При сбое confirm_tg клиенту возвращается 200 (заявка сохранена в Лиды)');
assert(dualFailRes.json.deliveryStatus === 'CONFIRMED_SHEETS_FSM_PENDING', '[P0-3] При сбое confirm_tg возвращается CONFIRMED_SHEETS_FSM_PENDING (НЕ CONFIRMED_FULL!)');
assert(dualFailRes.json.channels.sheets.fsmConfirmed === false && dualFailRes.json.channels.sheets.fsmState === 'CLAIMED', 'В ответе честно отражено состояние CLAIMED и fsmConfirmed: false');
assert(tgCalls === callsBeforeDualFail + 1, 'Выполнен 1 вызов TG');

// Повторный клиентский запрос, пока заявка в CLAIMED
const claimedRetry = await callHandler({ id: leadClaimedId, name: 'Сергей Тест', phone: '+79997778899' }, BASE_ENV);
assert(claimedRetry.status === 409 && claimedRetry.json.error === 'REPAIR_REQUIRED' && claimedRetry.json.status === 'CLAIMED_IN_PROGRESS_OR_TIMEOUT', 'Повтор в состоянии CLAIMED -> 409 REPAIR_REQUIRED');
assert(claimedRetry.json.retryAllowed === false, 'В ответе CLAIMED указан retryAllowed: false');
assert(tgCalls === callsBeforeDualFail + 1, 'КРИТИЧНО: Повторный запрос в CLAIMED НЕ вызвал Telegram');

// Диспетчер выполняет ручную сверку в таблице
const manualRec = gasEnv.gas.executeReconciliation({
  leadId: leadClaimedId,
  resolution: 'RESOLVE_COMMITTED',
  reason: 'Сообщение 999111 проверено вручную в чате диспетчера',
  channel: 'SHEET_UI_MENU',
  actorEmail: 'dispatcher@example.com'
});
assert(manualRec.ok === true && manualRec.fsmState === 'COMMITTED', 'Ручная сверка диспетчера перевела заявку из CLAIMED в COMMITTED');

// Повтор после ручной сверки -> 200 ALREADY_COMMITTED без вызова Telegram
const afterReconcileRetry = await callHandler({ id: leadClaimedId, name: 'Сергей Тест', phone: '+79997778899' }, BASE_ENV);
assert(afterReconcileRetry.status === 200 && afterReconcileRetry.json.deliveryStatus === 'ALREADY_COMMITTED', 'После ручной сверки повтор возвращает 200 ALREADY_COMMITTED');
assert(tgCalls === callsBeforeDualFail + 1, 'Telegram после ручной сверки НЕ вызывался');

// 5.4 Конфликт разных данных с одинаковым leadId -> 409 PAYLOAD_HASH_MISMATCH
const mismatchRes = await callHandler({ id: leadClaimedId, name: 'Подмена Данных', phone: '+79990009900' }, BASE_ENV);
assert(mismatchRes.status === 409 && mismatchRes.json.error === 'PAYLOAD_HASH_MISMATCH' && mismatchRes.json.retryAllowed === false, 'Повтор с изменённым payload -> 409 PAYLOAD_HASH_MISMATCH (retryAllowed: false)');

// 5.5 Тест отсутствия утечки секретов при исключении с URL и ключами (P1-2)
tgMockMode = 'LEAK_SECRET_ERR';
const leakTestId = 'REQ-NOLEAK00001111222233334';
const leakRes = await callHandler({ id: leakTestId, name: 'Безопасность', phone: '+79998889900' }, BASE_ENV);
const fsmLastRowValues = fsmSheet.data[fsmSheet.getLastRow() - 1];
const fsmNotesCell = String(fsmLastRowValues[9] || '');

assert(!leakRes.rawText.includes('SYNTHETIC_BOT_TOKEN_FOR_TEST'), '[P1-2] Токен Telegram отсутствует в HTTP-ответе клиенту');
assert(!leakRes.rawText.includes('SYNTHETIC_TEST_HMAC_SECRET_V23_ONLY'), '[P1-2] HMAC_SECRET отсутствует в HTTP-ответе клиенту');
assert(!fsmNotesCell.includes('SYNTHETIC_BOT_TOKEN_FOR_TEST'), '[P1-2] Токен Telegram вырезан из notes листа _Тех_FSM');
assert(!fsmNotesCell.includes('SYNTHETIC_TEST_HMAC_SECRET_V23_ONLY'), '[P1-2] HMAC_SECRET вырезан из notes листа _Тех_FSM');

// ============================================================================
// БЛОК 6: ТЕСТИРОВАНИЕ КЛИЕНТСКОГО СЕРВИСА src/services/leadService.js
// ============================================================================
console.log('\n--- БЛОК 6: ПРОВЕРКА КЛИЕНТСКОГО СЕРВИСА leadService.js ---');

// 6.1 Fallback при отсутствии deliveryStatus не должен быть CONFIRMED_FULL
globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, leadId: 'REQ-UI-1' }), { status: 200 });
const uiFallback = await submitLead({ id: 'REQ-UI-1', name: 'Анна', phone: '+7 (999) 111-22-33' });
assert(uiFallback.success === true && uiFallback.deliveryStatus === 'CONFIRMED_SHEETS_TG_UNKNOWN', 'leadService: безопасный fallback CONFIRMED_SHEETS_TG_UNKNOWN (не CONFIRMED_FULL)');

// 6.2 Корректная передача retryAllowed: false при 409 REPAIR_REQUIRED
globalThis.fetch = async () => new Response(JSON.stringify({
  ok: false,
  error: 'REPAIR_REQUIRED',
  status: 'CLAIMED_IN_PROGRESS_OR_TIMEOUT',
  retryAllowed: false,
  message: 'На ручной сверке'
}), { status: 409 });
const uiConflict = await submitLead({ id: 'REQ-UI-2', name: 'Анна', phone: '89991112233' });
assert(uiConflict.success === false && uiConflict.status === 409 && uiConflict.error === 'REPAIR_REQUIRED' && uiConflict.retryAllowed === false, 'leadService: для 409 REPAIR_REQUIRED выставляется retryAllowed: false');

// 6.3 Сетевой сбой разрешает безопасный повтор с тем же leadId
globalThis.fetch = async () => { throw new Error('Failed to fetch'); };
const uiNetErr = await submitLead({ id: 'REQ-UI-3', name: 'Анна', phone: '89991112233' });
assert(uiNetErr.success === false && uiNetErr.error === 'NETWORK_ERROR' && uiNetErr.retryAllowed === true, 'leadService: при NETWORK_ERROR разрешён повтор с тем же leadId');

globalThis.fetch = originalFetch;

console.log('\n' + '='.repeat(84));
console.log(`ИТОГИ ТЕСТИРОВАНИЯ: ПРОЙДЕНО ${passedTests} ИЗ ${totalTests}`);
console.log('='.repeat(84));

if (failedList.length > 0) {
  console.error('Упавшие тесты:', failedList);
  process.exit(1);
}
