// Permanent Unit & Lifecycle Test Suite for Client-Side Lead ID & sessionStorage Safety
// Targets actual production code in src/services/quizLeadSession.js (used by src/components/Quiz.jsx)
// ZERO network calls, ZERO external dependencies.

import {
  PENDING_LEAD_STORAGE_KEY,
  VALID_CLIENT_LEAD_ID_REGEX,
  generateSecureLeadId,
  createFreshDistinctLeadId,
  normalizeQuizPhoneToE164,
  buildLeadPayloadFingerprint,
  getSafeSessionStorage,
  readStoredLeadSession,
  writeStoredLeadSession,
  clearStoredLeadSession,
  markLeadIdTerminallyCompleted,
  getCompletedTerminalIdsCount,
  isConfirmedTerminalDelivery,
  createQuizSessionController,
} from '../src/services/quizLeadSession.js';

let totalTests = 0;
let passedTests = 0;
const failedTests = [];

function assert(condition, label) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✅ [PASS] ${label}`);
  } else {
    failedTests.push(label);
    console.error(`  ❌ [FAIL] ${label}`);
    process.exitCode = 1;
  }
}

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, val) {
      store.set(key, String(val));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    _dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

function installWindowWithStorage(storageImpl) {
  globalThis.window = { sessionStorage: storageImpl };
}

function installWindowWithThrowingSessionStorageGetter() {
  const win = {};
  Object.defineProperty(win, 'sessionStorage', {
    configurable: true,
    get() {
      throw new Error('SecurityError: sessionStorage access denied');
    },
  });
  globalThis.window = win;
}

const SAMPLE_FORM = {
  breakdown: 'Не морозит / слабо холодит',
  brand: 'Bosch',
  district: 'САО (Северный)',
  metro: 'Сокол',
  urgency: 'Срочно (в течение 45–90 минут)',
  name: 'Алексей Тест',
  phone: '+7 (999) 111-22-33',
  company_website: '',
};

async function runAll() {
  console.log('====================================================================================');
  console.log('ТЕСТЫ КЛИЕНТСКОЙ ЛОГИКИ LEAD_ID, ДВОЙНОГО SUBMIT И SESSIONSTORAGE (quizLeadSession)');
  console.log('====================================================================================');

  // --------------------------------------------------------------------------
  // БЛОК 1: Нормализация телефона E.164
  // --------------------------------------------------------------------------
  console.log('\n--- БЛОК 1: Нормализация телефона (normalizeQuizPhoneToE164) ---');
  assert(normalizeQuizPhoneToE164('+7 (999) 111-22-33') === '+79991112233', 'Форматированный +7 (999) 111-22-33 -> +79991112233');
  assert(normalizeQuizPhoneToE164('8 (999) 111-22-33') === '+79991112233', 'Номер через 8 -> +79991112233');
  assert(normalizeQuizPhoneToE164('9991112233') === '+79991112233', '10 цифр без кода страны -> +79991112233');
  assert(normalizeQuizPhoneToE164('+79991112233') === '+79991112233', 'Уже валидный E.164 -> без искажений');
  assert(normalizeQuizPhoneToE164('+375291234567') === '+375291234567', 'Международный E.164 -> без искажений');
  assert(normalizeQuizPhoneToE164('899911122') === '', 'Короткий номер (9 цифр) отклоняется');
  assert(normalizeQuizPhoneToE164('+0123456789') === '', 'Номер с +0 отклоняется');
  assert(normalizeQuizPhoneToE164('=SUM(A1:A2)') === '', 'Формула отклоняется');
  assert(normalizeQuizPhoneToE164('') === '', 'Пустая строка отклоняется');

  // --------------------------------------------------------------------------
  // БЛОК 2: buildLeadPayloadFingerprint и generateSecureLeadId / createFreshDistinctLeadId
  // --------------------------------------------------------------------------
  console.log('\n--- БЛОК 2: Отпечаток payload (buildLeadPayloadFingerprint) и генерация ID ---');
  const fpBase = buildLeadPayloadFingerprint(SAMPLE_FORM);
  const fpSameNormalized = buildLeadPayloadFingerprint({
    ...SAMPLE_FORM,
    phone: '89991112233',
    metro: '  м. Сокол  ',
    name: '  Алексей Тест ',
  });
  const fpSameMetroWord = buildLeadPayloadFingerprint({
    ...SAMPLE_FORM,
    metro: 'метро Сокол',
  });
  assert(fpBase === fpSameNormalized, 'Эквивалентные форматы телефона, пробелы и префикс "м." дают идентичный fingerprint');
  assert(fpBase === fpSameMetroWord, 'Префикс "метро " нормализуется идентично "м." и без префикса');

  for (const [field, newValue] of [
    ['breakdown', 'Течёт вода (внутри или под ним)'],
    ['brand', 'Liebherr'],
    ['district', 'ЦАО (Центральный)'],
    ['metro', 'Аэропорт'],
    ['urgency', 'В ближайшие выходные'],
    ['name', 'Алексей Другой'],
    ['phone', '+7 (999) 111-22-34'],
  ]) {
    const fpChanged = buildLeadPayloadFingerprint({ ...SAMPLE_FORM, [field]: newValue });
    assert(fpChanged !== fpBase, `Изменение поля "${field}" изменяет payload fingerprint`);
  }

  const idA = generateSecureLeadId();
  const idB = createFreshDistinctLeadId(idA);
  assert(VALID_CLIENT_LEAD_ID_REGEX.test(idA), `generateSecureLeadId возвращает валидный формат (${idA})`);
  assert(VALID_CLIENT_LEAD_ID_REGEX.test(idB) && idB !== idA, 'createFreshDistinctLeadId создаёт новый отличный ID');

  // --------------------------------------------------------------------------
  // БЛОК 3: Отказоустойчивость sessionStorage (все 5 проверок)
  // --------------------------------------------------------------------------
  console.log('\n--- БЛОК 3: Надёжность sessionStorage и блокировка POST при ошибке хранения ---');

  // 3.1 Геттер window.sessionStorage выбрасывает SecurityError
  installWindowWithThrowingSessionStorageGetter();
  assert(getSafeSessionStorage() === null, 'Исключение при доступе к window.sessionStorage безопасно перехватывается');
  assert(readStoredLeadSession() === null, 'readStoredLeadSession возвращает null при недоступном sessionStorage');
  assert(writeStoredLeadSession({ test: 1 }) === false, 'writeStoredLeadSession возвращает false при недоступном sessionStorage');
  assert(clearStoredLeadSession() === false, 'clearStoredLeadSession возвращает false при недоступном sessionStorage');

  let postCountWhenUnavailable = 0;
  const ctrlNoStorage = createQuizSessionController({
    onQuizSubmit: async () => {
      postCountWhenUnavailable++;
      return { success: true, deliveryStatus: 'CONFIRMED_FULL' };
    },
  });
  ctrlNoStorage.setStep(5);
  ctrlNoStorage.updateFormData(SAMPLE_FORM);
  const resNoStorage = await ctrlNoStorage.submit();
  assert(resNoStorage.blocked === true && resNoStorage.reason === 'STORAGE_UNAVAILABLE', 'При недоступном sessionStorage submit возвращает STORAGE_UNAVAILABLE');
  assert(postCountWhenUnavailable === 0, 'КРИТИЧНО: При недоступном sessionStorage POST не отправляется');
  assert(ctrlNoStorage.getState().submitFeedback?.type === 'error', 'Пользователю показывается понятное сообщение об ошибке (не ложный успех)');

  // 3.2 setItem выбрасывает QuotaExceededError
  const throwingSetStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => {},
  };
  installWindowWithStorage(throwingSetStorage);
  assert(writeStoredLeadSession({ test: 1 }) === false, 'writeStoredLeadSession возвращает false при исключении setItem');

  let postCountWhenSetThrows = 0;
  const ctrlSetThrows = createQuizSessionController({
    onQuizSubmit: async () => {
      postCountWhenSetThrows++;
      return { success: true, deliveryStatus: 'CONFIRMED_FULL' };
    },
  });
  ctrlSetThrows.setStep(5);
  ctrlSetThrows.updateFormData(SAMPLE_FORM);
  const resSetThrows = await ctrlSetThrows.submit();
  assert(resSetThrows.blocked === true && resSetThrows.reason === 'STORAGE_UNAVAILABLE', 'При исключении setItem submit блокируется до отправки');
  assert(postCountWhenSetThrows === 0, 'КРИТИЧНО: При ошибке setItem POST не отправляется');

  // 3.3 getItem выбрасывает SecurityError
  const throwingGetStorage = {
    getItem: () => { throw new Error('SecurityError on getItem'); },
    setItem: () => {},
    removeItem: () => {},
  };
  installWindowWithStorage(throwingGetStorage);
  assert(readStoredLeadSession() === null, 'readStoredLeadSession безопасно возвращает null при исключении getItem');

  // 3.4 removeItem выбрасывает исключение
  const throwingRemoveStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => { throw new Error('SecurityError on removeItem'); },
  };
  installWindowWithStorage(throwingRemoveStorage);
  assert(clearStoredLeadSession() === false, 'clearStoredLeadSession безопасно возвращает false при исключении removeItem');

  // 3.5 Рабочее хранилище корректно записывает и восстанавливает связку
  const okStorage = createMemoryStorage();
  installWindowWithStorage(okStorage);
  const sampleBinding = { leadId: idA, fingerprint: fpBase };
  assert(
    writeStoredLeadSession({ submittedBinding: sampleBinding, draft: { step: 5, formData: SAMPLE_FORM, isRetryLocked: false } }) === true,
    'writeStoredLeadSession возвращает true при успешной записи'
  );
  const restoredDirect = readStoredLeadSession();
  assert(
    restoredDirect?.submittedBinding?.leadId === idA && restoredDirect?.submittedBinding?.fingerprint === fpBase && restoredDirect?.draft?.step === 5,
    'readStoredLeadSession точно восстанавливает связку { leadId, fingerprint } и черновик'
  );
  assert(clearStoredLeadSession() === true && readStoredLeadSession() === null, 'clearStoredLeadSession возвращает true и очищает запись');

  // --------------------------------------------------------------------------
  // БЛОК 4: Двойной submit -> строго 1 POST
  // --------------------------------------------------------------------------
  console.log('\n--- БЛОК 4: Синхронная защита от двойного submit ---');
  const memDouble = createMemoryStorage();
  installWindowWithStorage(memDouble);
  const sentDouble = [];
  const ctrlDouble = createQuizSessionController({
    onQuizSubmit: async (sub) => {
      sentDouble.push(sub);
      await new Promise((r) => setTimeout(r, 40));
      return { success: false, status: 502, error: 'GATEWAY_NETWORK_ERROR', retryAllowed: true };
    },
  });
  ctrlDouble.setStep(5);
  ctrlDouble.updateFormData(SAMPLE_FORM);

  const [rDouble1, rDouble2] = await Promise.all([ctrlDouble.submit(), ctrlDouble.submit()]);
  assert(sentDouble.length === 1, `Двойной параллельный submit отправил ровно ${sentDouble.length} POST`);
  assert(rDouble1.blocked === false && rDouble2.blocked === true && rDouble2.reason === 'ALREADY_SUBMITTING', 'Второй вызов синхронно отклонён как ALREADY_SUBMITTING');

  // --------------------------------------------------------------------------
  // БЛОК 5: Идентичный payload -> прежний ID, изменённый -> новый ID, возврат -> прежний ID, F5
  // --------------------------------------------------------------------------
  console.log('\n--- БЛОК 5: Повтор, смена данных, возврат к исходным данным и восстановление после F5 ---');
  const memLifecycle = createMemoryStorage();
  installWindowWithStorage(memLifecycle);
  const sentLifecycle = [];

  const mock502 = async (sub) => {
    sentLifecycle.push(sub);
    return { success: false, status: 502, error: 'GATEWAY_NETWORK_ERROR', retryAllowed: true };
  };

  // Попытка 1 -> ошибка 502
  const ctrl1 = createQuizSessionController({ onQuizSubmit: mock502 });
  ctrl1.setStep(5);
  ctrl1.updateFormData(SAMPLE_FORM);
  await ctrl1.submit();
  const idAttempt1 = sentLifecycle[0].id;
  assert(VALID_CLIENT_LEAD_ID_REGEX.test(idAttempt1), `Попытка 1 получила валидный ID (${idAttempt1})`);

  // Повтор идентичного payload без перезагрузки -> прежний ID
  await ctrl1.submit();
  assert(sentLifecycle[1].id === idAttempt1, 'Повтор идентичного payload переиспользовал прежний leadId');

  // Изменение поля (без отправки) -> новый ID; возврат к исходному payload -> прежний ID!
  const afterEdit = ctrl1.updateFormData({ name: 'Алексей ВременнаяПравка' });
  assert(afterEdit.leadId !== idAttempt1, 'Изменение имени немедленно переключило активный leadId на новый');
  const afterRevert = ctrl1.updateFormData({ name: SAMPLE_FORM.name });
  assert(afterRevert.leadId === idAttempt1, 'Возврат к первоначальному нетерминальному payload восстановил прежний leadId');

  // Симуляция F5 (новый инстанс контроллера поверх того же sessionStorage)
  const ctrlAfterF5 = createQuizSessionController({ onQuizSubmit: mock502 });
  assert(
    ctrlAfterF5.getState().step === 5 &&
      ctrlAfterF5.getState().formData.name === SAMPLE_FORM.name &&
      ctrlAfterF5.getState().leadId === idAttempt1,
    'После F5 восстановлены шаг 5, данные формы и прежний leadId'
  );

  // Повтор идентичного payload после F5 -> прежний ID
  await ctrlAfterF5.submit();
  assert(sentLifecycle[2].id === idAttempt1, 'После F5 повтор идентичного payload отправил прежний leadId');

  // Изменение данных после F5 и отправка -> НОВЫЙ ID
  ctrlAfterF5.updateFormData({ phone: '+7 (999) 111-22-99' });
  await ctrlAfterF5.submit();
  const idChangedAfterF5 = sentLifecycle[3].id;
  assert(
    VALID_CLIENT_LEAD_ID_REGEX.test(idChangedAfterF5) && idChangedAfterF5 !== idAttempt1,
    `После F5 изменение телефона сгенерировало НОВЫЙ leadId (${idChangedAfterF5} !== ${idAttempt1})`
  );

  // --------------------------------------------------------------------------
  // БЛОК 6: Терминальные статусы (CONFIRMED_FULL, ALREADY_COMMITTED, CONFIRMED_SHEETS_ONLY + SAVED_TG_SKIPPED)
  // --------------------------------------------------------------------------
  console.log('\n--- БЛОК 6: Терминальные статусы и уточнённая проверка CONFIRMED_SHEETS_ONLY ---');
  for (const termCase of [
    { label: 'CONFIRMED_FULL', response: { deliveryStatus: 'CONFIRMED_FULL' } },
    { label: 'ALREADY_COMMITTED', response: { deliveryStatus: 'ALREADY_COMMITTED' } },
    {
      label: 'CONFIRMED_SHEETS_ONLY + SAVED_TG_SKIPPED',
      response: {
        deliveryStatus: 'CONFIRMED_SHEETS_ONLY',
        channels: { sheets: { sent: true, fsmConfirmed: true, fsmState: 'SAVED_TG_SKIPPED' } },
      },
    },
  ]) {
    const memTerm = createMemoryStorage();
    installWindowWithStorage(memTerm);
    const sentTerm = [];

    const ctrlTerm = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentTerm.push(sub);
        return { success: true, ...termCase.response, leadId: sub.id };
      },
    });
    ctrlTerm.setStep(5);
    ctrlTerm.updateFormData(SAMPLE_FORM);
    await ctrlTerm.submit();

    assert(
      memTerm.getItem(PENDING_LEAD_STORAGE_KEY) === null,
      `${termCase.label}: связка в sessionStorage очищена`
    );

    // Симуляция закрытия SuccessModal (новый контроллер -> новая заявка с теми же полями -> НОВЫЙ ID)
    const ctrlNextAfterModal = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentTerm.push(sub);
        return { success: true, deliveryStatus: 'CONFIRMED_FULL', leadId: sub.id };
      },
    });
    assert(ctrlNextAfterModal.getState().step === 1, `${termCase.label}: новый контроллер после закрытия модалки стартует с Шага 1`);
    ctrlNextAfterModal.setStep(5);
    ctrlNextAfterModal.updateFormData(SAMPLE_FORM);
    await ctrlNextAfterModal.submit();
    assert(
      sentTerm[1].id !== sentTerm[0].id,
      `${termCase.label}: новая заявка после подтверждённого успеха получила НОВЫЙ leadId`
    );
  }

  // Прямые unit-проверки isConfirmedTerminalDelivery() для строгого fsmConfirmed === true
  assert(
    isConfirmedTerminalDelivery({
      success: true,
      deliveryStatus: 'CONFIRMED_SHEETS_ONLY',
      channels: { sheets: { sent: true, fsmConfirmed: true, fsmState: 'SAVED_TG_SKIPPED' } },
    }) === true,
    'isConfirmedTerminalDelivery: fsmConfirmed === true и fsmState === SAVED_TG_SKIPPED -> терминальный'
  );
  assert(
    isConfirmedTerminalDelivery({
      success: true,
      deliveryStatus: 'CONFIRMED_SHEETS_ONLY',
      channels: { sheets: { sent: true, fsmConfirmed: false, fsmState: 'SAVED_TG_SKIPPED' } },
    }) === false,
    'isConfirmedTerminalDelivery: fsmConfirmed === false при SAVED_TG_SKIPPED -> НЕ терминальный'
  );
  assert(
    isConfirmedTerminalDelivery({
      success: true,
      deliveryStatus: 'CONFIRMED_SHEETS_ONLY',
      channels: { sheets: { sent: true, fsmConfirmed: undefined, fsmState: 'SAVED_TG_SKIPPED' } },
    }) === false,
    'isConfirmedTerminalDelivery: fsmConfirmed === undefined при SAVED_TG_SKIPPED -> НЕ терминальный'
  );
  assert(
    isConfirmedTerminalDelivery({
      success: true,
      deliveryStatus: 'CONFIRMED_SHEETS_ONLY',
      channels: { sheets: { sent: true, fsmState: 'SAVED_TG_SKIPPED' } },
    }) === false,
    'isConfirmedTerminalDelivery: поле fsmConfirmed отсутствует при SAVED_TG_SKIPPED -> НЕ терминальный'
  );

  // CONFIRMED_SHEETS_ONLY БЕЗ подтверждённого SAVED_TG_SKIPPED (fsmConfirmed !== true, CLAIMED или отсутствие channels) -> связка СОХРАНЯЕТСЯ!
  for (const unconfirmedSheetsCase of [
    {
      label: 'CONFIRMED_SHEETS_ONLY (fsmState=SAVED_TG_SKIPPED, fsmConfirmed=false)',
      response: {
        deliveryStatus: 'CONFIRMED_SHEETS_ONLY',
        channels: { sheets: { sent: true, fsmConfirmed: false, fsmState: 'SAVED_TG_SKIPPED' } },
      },
    },
    {
      label: 'CONFIRMED_SHEETS_ONLY (fsmState=SAVED_TG_SKIPPED, fsmConfirmed=undefined)',
      response: {
        deliveryStatus: 'CONFIRMED_SHEETS_ONLY',
        channels: { sheets: { sent: true, fsmConfirmed: undefined, fsmState: 'SAVED_TG_SKIPPED' } },
      },
    },
    {
      label: 'CONFIRMED_SHEETS_ONLY (fsmState=SAVED_TG_SKIPPED, fsmConfirmed отсутствует)',
      response: {
        deliveryStatus: 'CONFIRMED_SHEETS_ONLY',
        channels: { sheets: { sent: true, fsmState: 'SAVED_TG_SKIPPED' } },
      },
    },
    {
      label: 'CONFIRMED_SHEETS_ONLY (fsmState=CLAIMED, fsmConfirmed=false)',
      response: {
        deliveryStatus: 'CONFIRMED_SHEETS_ONLY',
        channels: { sheets: { sent: true, fsmConfirmed: false, fsmState: 'CLAIMED' } },
      },
    },
    {
      label: 'CONFIRMED_SHEETS_ONLY (channels отсутствует)',
      response: { deliveryStatus: 'CONFIRMED_SHEETS_ONLY' },
    },
  ]) {
    const memUnconf = createMemoryStorage();
    installWindowWithStorage(memUnconf);
    const sentUnconf = [];

    const ctrlUnconf = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentUnconf.push(sub);
        return { success: true, ...unconfirmedSheetsCase.response, leadId: sub.id };
      },
    });
    ctrlUnconf.setStep(5);
    ctrlUnconf.updateFormData(SAMPLE_FORM);
    await ctrlUnconf.submit();

    const storedUnconf = readStoredLeadSession();
    assert(
      storedUnconf?.submittedBinding?.leadId === sentUnconf[0].id && storedUnconf?.draft === null,
      `${unconfirmedSheetsCase.label}: связка { leadId, fingerprint } СОХРАНЕНА в sessionStorage`
    );
  }

  // --------------------------------------------------------------------------
  // БЛОК 7: Неоднозначные статусы (TG_UNKNOWN, TG_FAILED, FSM_PENDING)
  // --------------------------------------------------------------------------
  console.log('\n--- БЛОК 7: Неоднозначные статусы доставки (связка сохраняется, защита от дубля) ---');
  for (const ambigStatus of ['CONFIRMED_SHEETS_TG_UNKNOWN', 'CONFIRMED_SHEETS_TG_FAILED', 'CONFIRMED_SHEETS_FSM_PENDING']) {
    const memAmbig = createMemoryStorage();
    installWindowWithStorage(memAmbig);
    const sentAmbig = [];

    const ctrlAmbig = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentAmbig.push(sub);
        return { success: true, deliveryStatus: ambigStatus, leadId: sub.id };
      },
    });
    ctrlAmbig.setStep(5);
    ctrlAmbig.updateFormData(SAMPLE_FORM);
    await ctrlAmbig.submit();
    const idAmbig = sentAmbig[0].id;

    const storedAfterAmbig = readStoredLeadSession();
    assert(
      storedAfterAmbig?.submittedBinding?.leadId === idAmbig && storedAfterAmbig?.draft === null,
      `${ambigStatus}: визуальный draft очищен, но связка { leadId, fingerprint } СОХРАНЕНА`
    );

    // Симуляция закрытия SuccessModal (новый контроллер)
    const ctrlAfterAmbigModal = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentAmbig.push(sub);
        return { success: false, status: 409, error: 'REPAIR_REQUIRED', retryAllowed: false };
      },
    });
    assert(ctrlAfterAmbigModal.getState().step === 1, `${ambigStatus}: после закрытия модалки квиз визуально на Шаге 1`);

    // Если клиент вводит те же самые данные -> уходит ПРЕЖНИЙ leadId (сервер блокирует дубль через 409 REPAIR_REQUIRED)
    ctrlAfterAmbigModal.setStep(5);
    ctrlAfterAmbigModal.updateFormData(SAMPLE_FORM);
    await ctrlAfterAmbigModal.submit();
    assert(
      sentAmbig[1].id === idAmbig,
      `${ambigStatus}: повторный ввод идентичных данных переиспользовал прежний leadId для защиты от дубля`
    );

    // Если клиент вводит ДРУГИЕ данные -> генерируется НОВЫЙ leadId
    const ctrlNewDataAfterAmbig = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentAmbig.push(sub);
        return { success: true, deliveryStatus: 'CONFIRMED_FULL', leadId: sub.id };
      },
    });
    ctrlNewDataAfterAmbig.setStep(5);
    ctrlNewDataAfterAmbig.updateFormData({ ...SAMPLE_FORM, name: 'Другой Клиент' });
    await ctrlNewDataAfterAmbig.submit();
    assert(
      sentAmbig[2].id !== idAmbig,
      `${ambigStatus}: ввод других данных получил НОВЫЙ leadId`
    );
  }

  // --------------------------------------------------------------------------
  // БЛОК 8: Защита при ошибке removeItem() после подтверждённой заявки
  // (removeItem -> ошибка, getItem -> возвращает старое подтверждённое значение)
  // --------------------------------------------------------------------------
  console.log('\n--- БЛОК 8: Защита после ошибки clearStoredLeadSession() (removeItem throws, getItem returns stale) ---');
  {
    const rawMap = new Map();
    let failWritesDuringCleanup = false;
    const flakyRemoveStorage = {
      getItem(k) {
        return rawMap.has(k) ? rawMap.get(k) : null;
      },
      setItem(k, v) {
        if (failWritesDuringCleanup) {
          throw new Error('Transient storage error during post-confirm cleanup');
        }
        rawMap.set(k, String(v));
      },
      removeItem() {
        throw new Error('SecurityError: removeItem blocked');
      },
    };
    installWindowWithStorage(flakyRemoveStorage);

    const sentFlaky = [];
    const ctrlConfirm1 = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentFlaky.push(sub);
        // Во время обработки подтверждённого ответа блокируем и removeItem, и fallback setItem,
        // чтобы в rawMap гарантированно осталась старая строка со старым leadId и черновиком шага 5!
        failWritesDuringCleanup = true;
        return { success: true, deliveryStatus: 'CONFIRMED_FULL', leadId: sub.id };
      },
    });
    ctrlConfirm1.setStep(5);
    ctrlConfirm1.updateFormData(SAMPLE_FORM);
    await ctrlConfirm1.submit();
    failWritesDuringCleanup = false;

    const confirmedOldId = sentFlaky[0].id;
    const rawStillInStorage = JSON.parse(rawMap.get(PENDING_LEAD_STORAGE_KEY));
    assert(
      rawStillInStorage?.submittedBinding?.leadId === confirmedOldId && rawStillInStorage?.draft?.step === 5,
      'Предусловие теста: из-за сбоя removeItem в sessionStorage физически осталась старая запись Шага 5'
    );

    // Симуляция закрытия SuccessModal и перемонтирования компонента Quiz
    const ctrlRemounted = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentFlaky.push(sub);
        return { success: true, deliveryStatus: 'CONFIRMED_FULL', leadId: sub.id };
      },
    });
    const remountState = ctrlRemounted.getState();
    assert(
      remountState.step === 1 &&
        remountState.formData.name === '' &&
        remountState.submittedBinding === null &&
        remountState.leadId !== confirmedOldId,
      'Подтверждённый ID и старый черновик НЕ восстановились после ошибки removeItem (чистый Шаг 1 и новый ID)'
    );

    // Отправка новой полностью идентичной заявки -> получает НОВЫЙ leadId!
    ctrlRemounted.setStep(5);
    ctrlRemounted.updateFormData(SAMPLE_FORM);
    await ctrlRemounted.submit();
    const secondIdenticalId = sentFlaky[1].id;
    assert(
      VALID_CLIENT_LEAD_ID_REGEX.test(secondIdenticalId) && secondIdenticalId !== confirmedOldId,
      `Новая идентичная заявка после сбоя removeItem получила НОВЫЙ leadId (${secondIdenticalId} !== ${confirmedOldId})`
    );

    // Проверка ограничения размера памяти (FIFO <= 32 элементов, без бесконечного роста)
    for (let i = 0; i < 50; i++) {
      markLeadIdTerminallyCompleted(generateSecureLeadId());
    }
    assert(
      getCompletedTerminalIdsCount() <= 32,
      `Вспомогательный реестр завершённых ID ограничен сверху (размер=${getCompletedTerminalIdsCount()} <= 32)`
    );
  }

  // --------------------------------------------------------------------------
  // БЛОК 9: Блокировка retryAllowed: false, statusDetail: REPAIR_REQUIRED и неоднозначный 502
  // --------------------------------------------------------------------------
  console.log('\n--- БЛОК 9: statusDetail=REPAIR_REQUIRED, retryAllowed=true и неоднозначный 502 ---');

  // 9.1 statusDetail: 'REPAIR_REQUIRED' (например, PARTIAL_WRITE_UNVERIFIED) блокирует повтор
  {
    const memStatusDetail = createMemoryStorage();
    installWindowWithStorage(memStatusDetail);
    let postCalls = 0;
    const ctrlDetail = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        postCalls++;
        return {
          success: false,
          status: 409,
          error: 'PARTIAL_WRITE_UNVERIFIED',
          statusDetail: 'REPAIR_REQUIRED',
          retryAllowed: false,
          leadId: sub.id,
          message: 'Строка присутствует в Лиды без FSM-записи. Требуется ручная сверка.',
        };
      },
    });
    ctrlDetail.setStep(5);
    ctrlDetail.updateFormData(SAMPLE_FORM);
    await ctrlDetail.submit();

    assert(
      ctrlDetail.getState().isRetryLocked === true &&
        ctrlDetail.getState().submitFeedback?.type === 'repair_required',
      'statusDetail === "REPAIR_REQUIRED" выставляет isRetryLocked=true и тип repair_required'
    );
    const secondAttempt = await ctrlDetail.submit();
    assert(
      secondAttempt.blocked === true && secondAttempt.reason === 'RETRY_LOCKED' && postCalls === 1,
      'Повторная отправка при statusDetail === "REPAIR_REQUIRED" заблокирована (POST не отправляется)'
    );
  }

  // 9.2 Неоднозначный HTTP 502 с retryAllowed: false блокирует повтор, НЕ называет ошибку конфликтом ID и сохраняет связку
  {
    const memAmbig502 = createMemoryStorage();
    installWindowWithStorage(memAmbig502);
    const sentAmbig502 = [];
    const ctrlAmbig502 = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentAmbig502.push(sub);
        return {
          success: false,
          status: 502,
          error: 'UNEXPECTED_GATEWAY_RESPONSE',
          statusDetail: 'AMBIGUOUS_PHASE1_RESPONSE',
          retryAllowed: false,
          leadId: sub.id,
          message: 'Получен неоднозначный ответ от шлюза реестра заявок.',
        };
      },
    });
    ctrlAmbig502.setStep(5);
    ctrlAmbig502.updateFormData(SAMPLE_FORM);
    await ctrlAmbig502.submit();

    const st502 = ctrlAmbig502.getState();
    const stored502 = readStoredLeadSession();
    assert(st502.isRetryLocked === true, 'Неоднозначный 502 (retryAllowed: false) выставляет isRetryLocked=true');
    assert(
      !st502.submitFeedback.title.includes('с тем же ID'),
      `Неоднозначный 502 имеет честный заголовок без "конфликта ID" ("${st502.submitFeedback.title}")`
    );
    assert(
      stored502?.submittedBinding?.leadId === sentAmbig502[0].id && stored502?.draft?.isRetryLocked === true,
      'Неоднозначный 502 сохраняет связку { leadId, fingerprint } и флаг блокировки в sessionStorage'
    );
    const retry502Locked = await ctrlAmbig502.submit();
    assert(retry502Locked.blocked === true && sentAmbig502.length === 1, 'Кнопка/повтор заблокированы при retryAllowed: false');
  }

  // 9.3 Обычный HTTP 502 с retryAllowed: true НЕ блокирует форму и сохраняет безопасный повтор с тем же ID
  {
    const memRetryOk = createMemoryStorage();
    installWindowWithStorage(memRetryOk);
    const sentRetryOk = [];
    const ctrlRetryOk = createQuizSessionController({
      onQuizSubmit: async (sub) => {
        sentRetryOk.push(sub);
        return {
          success: false,
          status: 502,
          error: 'GATEWAY_NETWORK_ERROR',
          retryAllowed: true,
          leadId: sub.id,
          message: 'Таймаут соединения со шлюзом.',
        };
      },
    });
    ctrlRetryOk.setStep(5);
    ctrlRetryOk.updateFormData(SAMPLE_FORM);
    await ctrlRetryOk.submit();
    assert(ctrlRetryOk.getState().isRetryLocked === false, 'При retryAllowed: true форма НЕ блокируется (isRetryLocked=false)');

    await ctrlRetryOk.submit();
    assert(
      sentRetryOk.length === 2 && sentRetryOk[1].id === sentRetryOk[0].id,
      'При retryAllowed: true безопасный повтор доступен и использует прежний leadId и fingerprint'
    );
  }

  console.log('\n====================================================================================');
  console.log(`ИТОГИ ТЕСТОВ QUIZ LEAD_ID: ПРОЙДЕНО ${passedTests} ИЗ ${totalTests}`);
  console.log('====================================================================================');

  if (failedTests.length > 0) {
    console.error('Упавшие проверки:', failedTests);
    process.exit(1);
  }
}

runAll().catch((err) => {
  console.error('Fatal error in test_quiz_lead_id:', err);
  process.exit(1);
});
