// Dedicated Test Runner for Timeout and Duplicate Protection Scenarios
// Tests send-lead.mjs behavior against proposed timeouts:
// SHEETS: 8000ms, TG: 5000ms, CONFIRM: 8000ms

import handler from '../netlify/functions/send-lead.mjs';

let totalTests = 0;
let passedTests = 0;
const failures = [];

function assert(condition, message) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✅ [PASS] ${message}`);
  } else {
    failures.push(message);
    console.error(`  ❌ [FAIL] ${message}`);
  }
}

const BASE_ENV = {
  GOOGLE_SHEETS_WEBHOOK_URL: 'https://script.google.local/macros/s/test/exec',
  HMAC_SECRET: 'TEST_HMAC_SECRET_PROPOSED_TIMEOUTS_V23',
  TELEGRAM_BOT_TOKEN: '123456:TEST_BOT_TOKEN',
  TELEGRAM_CHAT_ID: '-1001234567890',
  SHEETS_FETCH_TIMEOUT_MS: '8000',
  TELEGRAM_FETCH_TIMEOUT_MS: '5000',
  CONFIRM_FETCH_TIMEOUT_MS: '8000'
};
Object.assign(process.env, BASE_ENV);

function createMockRequest(leadId, phone = '+79991112233') {
  return new Request('https://moskholod-service.netlify.app/api/send-lead', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      leadId: leadId,
      name: 'Тестовый Клиент',
      phone: phone,
      brand: 'Liebherr',
      breakdown: 'Не морозит',
      district: 'ЦАО',
      urgency: 'Срочно',
      estimatedPrice: 'от 1 500 ₽',
      discount: '10%'
    })
  });
}

async function runAll() {
  console.log('================================================================');
  console.log('ТЕСТИРОВАНИЕ СЦЕНАРИЕВ ТАЙМАУТОВ И ЗАЩИТЫ ОТ ПОВТОРОВ В TELEGRAM');
  console.log('Конфигурация: SHEETS=8000ms, TG=5000ms, CONFIRM=8000ms');
  console.log('================================================================\n');

  // --------------------------------------------------------------------------
  // ТЕСТ 1: Успешный confirm_tg с задержкой ответа GAS 3,5 секунды (3500 мс)
  // --------------------------------------------------------------------------
  console.log('--- ТЕСТ 1: confirm_tg с задержкой 3500 мс ---');
  {
    let tgCallCount = 0;
    const testLeadId = 'REQ-T1-DELAY3500-000011112222';

    globalThis.fetch = async (url, opts) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr.includes('api.telegram.org')) {
        tgCallCount++;
        return new Response(JSON.stringify({ ok: true, result: { message_id: 888111 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (urlStr.includes('script.google.local')) {
        const body = JSON.parse(opts.body);
        if (body.action === 'record_and_claim_lead') {
          return new Response(JSON.stringify({
            ok: true,
            action: 'record_and_claim_lead',
            status: 'RECORDED',
            leadId: testLeadId,
            fsmState: 'CLAIMED',
            statusToken: 'tok-t1'
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (body.action === 'confirm_tg') {
          // Эмулируем задержку 3500 мс в GAS
          await new Promise(r => setTimeout(r, 3500));
          return new Response(JSON.stringify({
            ok: true,
            action: 'confirm_tg',
            status: 'CONFIRMED',
            leadId: testLeadId,
            fsmState: 'COMMITTED',
            deliveryStatusO: '✅ Доставлено'
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
      }
      return new Response('Not Found', { status: 404 });
    };

    const req = createMockRequest(testLeadId);
    const res = await handler(req, { env: BASE_ENV });
    const json = await res.json();

    assert(res.status === 200, 'HTTP 200 OK при задержке confirm_tg 3500 мс');
    assert(json.deliveryStatus === 'CONFIRMED_FULL', 'deliveryStatus === CONFIRMED_FULL (не сорвалось по таймауту)');
    assert(json.channels.sheets.fsmConfirmed === true, 'fsmConfirmed === true');
    assert(json.channels.sheets.fsmState === 'COMMITTED', 'fsmState === COMMITTED');
    assert(tgCallCount === 1, 'Ровно 1 отправка в Telegram');
    process.env.CONFIRM_FETCH_TIMEOUT_MS = '8000';
  }

  // --------------------------------------------------------------------------
  // ТЕСТ 2: Таймаут confirm_tg (GAS превысил 8000 мс)
  // --------------------------------------------------------------------------
  console.log('\n--- ТЕСТ 2: Превышение таймаута confirm_tg ---');
  {
    let tgCallCount = 0;
    const testLeadId = 'REQ-T2-CONFIRMTO-000011112222';

    process.env.CONFIRM_FETCH_TIMEOUT_MS = '200';

    globalThis.fetch = async (url, opts) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr.includes('api.telegram.org')) {
        tgCallCount++;
        return new Response(JSON.stringify({ ok: true, result: { message_id: 888222 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (urlStr.includes('script.google.local')) {
        const body = JSON.parse(opts.body);
        if (body.action === 'record_and_claim_lead') {
          return new Response(JSON.stringify({
            ok: true,
            action: 'record_and_claim_lead',
            status: 'RECORDED',
            leadId: testLeadId,
            fsmState: 'CLAIMED'
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (body.action === 'confirm_tg') {
          // Задержка больше таймаута с поддержкой signal
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              resolve(new Response(JSON.stringify({ ok: true, fsmState: 'COMMITTED' }), { status: 200 }));
            }, 1000);
            if (opts.signal) {
              opts.signal.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(new DOMException('The operation was aborted due to timeout', 'AbortError'));
              });
            }
          });
        }
      }
      return new Response('Not Found', { status: 404 });
    };

    const req = createMockRequest(testLeadId);
    const res = await handler(req, { env: BASE_ENV });
    const json = await res.json();

    assert(res.status === 200, 'HTTP 200 при таймауте confirm_tg (заявка уже в Лиды)');
    assert(json.deliveryStatus === 'CONFIRMED_SHEETS_FSM_PENDING', 'deliveryStatus === CONFIRMED_SHEETS_FSM_PENDING');
    assert(json.channels.sheets.fsmConfirmed === false, 'fsmConfirmed === false (честная фиксация недоставленности подтверждения)');
    assert(json.channels.sheets.fsmState === 'CLAIMED', 'fsmState === CLAIMED');
    assert(tgCallCount === 1, 'Ровно 1 отправка в Telegram');
    process.env.CONFIRM_FETCH_TIMEOUT_MS = '8000';
  }

  // --------------------------------------------------------------------------
  // ТЕСТ 3: Позднее завершение GAS после таймаута (динамическая двухфазная модель)
  // Моделирует:
  // 1) Netlify обрывает confirm_tg по таймауту;
  // 2) GAS продолжает фоновое выполнение на серверах Google и переводит FSM в COMMITTED;
  // 3) Клиент повторно шлёт запрос с тем же leadId;
  // 4) Проверяется: FSM в COMMITTED, ответ 200 ALREADY_COMMITTED, Telegram НЕ вызван повторно.
  // --------------------------------------------------------------------------
  console.log('\n--- ТЕСТ 3: Позднее завершение GAS в COMMITTED (динамическая модель) ---');
  {
    const testLeadId = 'REQ-T3-LATEGAS-000011112222';
    let tgCallCount = 0;

    // Внутреннее состояние Google Apps Script (in-memory база GAS)
    const gasDb = {
      fsmState: 'NONE',
      messageId: null,
      columnO: null
    };

    // Таймаут confirm в Netlify для первого запроса = 100 мс
    process.env.CONFIRM_FETCH_TIMEOUT_MS = '100';

    globalThis.fetch = async (url, opts) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr.includes('api.telegram.org')) {
        tgCallCount++;
        return new Response(JSON.stringify({ ok: true, result: { message_id: 888333 } }), { status: 200 });
      }
      if (urlStr.includes('script.google.local')) {
        const body = JSON.parse(opts.body);

        if (body.action === 'record_and_claim_lead') {
          if (gasDb.fsmState === 'NONE') {
            gasDb.fsmState = 'CLAIMED';
            gasDb.columnO = '⏳ Ожидает TG';
            return new Response(JSON.stringify({
              ok: true,
              action: 'record_and_claim_lead',
              status: 'RECORDED',
              fsmState: 'CLAIMED',
              leadId: testLeadId
            }), { status: 200, headers: { 'Content-Type': 'application/json' } });
          } else {
            // Повторный вызов Фазы 1: отдаём текущее состояние из gasDb
            return new Response(JSON.stringify({
              ok: true,
              action: 'record_and_claim_lead',
              status: 'ALREADY_RECORDED',
              fsmState: gasDb.fsmState,
              leadId: testLeadId,
              messageId: gasDb.messageId
            }), { status: 200, headers: { 'Content-Type': 'application/json' } });
          }
        }

        if (body.action === 'confirm_tg') {
          // Имитируем асинхронную работу GAS на серверах Google:
          // Операция продолжается независимо от того, оборвал ли клиент сокет
          return new Promise((resolve, reject) => {
            // Netlify прервёт ожидание через 100 мс
            if (opts.signal) {
              opts.signal.addEventListener('abort', () => {
                reject(new DOMException('The operation was aborted due to timeout', 'AbortError'));
              });
            }
            // Фоновый поток GAS завершает запись через 250 мс
            setTimeout(() => {
              gasDb.fsmState = 'COMMITTED';
              gasDb.columnO = '✅ Доставлено';
              gasDb.messageId = '888333';
              resolve(new Response(JSON.stringify({
                ok: true,
                action: 'confirm_tg',
                status: 'CONFIRMED',
                fsmState: 'COMMITTED'
              }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
            }, 250);
          });
        }
      }
      return new Response('Not Found', { status: 404 });
    };

    // 1-я фаза: Первичная отправка клиентом
    const req1 = createMockRequest(testLeadId);
    const res1 = await handler(req1, { env: BASE_ENV });
    const json1 = await res1.json();

    assert(res1.status === 200, 'Запрос 1: HTTP 200 (клиент получает подтверждение сохранения в реестр)');
    assert(json1.deliveryStatus === 'CONFIRMED_SHEETS_FSM_PENDING', 'Запрос 1: deliveryStatus === CONFIRMED_SHEETS_FSM_PENDING (из-за таймаута confirm_tg)');
    assert(tgCallCount === 1, 'Запрос 1: ровно 1 вызов Telegram');

    // Ждём 300 мс, пока фоновый процесс GAS на серверах Google завершит запись в COMMITTED
    await new Promise(r => setTimeout(r, 300));
    assert(gasDb.fsmState === 'COMMITTED', 'Фоновый GAS успешно перевёл базу в COMMITTED после таймаута Netlify');

    // Восстанавливаем таймаут Netlify
    process.env.CONFIRM_FETCH_TIMEOUT_MS = '8000';

    // 2-я фаза: Клиент повторно отправляет тот же leadId
    const req2 = createMockRequest(testLeadId);
    const res2 = await handler(req2, { env: BASE_ENV });
    const json2 = await res2.json();

    assert(res2.status === 200, 'Запрос 2: HTTP 200 OK при повторе');
    assert(json2.deliveryStatus === 'ALREADY_COMMITTED', 'Запрос 2: deliveryStatus === ALREADY_COMMITTED (идемпотентный результат)');
    assert(tgCallCount === 1, 'КРИТИЧНО: Запрос 2 НЕ вызвал Telegram повторно (tgCallCount по-прежнему 1!)');
    assert(gasDb.fsmState === 'COMMITTED', 'Состояние FSM осталось стабильным COMMITTED');
  }

  // --------------------------------------------------------------------------
  // ТЕСТ 4: Повторный запрос при незавершённом CLAIMED (GAS не успел закоммитить)
  // --------------------------------------------------------------------------
  console.log('\n--- ТЕСТ 4: Повторный запрос при CLAIMED ---');
  {
    const testLeadId = 'REQ-T4-CLAIMED-000011112222';
    let tgCallCount = 0;

    globalThis.fetch = async (url, opts) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr.includes('api.telegram.org')) {
        tgCallCount++;
        return new Response(JSON.stringify({ ok: true, result: { message_id: 888444 } }), { status: 200 });
      }
      if (urlStr.includes('script.google.local')) {
        const body = JSON.parse(opts.body);
        if (body.action === 'record_and_claim_lead') {
          // GAS сообщает: заявка уже есть в реестре и находится в состоянии CLAIMED
          return new Response(JSON.stringify({
            ok: true,
            action: 'record_and_claim_lead',
            status: 'ALREADY_RECORDED',
            fsmState: 'CLAIMED',
            leadId: testLeadId
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
      }
      return new Response('Not Found', { status: 404 });
    };

    const req = createMockRequest(testLeadId);
    const res = await handler(req, { env: BASE_ENV });
    const json = await res.json();

    assert(res.status === 409, 'HTTP 409 Conflict при повторе в CLAIMED');
    assert(json.error === 'REPAIR_REQUIRED', 'error === REPAIR_REQUIRED');
    assert(json.status === 'CLAIMED_IN_PROGRESS_OR_TIMEOUT', 'status === CLAIMED_IN_PROGRESS_OR_TIMEOUT');
    assert(json.retryAllowed === false, 'retryAllowed === false (повторные авто-отправки заблокированы)');
    assert(tgCallCount === 0, 'КРИТИЧНО: Telegram НЕ вызывался при повторе в CLAIMED');
    process.env.CONFIRM_FETCH_TIMEOUT_MS = '8000';
  }

  // --------------------------------------------------------------------------
  // ТЕСТ 5: Повторный запрос при штатном COMMITTED
  // --------------------------------------------------------------------------
  console.log('\n--- ТЕСТ 5: Повторный запрос при штатном COMMITTED ---');
  {
    const testLeadId = 'REQ-T5-COMMITTED-000011112222';
    let tgCallCount = 0;

    globalThis.fetch = async (url, opts) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr.includes('api.telegram.org')) {
        tgCallCount++;
        return new Response(JSON.stringify({ ok: true, result: { message_id: 888555 } }), { status: 200 });
      }
      if (urlStr.includes('script.google.local')) {
        const body = JSON.parse(opts.body);
        if (body.action === 'record_and_claim_lead') {
          return new Response(JSON.stringify({
            ok: true,
            action: 'record_and_claim_lead',
            status: 'ALREADY_RECORDED',
            fsmState: 'COMMITTED',
            leadId: testLeadId,
            messageId: '888555'
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
      }
      return new Response('Not Found', { status: 404 });
    };

    const req = createMockRequest(testLeadId);
    const res = await handler(req, { env: BASE_ENV });
    const json = await res.json();

    assert(res.status === 200, 'HTTP 200 OK при повторе COMMITTED');
    assert(json.deliveryStatus === 'ALREADY_COMMITTED', 'deliveryStatus === ALREADY_COMMITTED');
    assert(tgCallCount === 0, 'КРИТИЧНО: Telegram НЕ вызывался при повторе COMMITTED');
    process.env.CONFIRM_FETCH_TIMEOUT_MS = '8000';
  }

  // --------------------------------------------------------------------------
  // ТЕСТ 6: Отсутствие повторной отправки во всех негативных ветках
  // --------------------------------------------------------------------------
  console.log('\n--- ТЕСТ 6: Защита Telegram при сбоях Фазы 1 ---');
  {
    let tgCallCount = 0;

    globalThis.fetch = async (url) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr.includes('api.telegram.org')) {
        tgCallCount++;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (urlStr.includes('script.google.local')) {
        // Фаза 1 упала с ошибкой
        return new Response(JSON.stringify({ ok: false, error: 'DATABASE_LOCKED' }), { status: 500 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const req = createMockRequest('REQ-T6-FAILEDPHASE1-00001111');
    const res = await handler(req, { env: BASE_ENV });
    assert(res.status === 500 || res.status === 502, 'HTTP 5xx (500/502) при сбое Фазы 1');
    assert(tgCallCount === 0, 'КРИТИЧНО: Telegram НЕ вызывался при ошибке записи в Таблицу');
  }

  console.log('\n================================================================');
  console.log(`РЕЗУЛЬТАТ: ${passedTests} из ${totalTests} проверок пройдено успешно!`);
  console.log('================================================================');

  if (failures.length > 0) {
    process.exit(1);
  }
}

runAll().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
