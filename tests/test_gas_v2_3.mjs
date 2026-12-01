import crypto from "crypto";
import fs from "fs";

// 1. Mock Google Apps Script environment with full fidelity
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
        rowArr.push(rowData[colIndex] !== undefined ? rowData[colIndex] : "");
      }
      res.push(rowArr);
    }
    return res;
  }

  getValue() {
    const vals = this.getValues();
    return vals[0] ? vals[0][0] : "";
  }

  setValues(values) {
    if (this.sheet.failOnSetValue) {
      throw new Error("Simulated GAS Range setValue error");
    }
    for (let r = 0; r < values.length; r++) {
      const rowIndex = this.startRow - 1 + r;
      while (this.sheet.data.length <= rowIndex) {
        this.sheet.data.push([]);
      }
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

  getLastRow() {
    return this.data.length;
  }

  getLastColumn() {
    let max = 0;
    for (const r of this.data) {
      if (r && r.length > max) max = r.length;
    }
    return max;
  }

  getRange(startRow, startCol, numRows = 1, numCols = 1) {
    return new MockRange(this, startRow, startCol, numRows, numCols);
  }

  appendRow(rowArr) {
    if (this.failOnAppend) {
      throw new Error("Simulated GAS appendRow quota error");
    }
    this.data.push([...rowArr]);
  }

  setRowHeight() {}
  setColumnWidth() {}
  setFrozenRows() {}
  hideSheet() {
    this.isHidden = true;
  }
}

class MockSpreadsheet {
  constructor() {
    this.sheets = {};
  }

  getSheetByName(name) {
    return this.sheets[name] || null;
  }

  insertSheet(name, index) {
    const s = new MockSheet(name);
    this.sheets[name] = s;
    return s;
  }
}

const mockSs = new MockSpreadsheet();

const SpreadsheetApp = {
  getActiveSpreadsheet: () => mockSs,
  newDataValidation: () => ({
    requireValueInList: () => ({
      build: () => ({})
    })
  }),
  getUi: () => ({
    alert: () => {},
    createMenu: () => ({
      addItem: function() { return this; },
      addSeparator: function() { return this; },
      addToUi: () => {}
    })
  })
};

const LockService = {
  getScriptLock: () => ({
    tryLock: () => true,
    releaseLock: () => {}
  })
};

const cacheStorage = {};
const CacheService = {
  getScriptCache: () => ({
    get: (key) => cacheStorage[key] || null,
    put: (key, val, ttl) => { cacheStorage[key] = val; }
  })
};

const scriptProps = {
  HMAC_SECRET: "TEST_SECRET_MOSKHOLOD_2026"
};

const PropertiesService = {
  getScriptProperties: () => ({
    getProperty: (key) => scriptProps[key] || null
  })
};

const Utilities = {
  Charset: { UTF_8: "utf8" },
  DigestAlgorithm: { SHA_256: "sha256" },
  computeDigest: (algo, text, charset) => {
    const buf = crypto.createHash("sha256").update(text, "utf8").digest();
    return Array.from(buf).map(b => (b > 127 ? b - 256 : b));
  },
  computeHmacSha256Signature: (text, key, charset) => {
    const buf = crypto.createHmac("sha256", key).update(text, "utf8").digest();
    return Array.from(buf).map(b => (b > 127 ? b - 256 : b));
  },
  formatDate: (date, tz, fmt) => {
    return "24.11.2026";
  }
};

const ContentService = {
  MimeType: { JSON: "application/json" },
  createTextOutput: (text) => ({
    setMimeType: () => {},
    getContent: () => text
  })
};

const Logger = {
  log: () => {}
};

// 2. Read and evaluate GoogleAppsScript.js in this sandbox context
const gasSource = fs.readFileSync(new URL("../sheets/GoogleAppsScript.js", import.meta.url), "utf8");

const scriptFn = new Function(
  "SpreadsheetApp", "LockService", "CacheService", "PropertiesService", "Utilities", "ContentService", "Logger",
  gasSource + "\nreturn { doPost, doGet, setupSheet, testSmokeHmac, buildCanonicalJsonString, normalizePayloadToCanonicalString, buildCanonicalSignString, computeSha256Hex, sanitizeSheetCell, bytesToHex, executeReconciliation, menuReconcileSelectedLead };"
);

const gas = scriptFn(SpreadsheetApp, LockService, CacheService, PropertiesService, Utilities, ContentService, Logger);

function signRequest(req, secret = scriptProps.HMAC_SECRET) {
  const canonicalStr = gas.buildCanonicalSignString(req);
  const sig = crypto.createHmac("sha256", secret).update(canonicalStr, "utf8").digest("hex");
  req.auth.signature = sig;
  return req;
}

function runPost(body) {
  const e = {
    postData: {
      contents: JSON.stringify(body)
    }
  };
  const out = gas.doPost(e);
  return JSON.parse(out.getContent());
}

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✅ [PASS] ${message}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${message}`);
    failed++;
  }
}

console.log("================================================================================");
console.log("ТЕСТОВЫЙ НАБОР GAS v2.3 [NODE.JS LOCAL MOCK TEST RUNNER]");
console.log("================================================================================\n");

// ============================================================================
// БЛОК 1: ТЕСТ-ВЕКТОРЫ КАНОНИЧЕСКОГО JSON (Пункт 2)
// ============================================================================
console.log("--- БЛОК 1: ОБЩИЕ ТЕСТ-ВЕКТОРЫ КАНОНИЧЕСКОГО JSON (RFC 8785) ---");

const testVectors = [
  {
    name: "Вложенные массивы",
    obj: { matrix: [[1, 2], [3, [4, 5]]] }
  },
  {
    name: "Пустые массивы и объекты",
    obj: { emptyArr: [], emptyObj: {}, nested: [ [], {} ] }
  },
  {
    name: "Массивы с объектами и смешанными типами",
    obj: { items: [{ b: 2, a: 1 }, { d: 4, c: 3 }], tags: ["urgent", "fridge"] }
  },
  {
    name: "Кириллица, Unicode и спецсимволы",
    obj: { brand: "Атлант", breakdown: "Компрессор шумит ❄️", metro: "ВДНХ" }
  },
  {
    name: "Числа, boolean, null и undefined",
    obj: { active: true, count: 0, discount: 15.5, note: null, ignored: undefined }
  },
  {
    name: "Граничные числовые значения (NaN, Infinity)",
    obj: { nanVal: NaN, infVal: Infinity, negInf: -Infinity, normal: 42 }
  }
];

const secretForVectors = "TEST_SECRET_MOSKHOLOD_2026";

for (const tv of testVectors) {
  const canonical = gas.buildCanonicalJsonString(tv.obj);
  const sha256 = crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
  const hmac = crypto.createHmac("sha256", secretForVectors).update(canonical, "utf8").digest("hex");

  console.log(`\n• Вектор: ${tv.name}`);
  console.log(`  canonical JSON: ${canonical}`);
  console.log(`  SHA-256:        ${sha256}`);
  console.log(`  HMAC-SHA256:    ${hmac}`);

  // Проверка совпадения с вычислением GAS функций
  const gasSha = gas.computeSha256Hex(canonical);
  const gasHmacBytes = Utilities.computeHmacSha256Signature(canonical, secretForVectors, Utilities.Charset.UTF_8);
  const gasHmac = gas.bytesToHex(gasHmacBytes);

  assert(canonical.length > 0, `${tv.name}: каноническая строка не пуста`);
  assert(sha256 === gasSha, `${tv.name}: SHA-256 совпадает байт-в-байт между Node.js и GAS`);
  assert(hmac === gasHmac, `${tv.name}: HMAC-SHA256 совпадает байт-в-байт между Node.js и GAS`);
}

// ============================================================================
// БЛОК 2: ЗАЩИТА ОТ ФОРМУЛЬНЫХ ИНЪЕКЦИЙ (Пункт 4)
// ============================================================================
console.log("\n--- БЛОК 2: ЗАЩИТА ОТ FORMULA INJECTION И ЭКРАНИРОВАНИЕ ---");

{
  const formulaPayload = {
    brand: "=SUM(1,2)",
    breakdown: "+79991112233", // плюс в текстовом поле
    discountType: "FIXED_RUB",
    discountValue: "500",
    estimatedPrice: "2500-3500",
    location: "@admin_leak",
    name: "=cmd|'/C calc'!A0",
    phone: "+79991112233", // телефон должен остаться +79991112233
    schemaVersion: "2.0",
    urgency: "\t-DANGEROUS"
  };

  const safeName = gas.sanitizeSheetCell(formulaPayload.name);
  const safeBrand = gas.sanitizeSheetCell(formulaPayload.brand);
  const safeLocation = gas.sanitizeSheetCell(formulaPayload.location);
  const safeBreakdown = gas.sanitizeSheetCell(formulaPayload.breakdown);
  const safeUrgency = gas.sanitizeSheetCell(formulaPayload.urgency);
  const safePhone = gas.sanitizeSheetCell(formulaPayload.phone, true);

  assert(safeName === "'=cmd|'/C calc'!A0", "Формула =cmd экранирована ведущим апострофом");
  assert(safeBrand === "'=SUM(1,2)", "Формула =SUM экранирована апострофом");
  assert(safeLocation === "'@admin_leak", "Префикс @ экранирован апострофом");
  assert(safeBreakdown === "'+79991112233", "Префикс + в текстовом поле экранирован апострофом");
  assert(safeUrgency === "'\t-DANGEROUS", "Префикс tab/- экранирован апострофом");
  assert(safePhone === "+79991112233", "Телефон E.164 сохранил знак + без апострофа");
}

// ============================================================================
// БЛОК 3: FSM И ЧАСТИЧНАЯ ЗАПИСЬ CONFIRM_TG (Пункты 1, 3, 6)
// ============================================================================
console.log("\n--- БЛОК 3: FSM, ЧАСТИЧНАЯ ЗАПИСЬ CONFIRM_TG И РУЧНАЯ СВЕРКА ---");

gas.setupSheet();
const leadsSheet = mockSs.getSheetByName("Лиды");
const fsmSheet = mockSs.getSheetByName("_Тех_FSM");

const standardPayload = {
  brand: "bosch",
  breakdown: "не морозит",
  discountType: "FIXED_RUB",
  discountValue: "500",
  estimatedPrice: "2500-3500",
  location: "САО / Сокол",
  name: "Иван",
  phone: "+79991112233",
  schemaVersion: "2.0",
  urgency: "today"
};
const standardPayloadCanonical = gas.buildCanonicalJsonString(standardPayload);
const standardPayloadHash = gas.computeSha256Hex(standardPayloadCanonical);
const standardStatusToken = "a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d";
const standardStatusTokenHash = gas.computeSha256Hex(standardStatusToken);

// 1. Создаем заявку
const leadId1 = "lead-fsm-flow-1";
const req1 = {
  action: "record_and_claim_lead",
  leadId: leadId1,
  payload: standardPayload,
  payloadHash: standardPayloadHash,
  statusTokenHash: standardStatusTokenHash,
  auth: { timestamp: Date.now(), nonce: "nonce-fsm-1" }
};
signRequest(req1);
runPost(req1);

// 2. Тест: Сбой записи FSM после обновления Лиды!O в confirm_tg
console.log("\nТест: Сбой записи FSM после обновления Лиды!O");
{
  const targetRow = 2;
  // Имитируем сбой: включаем ошибку на getRange fsmSheet
  fsmSheet.failOnSetValue = true;

  const reqFailConfirm = {
    action: "confirm_tg",
    leadId: leadId1,
    tgStatus: "SENT",
    messageId: "1001",
    auth: { timestamp: Date.now(), nonce: "nonce-fail-fsm-confirm" }
  };
  signRequest(reqFailConfirm);
  const resFailConfirm = runPost(reqFailConfirm);

  // Выключаем ошибку
  fsmSheet.failOnSetValue = false;

  assert(resFailConfirm.ok === false && resFailConfirm.error === "PARTIAL_WRITE_CONFIRM_FAILED", "Сбой FSM перехвачен и возвращен PARTIAL_WRITE_CONFIRM_FAILED");
  assert(leadsSheet.getRange(targetRow, 15).getValue() === "⚠️ Рассинхронизация TG (FSM)", "В Лиды!O выставлена отметка рассинхронизации");
  assert(fsmSheet.getRange(2, 3).getValue() === "CLAIMED", "FSM остался в CLAIMED, не подтвержден ложно");

  // Повторный confirm после частичной записи
  console.log("\nТест: Повторный confirm после частичной записи");
  const reqRetryConfirm = {
    action: "confirm_tg",
    leadId: leadId1,
    tgStatus: "SENT",
    messageId: "1001",
    auth: { timestamp: Date.now(), nonce: "nonce-retry-fsm-confirm" }
  };
  signRequest(reqRetryConfirm);
  const resRetryConfirm = runPost(reqRetryConfirm);

  assert(resRetryConfirm.ok === true && resRetryConfirm.status === "CONFIRMED" && resRetryConfirm.fsmState === "COMMITTED", "Повторный запрос успешно восстановил синхронизацию в COMMITTED");
  assert(leadsSheet.getRange(targetRow, 15).getValue() === "✅ Доставлено", "Колонка O обновлена в '✅ Доставлено'");
}

// 3. Тест: Попытка повторной отправки при UNKNOWN
console.log("\nТест: Попытка перехода при TG_STATUS_UNKNOWN (запрет автоперехода)");
{
  const leadUnk = "lead-test-unknown-tg-2";
  const reqInit = {
    action: "record_and_claim_lead",
    leadId: leadUnk,
    payload: standardPayload,
    payloadHash: standardPayloadHash,
    statusTokenHash: standardStatusTokenHash,
    auth: { timestamp: Date.now(), nonce: "nonce-init-unk-2" }
  };
  signRequest(reqInit);
  runPost(reqInit);

  // Переводим в UNKNOWN
  const reqUnk = {
    action: "confirm_tg",
    leadId: leadUnk,
    tgStatus: "UNKNOWN",
    auth: { timestamp: Date.now(), nonce: "nonce-set-unk-2" }
  };
  signRequest(reqUnk);
  const resUnk = runPost(reqUnk);
  assert(resUnk.fsmState === "TG_STATUS_UNKNOWN", "Заявка переведена в TG_STATUS_UNKNOWN");

  // Попытка автоматического перевода в COMMITTED
  const reqAutoSent = {
    action: "confirm_tg",
    leadId: leadUnk,
    tgStatus: "SENT",
    messageId: "2001",
    auth: { timestamp: Date.now(), nonce: "nonce-auto-sent-bad" }
  };
  signRequest(reqAutoSent);
  const resAutoSent = runPost(reqAutoSent);
  assert(resAutoSent.ok === false && resAutoSent.error === "REPAIR_REQUIRED", "Автоматический переход TG_STATUS_UNKNOWN -> COMMITTED запрещён (REPAIR_REQUIRED)");
}

// 4. Тест: Попытка перехода SAVED_TG_FAILED -> COMMITTED без ручной сверки
console.log("\nТест: Попытка перехода SAVED_TG_FAILED -> COMMITTED без ручной сверки");
{
  const leadFail = "lead-test-failed-tg-2";
  const reqInit = {
    action: "record_and_claim_lead",
    leadId: leadFail,
    payload: standardPayload,
    payloadHash: standardPayloadHash,
    statusTokenHash: standardStatusTokenHash,
    auth: { timestamp: Date.now(), nonce: "nonce-init-fail-2" }
  };
  signRequest(reqInit);
  runPost(reqInit);

  // Переводим в SAVED_TG_FAILED
  const reqSetFail = {
    action: "confirm_tg",
    leadId: leadFail,
    tgStatus: "FAILED",
    auth: { timestamp: Date.now(), nonce: "nonce-set-fail-2" }
  };
  signRequest(reqSetFail);
  runPost(reqSetFail);

  // Попытка перевода в SENT через обычный confirm_tg
  const reqTrySent = {
    action: "confirm_tg",
    leadId: leadFail,
    tgStatus: "SENT",
    messageId: "2002",
    auth: { timestamp: Date.now(), nonce: "nonce-try-sent-fail" }
  };
  signRequest(reqTrySent);
  const resTrySent = runPost(reqTrySent);
  assert(resTrySent.ok === false && resTrySent.error === "REPAIR_REQUIRED", "Автоматический переход SAVED_TG_FAILED -> COMMITTED запрещён (REPAIR_REQUIRED)");
}

// 5. Тест: Разрешённое ручное восстановление через manual_reconcile_lead
console.log("\nТест: Разрешённое ручное восстановление через manual_reconcile_lead");
{
  const leadFail = "lead-test-failed-tg-2";
  const reqReconcile = {
    action: "manual_reconcile_lead",
    leadId: leadFail,
    resolution: "RESOLVE_COMMITTED",
    notes: "Диспетчер Сергей проверил доставку по ID сообщения",
    auth: { timestamp: Date.now(), nonce: "nonce-manual-reconcile-1" }
  };
  signRequest(reqReconcile);
  const resReconcile = runPost(reqReconcile);

  assert(resReconcile.ok === true && resReconcile.status === "RECONCILED" && resReconcile.fsmState === "COMMITTED", "Ручная сверка диспетчером успешно перевела заявку в COMMITTED");
  assert(resReconcile.deliveryStatusO === "✅ Доставлено (ручн.)", "В Лиды!O выставлена отметка ручной сверки");

  const rowDataAfter = leadsSheet.getRange(4, 1, 1, 15).getValues()[0];
  assert(rowDataAfter[11] === "🔥 Новый" && rowDataAfter[12] === "" && rowDataAfter[13] === "", "Бизнес-колонки L:N не изменились после ручной сверки");
}

// ============================================================================
// БЛОК 4: ВАЛИДАЦИЯ messageId И ЗАЩИТА ТЕХНИЧЕСКИХ ЯЧЕЕК FSM
// ============================================================================
console.log("\n--- БЛОК 4: ВАЛИДАЦИЯ messageId И ТЕХНИЧЕСКИХ ЯЧЕЕК FSM ---");

{
  const leadMsgCheck = "lead-test-msg-id-1";
  const reqInit = {
    action: "record_and_claim_lead",
    leadId: leadMsgCheck,
    payload: standardPayload,
    payloadHash: standardPayloadHash,
    statusTokenHash: standardStatusTokenHash,
    auth: { timestamp: Date.now(), nonce: "nonce-init-msg-1" }
  };
  signRequest(reqInit);
  runPost(reqInit);

  // 1. Попытка передачи формульной инъекции в messageId
  const reqInjMsg = {
    action: "confirm_tg",
    leadId: leadMsgCheck,
    tgStatus: "SENT",
    messageId: "=cmd|'/C calc'!A0",
    auth: { timestamp: Date.now(), nonce: "nonce-msg-inj-1" }
  };
  signRequest(reqInjMsg);
  const resInjMsg = runPost(reqInjMsg);
  assert(resInjMsg.ok === false && resInjMsg.error === "INVALID_MESSAGE_ID", "Вредоносный messageId (=cmd) отклонен валидатором (INVALID_MESSAGE_ID)");

  // 2. Попытка передачи буквенного messageId
  const reqAlphaMsg = {
    action: "confirm_tg",
    leadId: leadMsgCheck,
    tgStatus: "SENT",
    messageId: "invalid_telegram_id_abc",
    auth: { timestamp: Date.now(), nonce: "nonce-msg-alpha-1" }
  };
  signRequest(reqAlphaMsg);
  const resAlphaMsg = runPost(reqAlphaMsg);
  assert(resAlphaMsg.ok === false && resAlphaMsg.error === "INVALID_MESSAGE_ID", "Буквенный messageId отклонен валидатором (INVALID_MESSAGE_ID)");

  // 3. Попытка передачи отрицательного числа
  const reqNegMsg = {
    action: "confirm_tg",
    leadId: leadMsgCheck,
    tgStatus: "SENT",
    messageId: "-12345",
    auth: { timestamp: Date.now(), nonce: "nonce-msg-neg-1" }
  };
  signRequest(reqNegMsg);
  const resNegMsg = runPost(reqNegMsg);
  assert(resNegMsg.ok === false && resNegMsg.error === "INVALID_MESSAGE_ID", "Отрицательный messageId отклонен валидатором (INVALID_MESSAGE_ID)");

  // 4. Попытка передачи нуля
  const reqZeroMsg = {
    action: "confirm_tg",
    leadId: leadMsgCheck,
    tgStatus: "SENT",
    messageId: "0",
    auth: { timestamp: Date.now(), nonce: "nonce-msg-zero-1" }
  };
  signRequest(reqZeroMsg);
  const resZeroMsg = runPost(reqZeroMsg);
  assert(resZeroMsg.ok === false && resZeroMsg.error === "INVALID_MESSAGE_ID", "messageId '0' отклонен валидатором (INVALID_MESSAGE_ID)");

  // 5. Попытка подтверждения SENT без messageId
  const reqNoMsg = {
    action: "confirm_tg",
    leadId: leadMsgCheck,
    tgStatus: "SENT",
    messageId: "",
    auth: { timestamp: Date.now(), nonce: "nonce-msg-empty-1" }
  };
  signRequest(reqNoMsg);
  const resNoMsg = runPost(reqNoMsg);
  assert(resNoMsg.ok === false && resNoMsg.error === "MISSING_MESSAGE_ID", "Статус SENT без messageId отклонен (MISSING_MESSAGE_ID)");

  // 6. Успешный валидный числовой messageId
  const reqValidMsg = {
    action: "confirm_tg",
    leadId: leadMsgCheck,
    tgStatus: "SENT",
    messageId: "987654321",
    auth: { timestamp: Date.now(), nonce: "nonce-msg-valid-1" }
  };
  signRequest(reqValidMsg);
  const resValidMsg = runPost(reqValidMsg);
  assert(resValidMsg.ok === true && resValidMsg.status === "CONFIRMED" && resValidMsg.fsmState === "COMMITTED", "Валидный Telegram message_id (987654321) успешно принят");
  assert(fsmSheet.getRange(5, 9).getValue() === "987654321", "Числовой message_id корректно зафиксирован в FSM");
}

// ============================================================================
// БЛОК 5: ЗАЩИТА FSM ПРИ РУЧНОЙ СВЕРКЕ И РАЗДЕЛЕНИЕ ДОВЕРИЯ
// ============================================================================
console.log("\n--- БЛОК 5: ЗАЩИТА FSM ПРИ РУЧНОЙ СВЕРКЕ И РАЗДЕЛЕНИЕ ДОВЕРИЯ ---");

{
  // 1. Попытка повторной ручной сверки уже сведенной заявки (leadFail уже в COMMITTED)
  const leadFail = "lead-test-failed-tg-2";
  const reqReconcileDup = {
    action: "manual_reconcile_lead",
    leadId: leadFail,
    resolution: "RESOLVE_COMMITTED",
    notes: "Повторная попытка сверки",
    auth: { timestamp: Date.now(), nonce: "nonce-manual-reconcile-dup" }
  };
  signRequest(reqReconcileDup);
  const resReconcileDup = runPost(reqReconcileDup);
  assert(resReconcileDup.ok === false && resReconcileDup.error === "ALREADY_COMMITTED", "Повторная ручная сверка отклонена (ALREADY_COMMITTED)");

  // 2. Попытка перевода COMMITTED в SAVED_TG_FAILED
  const reqRevokeCommitted = {
    action: "manual_reconcile_lead",
    leadId: leadFail,
    resolution: "RESOLVE_FAILED",
    notes: "Попытка отменить подтвержденную заявку",
    auth: { timestamp: Date.now(), nonce: "nonce-revoke-committed" }
  };
  signRequest(reqRevokeCommitted);
  const resRevokeCommitted = runPost(reqRevokeCommitted);
  assert(resRevokeCommitted.ok === false && resRevokeCommitted.error === "INVALID_STATE_TRANSITION", "Отмена успешного COMMITTED через RESOLVE_FAILED запрещена (INVALID_STATE_TRANSITION)");

  // 3. Тест: Разделение доверия и защита от подмены автора
  const leadAuditCheck = "lead-test-audit-trust-1";
  const reqAuditInit = {
    action: "record_and_claim_lead",
    leadId: leadAuditCheck,
    payload: standardPayload,
    payloadHash: standardPayloadHash,
    statusTokenHash: standardStatusTokenHash,
    auth: { timestamp: Date.now(), nonce: "nonce-audit-trust-init" }
  };
  signRequest(reqAuditInit);
  runPost(reqAuditInit);

  // Переводим в TG_STATUS_UNKNOWN
  const reqAuditUnk = {
    action: "confirm_tg",
    leadId: leadAuditCheck,
    tgStatus: "UNKNOWN",
    auth: { timestamp: Date.now(), nonce: "nonce-audit-trust-unk" }
  };
  signRequest(reqAuditUnk);
  runPost(reqAuditUnk);

  // Злоумышленник пытается передать в notes фальшивое имя "Лично проверил диспетчер Сергей"
  const reqSpoofedAuthor = {
    action: "manual_reconcile_lead",
    leadId: leadAuditCheck,
    resolution: "RESOLVE_COMMITTED",
    notes: "Лично проверил диспетчер Сергей (100% доверен)",
    auth: { timestamp: Date.now(), nonce: "nonce-spoofed-author-1" }
  };
  signRequest(reqSpoofedAuthor);
  const resSpoofedAuthor = runPost(reqSpoofedAuthor);

  assert(resSpoofedAuthor.ok === true && resSpoofedAuthor.fsmState === "COMMITTED", "Сверка с бэкенда через API_HMAC выполнена");
  const auditNoteInFsm = fsmSheet.getRange(6, 10).getValue();
  assert(auditNoteInFsm.indexOf("[API_HMAC, доверенный бэкенд]") !== -1, "Запись аудита четко маркирует канал как API_HMAC, а не верифицированную личность");
}

// ============================================================================
// БЛОК 6: ПРОВЕРКА НЕПРИКОСНОВЕННОСТИ БИЗНЕС-КОЛОНОК Лиды!L:N
// ============================================================================
console.log("\n--- БЛОК 6: ПРОВЕРКА НЕПРИКОСНОВЕННОСТИ БИЗНЕС-КОЛОНОК Лиды!L:N ---");

{
  const targetRow = 2; // leadId1
  // Сергей вручную заполнил бизнес-поля
  leadsSheet.getRange(targetRow, 12).setValue("🛠 В работе");
  leadsSheet.getRange(targetRow, 13).setValue("Мастер Алексей");
  leadsSheet.getRange(targetRow, 14).setValue("Выезд назначен на 18:00");

  // Автоматизация выполняет confirm_tg (повторный/ретрай)
  const reqRetry = {
    action: "confirm_tg",
    leadId: leadId1,
    tgStatus: "SENT",
    messageId: "1001",
    auth: { timestamp: Date.now(), nonce: "nonce-check-ln-preserve" }
  };
  signRequest(reqRetry);
  runPost(reqRetry);

  // Проверяем, что бизнес-колонки диспетчера L:N не затронуты
  const colL = leadsSheet.getRange(targetRow, 12).getValue();
  const colM = leadsSheet.getRange(targetRow, 13).getValue();
  const colN = leadsSheet.getRange(targetRow, 14).getValue();

  assert(colL === "🛠 В работе", "Колонка L (Статус заявки) сохранена: '🛠 В работе'");
  assert(colM === "Мастер Алексей", "Колонка M (Назначенный мастер) сохранена: 'Мастер Алексей'");
  assert(colN === "Выезд назначен на 18:00", "Колонка N (Заметки диспетчера) сохранена: 'Выезд назначен на 18:00'");
}

// ============================================================================
// БЛОК 7: ЗАЩИТА ОТ ПОВТОРНОГО ВОСПРОИЗВЕДЕНИЯ (REPLAY ATTACK & TIMESTAMP)
// ============================================================================
console.log("\n--- БЛОК 7: ЗАЩИТА ОТ REPLAY ATTACK И TIMESTAMP DRIFT ---");

{
  // 1. Replay на record_and_claim_lead
  const leadReplay1 = "lead-test-replay-rec-1";
  const reqReplay1 = {
    action: "record_and_claim_lead",
    leadId: leadReplay1,
    payload: standardPayload,
    payloadHash: standardPayloadHash,
    statusTokenHash: standardStatusTokenHash,
    auth: { timestamp: Date.now(), nonce: "nonce-exact-replay-rec" }
  };
  signRequest(reqReplay1);
  const resRec1 = runPost(reqReplay1);
  assert(resRec1.ok === true, "Первый запрос record_and_claim_lead успешно выполнен");

  // Повторный запрос с ТЕМ ЖЕ nonce
  const resRecReplay = runPost(reqReplay1);
  assert(resRecReplay.ok === false && resRecReplay.error === "REPLAY_DETECTED", "Повторный record_and_claim_lead с тем же nonce отклонен (REPLAY_DETECTED)");

  // 2. Replay на confirm_tg
  const reqConfirm1 = {
    action: "confirm_tg",
    leadId: leadReplay1,
    tgStatus: "SENT",
    messageId: "555111",
    auth: { timestamp: Date.now(), nonce: "nonce-exact-replay-conf" }
  };
  signRequest(reqConfirm1);
  const resConf1 = runPost(reqConfirm1);
  assert(resConf1.ok === true, "Первый запрос confirm_tg успешно выполнен");

  const resConfReplay = runPost(reqConfirm1);
  assert(resConfReplay.ok === false && resConfReplay.error === "REPLAY_DETECTED", "Повторный confirm_tg с тем же nonce отклонен (REPLAY_DETECTED)");

  // 3. Replay на manual_reconcile_lead
  const leadReplayMan = "lead-test-replay-man-1";
  const reqInitMan = {
    action: "record_and_claim_lead",
    leadId: leadReplayMan,
    payload: standardPayload,
    payloadHash: standardPayloadHash,
    statusTokenHash: standardStatusTokenHash,
    auth: { timestamp: Date.now(), nonce: "nonce-init-man-replay" }
  };
  signRequest(reqInitMan);
  runPost(reqInitMan);

  // Переводим в TG_STATUS_UNKNOWN
  const reqUnkMan = {
    action: "confirm_tg",
    leadId: leadReplayMan,
    tgStatus: "UNKNOWN",
    auth: { timestamp: Date.now(), nonce: "nonce-set-unk-man-replay" }
  };
  signRequest(reqUnkMan);
  runPost(reqUnkMan);

  const reqManReconcile1 = {
    action: "manual_reconcile_lead",
    leadId: leadReplayMan,
    resolution: "RESOLVE_COMMITTED",
    notes: "Первичная сверка",
    auth: { timestamp: Date.now(), nonce: "nonce-exact-replay-man" }
  };
  signRequest(reqManReconcile1);
  const resMan1 = runPost(reqManReconcile1);
  assert(resMan1.ok === true && resMan1.status === "RECONCILED", "Первичный manual_reconcile_lead успешно выполнен");

  const resManReplay = runPost(reqManReconcile1);
  assert(resManReplay.ok === false && resManReplay.error === "REPLAY_DETECTED", "Повторный manual_reconcile_lead с тем же nonce отклонен под LockService (REPLAY_DETECTED)");

  // 4. Проверка устаревшего timestamp (> 5 минут)
  const reqExpired = {
    action: "confirm_tg",
    leadId: leadReplay1,
    tgStatus: "SENT",
    messageId: "555222",
    auth: { timestamp: Date.now() - 360000, nonce: "nonce-expired-ts-1" } // 6 минут назад
  };
  signRequest(reqExpired);
  const resExpired = runPost(reqExpired);
  assert(resExpired.ok === false && resExpired.error === "TIMESTAMP_OUT_OF_WINDOW", "Запрос с устаревшим timestamp (>5 мин) отклонен (TIMESTAMP_OUT_OF_WINDOW)");
}

// ============================================================================
// БЛОК 8: СТРОГАЯ ВАЛИДАЦИЯ ТЕЛЕФОНА E.164 (^\+[1-9]\d{7,14}$)
// ============================================================================
console.log("\n--- БЛОК 8: СТРОГАЯ ВАЛИДАЦИЯ ТЕЛЕФОНА E.164 ---");

{
  const invalidPhones = [
    "89991112233",             // нет ведущего плюса
    "+7 (999) 111-22-33",      // пробелы и скобки
    "+0123456789",             // 0 после плюса
    "+7",                      // слишком короткий
    "+12345678901234567",      // более 15 цифр
    "=cmd|'/C calc'!A0",       // формульная инъекция
    "abc+79991112233"          // посторонние символы
  ];

  for (const badPhone of invalidPhones) {
    const badPayload = { ...standardPayload, phone: badPhone };
    const badCanonical = gas.buildCanonicalJsonString(badPayload);
    const badHash = gas.computeSha256Hex(badCanonical);

    const reqBadPhone = {
      action: "record_and_claim_lead",
      leadId: "lead-bad-phone-" + Math.random().toString(36).substring(2, 7),
      payload: badPayload,
      payloadHash: badHash,
      statusTokenHash: standardStatusTokenHash,
      auth: { timestamp: Date.now(), nonce: "nonce-phone-" + Math.random().toString(36).substring(2, 8) }
    };
    signRequest(reqBadPhone);
    const resBadPhone = runPost(reqBadPhone);
    assert(resBadPhone.ok === false && resBadPhone.error === "INVALID_PHONE_FORMAT", `Невалидный телефон '${badPhone}' отклонен с INVALID_PHONE_FORMAT`);
  }

  // Проверка валидного E.164 телефона
  const validE164 = "+79991112233";
  const safePhoneVal = gas.sanitizeSheetCell(validE164, true);
  assert(safePhoneVal === "+79991112233", "Валидный E.164 телефон сохранен с ведущим плюсом без искажений");
}

// ============================================================================
// БЛОК 9: ЧАСТИЧНАЯ ЗАПИСЬ ПРИ РУЧНОЙ СВЕРКЕ И БЕЗОПАСНОЕ ВОССТАНОВЛЕНИЕ
// ============================================================================
console.log("\n--- БЛОК 9: ЧАСТИЧНАЯ ЗАПИСЬ ПРИ РУЧНОЙ СВЕРКЕ ---");

{
  const leadPartMan = "lead-test-part-man-1";
  const reqInit = {
    action: "record_and_claim_lead",
    leadId: leadPartMan,
    payload: standardPayload,
    payloadHash: standardPayloadHash,
    statusTokenHash: standardStatusTokenHash,
    auth: { timestamp: Date.now(), nonce: "nonce-part-man-init" }
  };
  signRequest(reqInit);
  runPost(reqInit);

  // Переводим в SAVED_TG_FAILED
  const reqFail = {
    action: "confirm_tg",
    leadId: leadPartMan,
    tgStatus: "FAILED",
    auth: { timestamp: Date.now(), nonce: "nonce-part-man-fail" }
  };
  signRequest(reqFail);
  runPost(reqFail);

  // Имитируем сбой FSM при manual_reconcile_lead
  fsmSheet.failOnSetValue = true;

  const reqPartReconcile = {
    action: "manual_reconcile_lead",
    leadId: leadPartMan,
    resolution: "RESOLVE_COMMITTED",
    notes: "Сверка с имитацией сбоя",
    auth: { timestamp: Date.now(), nonce: "nonce-part-man-rec-1" }
  };
  signRequest(reqPartReconcile);
  const resPartReconcile = runPost(reqPartReconcile);

  // Выключаем сбой
  fsmSheet.failOnSetValue = false;

  assert(resPartReconcile.ok === false && resPartReconcile.error === "PARTIAL_WRITE_RECONCILE_FAILED", "Сбой FSM при ручной сверке перехвачен (PARTIAL_WRITE_RECONCILE_FAILED)");
  const targetRow = leadsSheet.getLastRow();
  assert(leadsSheet.getRange(targetRow, 15).getValue() === "⚠️ Рассинхронизация сверки (FSM)", "В Лиды!O выставлена отметка рассинхронизации сверки");

  // Шаг 3: Повтор с ТЕМ ЖЕ nonce должен быть отклонен как REPLAY_DETECTED
  const resPartReplaySameNonce = runPost(reqPartReconcile);
  assert(resPartReplaySameNonce.ok === false && resPartReplaySameNonce.error === "REPLAY_DETECTED", "Повторная попытка с тем же nonce отклонена как REPLAY_DETECTED");

  // Шаг 4: Повторная сверка с НОВЫМ nonce для восстановления
  const reqPartRetry = {
    action: "manual_reconcile_lead",
    leadId: leadPartMan,
    resolution: "RESOLVE_COMMITTED",
    notes: "Повторная сверка после сбоя",
    auth: { timestamp: Date.now(), nonce: "nonce-part-man-retry" }
  };
  signRequest(reqPartRetry);
  const resPartRetry = runPost(reqPartRetry);

  assert(resPartRetry.ok === true && resPartRetry.status === "RECONCILED" && resPartRetry.fsmState === "COMMITTED", "Повторная сверка с новым nonce успешно завершила синхронизацию в COMMITTED");
  assert(leadsSheet.getRange(targetRow, 15).getValue() === "✅ Доставлено (ручн.)", "Колонка O обновлена в '✅ Доставлено (ручн.)'");

  // Проверка неприкосновенности L:N
  const rowVals = leadsSheet.getRange(targetRow, 1, 1, 15).getValues()[0];
  assert(rowVals[11] === "🔥 Новый" && rowVals[12] === "" && rowVals[13] === "", "Колонки Лиды!L:N остались нетронутыми при частичном сбое и восстановлении сверки");
}

// ============================================================================
// БЛОК 10: ПРОВЕРКА setupSheet() НА СОХРАНЕНИЕ ДАННЫХ ЛИСТА «ЛИДЫ»
// ============================================================================
console.log("\n--- БЛОК 10: ПРОВЕРКА setupSheet() НА СОХРАНЕНИЕ ДАННЫХ ---");

{
  const rowsCountBefore = leadsSheet.getLastRow();
  assert(rowsCountBefore > 1, "В листе Лиды есть существующие тестовые строки");

  // Запуск повторного setupSheet()
  gas.setupSheet();

  const rowsCountAfter = leadsSheet.getLastRow();
  assert(rowsCountBefore === rowsCountAfter, "Повторный setupSheet() не удалил ни одной строки из Лиды");
  assert(mockSs.getSheetByName("_Тех_FSM") !== null, "Лист _Тех_FSM присутствует");
  assert(mockSs.getSheetByName("_Тех_FSM").isHidden === true, "Лист _Тех_FSM скрыт");
}

console.log("\n================================================================================");
console.log(`ИТОГИ ТЕСТИРОВАНИЯ: УСПЕШНО ${passed} ИЗ ${passed + failed}`);
console.log("================================================================================\n");

if (failed > 0) {
  process.exit(1);
}
