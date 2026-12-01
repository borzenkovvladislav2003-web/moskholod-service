// Client-side Lead ID, Payload Fingerprint, and Fail-Safe sessionStorage Lifecycle
// Used directly by src/components/Quiz.jsx and verified by tests/test_quiz_lead_id.mjs

export const PENDING_LEAD_STORAGE_KEY = 'moskholod_pending_lead_v1';
export const VALID_CLIENT_LEAD_ID_REGEX = /^REQ-[0-9A-F]{24}$/;
export const CONFIRMED_TERMINAL_STATUSES = new Set([
  'CONFIRMED_FULL',
  'ALREADY_COMMITTED',
]);

// Bounded in-memory guard (zero PII — stores at most 32 random REQ-... IDs)
// Prevents restoring an already terminally confirmed leadId across component remounts
// even if window.sessionStorage.removeItem() fails while getItem() still returns stale data.
const MAX_COMPLETED_TERMINAL_IDS = 32;
const completedTerminalLeadIds = new Set();

export function markLeadIdTerminallyCompleted(leadId) {
  if (!VALID_CLIENT_LEAD_ID_REGEX.test(leadId || '')) return;
  if (completedTerminalLeadIds.has(leadId)) {
    completedTerminalLeadIds.delete(leadId);
  } else if (completedTerminalLeadIds.size >= MAX_COMPLETED_TERMINAL_IDS) {
    const oldest = completedTerminalLeadIds.values().next().value;
    completedTerminalLeadIds.delete(oldest);
  }
  completedTerminalLeadIds.add(leadId);
}

export function isLeadIdTerminallyCompleted(leadId) {
  return Boolean(leadId && completedTerminalLeadIds.has(leadId));
}

export function getCompletedTerminalIdsCount() {
  return completedTerminalLeadIds.size;
}

export function isConfirmedTerminalDelivery(res) {
  if (!res || !res.success) return false;
  if (CONFIRMED_TERMINAL_STATUSES.has(res.deliveryStatus)) {
    return true;
  }
  if (res.deliveryStatus === 'CONFIRMED_SHEETS_ONLY') {
    return (
      res.channels?.sheets?.fsmState === 'SAVED_TG_SKIPPED' &&
      res.channels?.sheets?.fsmConfirmed === true
    );
  }
  return false;
}

export function classifySubmissionFailure(res) {
  const isRepairRequired =
    res?.error === 'REPAIR_REQUIRED' || res?.statusDetail === 'REPAIR_REQUIRED';

  if (isRepairRequired) {
    return {
      lockRetry: true,
      feedback: {
        type: 'repair_required',
        title: 'Заявка уже сохранена и передана на ручную сверку',
        message:
          res?.message ||
          'Ваша заявка уже записана в реестр диспетчера. Повторная автоматическая отправка заблокирована, чтобы исключить дубли.',
        retryAllowed: false,
      },
    };
  }

  if (res?.status === 409) {
    return {
      lockRetry: true,
      feedback: {
        type: 'conflict',
        title: 'Повторная отправка с тем же ID отклонена',
        message:
          res?.message ||
          'Заявка с этим идентификатором уже зарегистрирована в системе. Повторная отправка не требуется.',
        retryAllowed: false,
      },
    };
  }

  if (res?.retryAllowed === false) {
    return {
      lockRetry: true,
      feedback: {
        type: 'ambiguous_locked',
        title: 'Автоматический повтор остановлен для защиты от дублей',
        message:
          res?.message ||
          'Получен неоднозначный ответ от сервера приёма заявок. Чтобы исключить дублирование, повторная отправка заблокирована — пожалуйста, позвоните диспетчеру.',
        retryAllowed: false,
      },
    };
  }

  return {
    lockRetry: false,
    feedback: {
      type: 'error',
      title: 'Внимание: не удалось подтвердить отправку',
      message: res?.message || 'Не удалось подтвердить приём заявки сервером.',
      retryAllowed: true,
    },
  };
}

export const INITIAL_FORM_DATA = {
  breakdown: '',
  brand: '',
  district: '',
  metro: '',
  urgency: '',
  name: '',
  phone: '',
  company_website: '', // honeypot
};

export const QUIZ_BREAKDOWNS = [
  { id: 'not_cooling', label: 'Не морозит / слабо холодит', icon: '❄️', desc: 'Компрессор работает, но холода нет', basePrice: 1900 },
  { id: 'not_starting', label: 'Не включается / щёлкает', icon: '🔌', desc: 'Щелкает реле или тишина при включении', basePrice: 1500 },
  { id: 'leaking', label: 'Течёт вода (внутри или под ним)', icon: '💧', desc: 'Лужа на полу или под нижними ящиками', basePrice: 1100 },
  { id: 'freezing_ice', label: 'Намерзает шуба / толстый лёд', icon: '🧊', desc: 'Снег на задней стенке в камерах', basePrice: 1400 },
  { id: 'noisy', label: 'Сильно шумит / стучит / гудит', icon: '🔊', desc: 'Непривычный скрежет или вибрация', basePrice: 1300 },
  { id: 'error_beep', label: 'Пищит / мигает ошибка на дисплее', icon: '⚠️', desc: 'Коды ошибок или аварийный сигнал', basePrice: 1700 },
  { id: 'other', label: 'Другая поломка / нужна диагностика', icon: '🔧', desc: 'Опишу мастеру по телефону', basePrice: 1200 },
];

export function generateSecureLeadId() {
  const bytes = new Uint8Array(12); // 96 бит криптостойкой энтропии (24 hex-символа)
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `REQ-${hex}`; // 28 символов (совместимо с GAS v2.3: 8..64 символов, [A-Za-z0-9_-])
}

export function createFreshDistinctLeadId(excludedId) {
  let candidate = generateSecureLeadId();
  while (
    (excludedId && candidate === excludedId) ||
    completedTerminalLeadIds.has(candidate)
  ) {
    candidate = generateSecureLeadId();
  }
  return candidate;
}

export function computeQuizPricing(breakdownLabel) {
  const selectedBreakdownObj = QUIZ_BREAKDOWNS.find((b) => b.label === breakdownLabel);
  const basePrice = selectedBreakdownObj ? selectedBreakdownObj.basePrice : 1500;
  const discountedPrice = Math.round(basePrice * 0.90);
  return { basePrice, discountedPrice };
}

export function normalizeQuizPhoneToE164(rawPhoneInput) {
  const trimmed = (rawPhoneInput || '').toString().trim();
  const rawDigits = trimmed.replace(/\D/g, '');
  let e164Phone = '';

  if (trimmed.startsWith('+')) {
    e164Phone = '+' + rawDigits;
  } else if (rawDigits.length === 11 && (rawDigits.startsWith('7') || rawDigits.startsWith('8'))) {
    e164Phone = '+7' + rawDigits.substring(1);
  } else if (rawDigits.length === 10) {
    e164Phone = '+7' + rawDigits;
  }

  return /^\+[1-9]\d{7,14}$/.test(e164Phone) ? e164Phone : '';
}

export function buildLeadPayloadFingerprint(formData) {
  const { discountedPrice } = computeQuizPricing(formData?.breakdown);
  const e164Phone = normalizeQuizPhoneToE164(formData?.phone);
  const rawMetro = (formData?.metro || '').toString().trim();
  const cleanMetro = rawMetro.replace(/^(?:м\.|метро)\s*/i, '').trim();

  return JSON.stringify({
    brand: (formData?.brand || '').toString().trim() || 'Не указана',
    breakdown: (formData?.breakdown || '').toString().trim() || 'Диагностика',
    discount: '10%',
    district: (formData?.district || '').toString().trim() || 'Москва',
    estimatedPrice: `от ${discountedPrice.toLocaleString('ru-RU')} ₽`,
    metro: cleanMetro,
    name: (formData?.name || '').toString().trim() || 'Не указано',
    phone: e164Phone || (formData?.phone || '').toString().trim(),
    urgency: (formData?.urgency || '').toString().trim() || 'Срочно',
  });
}

export function getSafeSessionStorage() {
  try {
    if (typeof window === 'undefined') return null;
    const storage = window.sessionStorage;
    if (
      !storage ||
      typeof storage.getItem !== 'function' ||
      typeof storage.setItem !== 'function' ||
      typeof storage.removeItem !== 'function'
    ) {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

export function readStoredLeadSession() {
  const storage = getSafeSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_LEAD_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    let submittedBinding = null;
    if (
      parsed.submittedBinding &&
      typeof parsed.submittedBinding === 'object' &&
      VALID_CLIENT_LEAD_ID_REGEX.test(parsed.submittedBinding.leadId || '') &&
      typeof parsed.submittedBinding.fingerprint === 'string' &&
      parsed.submittedBinding.fingerprint.length > 0
    ) {
      // Never restore a session whose leadId was already terminally confirmed in this tab
      if (completedTerminalLeadIds.has(parsed.submittedBinding.leadId)) {
        return null;
      }
      submittedBinding = {
        leadId: parsed.submittedBinding.leadId,
        fingerprint: parsed.submittedBinding.fingerprint,
      };
    }

    let draft = null;
    if (parsed.draft && typeof parsed.draft === 'object' && parsed.draft.formData && typeof parsed.draft.formData === 'object') {
      const fd = parsed.draft.formData;
      const rawStep = Number(parsed.draft.step);
      draft = {
        step: Number.isInteger(rawStep) && rawStep >= 1 && rawStep <= 5 ? rawStep : 1,
        isRetryLocked: Boolean(parsed.draft.isRetryLocked),
        formData: {
          breakdown: typeof fd.breakdown === 'string' ? fd.breakdown : '',
          brand: typeof fd.brand === 'string' ? fd.brand : '',
          district: typeof fd.district === 'string' ? fd.district : '',
          metro: typeof fd.metro === 'string' ? fd.metro : '',
          urgency: typeof fd.urgency === 'string' ? fd.urgency : '',
          name: typeof fd.name === 'string' ? fd.name : '',
          phone: typeof fd.phone === 'string' ? fd.phone : '',
          company_website: '',
        },
      };
    }

    if (!submittedBinding && !draft) return null;
    return { submittedBinding, draft };
  } catch {
    return null;
  }
}

export function writeStoredLeadSession(sessionData) {
  const storage = getSafeSessionStorage();
  if (!storage) return false;
  try {
    storage.setItem(PENDING_LEAD_STORAGE_KEY, JSON.stringify(sessionData));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredLeadSession() {
  const storage = getSafeSessionStorage();
  if (!storage) return false;
  try {
    storage.removeItem(PENDING_LEAD_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function finalizeConfirmedLeadSession(leadId) {
  markLeadIdTerminallyCompleted(leadId);
  const removed = clearStoredLeadSession();
  if (!removed) {
    // Fallback overwrite in case removeItem failed while setItem works
    writeStoredLeadSession({ submittedBinding: null, draft: null });
  }
  return removed;
}

export function resolveInitialLeadSession() {
  const restored = readStoredLeadSession();
  const formData = restored?.draft ? { ...restored.draft.formData } : { ...INITIAL_FORM_DATA };
  const step = restored?.draft ? restored.draft.step : 1;
  const isRetryLocked = Boolean(restored?.draft?.isRetryLocked);
  const submittedBinding = restored?.submittedBinding || null;

  let leadId;
  let unboundDraftId = null;

  if (submittedBinding && restored?.draft) {
    const fp = buildLeadPayloadFingerprint(restored.draft.formData);
    if (fp === submittedBinding.fingerprint) {
      leadId = submittedBinding.leadId;
    } else {
      leadId = createFreshDistinctLeadId(submittedBinding.leadId);
      unboundDraftId = leadId;
    }
  } else {
    leadId = createFreshDistinctLeadId(submittedBinding?.leadId);
    if (submittedBinding) {
      unboundDraftId = leadId;
    }
  }

  return {
    step,
    formData,
    leadId,
    isRetryLocked,
    submittedBinding,
    unboundDraftId,
  };
}

export function resolveLeadIdForFormChange({ nextFormData, submittedBinding, currentUnboundDraftId }) {
  if (!submittedBinding) {
    return {
      leadId: null,
      unboundDraftId: currentUnboundDraftId,
      matchesBinding: false,
    };
  }

  const nextFp = buildLeadPayloadFingerprint(nextFormData);
  if (nextFp === submittedBinding.fingerprint) {
    return {
      leadId: submittedBinding.leadId,
      unboundDraftId: currentUnboundDraftId,
      matchesBinding: true,
    };
  }

  let nextUnbound = currentUnboundDraftId;
  if (!nextUnbound || nextUnbound === submittedBinding.leadId) {
    nextUnbound = createFreshDistinctLeadId(submittedBinding.leadId);
  }
  return {
    leadId: nextUnbound,
    unboundDraftId: nextUnbound,
    matchesBinding: false,
  };
}

export function resolveLeadIdForSubmission({ currentForm, e164Phone, prevBinding, currentLeadId }) {
  const currentFingerprint = buildLeadPayloadFingerprint({
    ...currentForm,
    phone: e164Phone,
  });

  let effectiveLeadId;
  if (
    prevBinding &&
    prevBinding.fingerprint === currentFingerprint &&
    !completedTerminalLeadIds.has(prevBinding.leadId)
  ) {
    effectiveLeadId = prevBinding.leadId;
  } else if (
    currentLeadId &&
    (!prevBinding || currentLeadId !== prevBinding.leadId) &&
    !completedTerminalLeadIds.has(currentLeadId)
  ) {
    effectiveLeadId = currentLeadId;
  } else {
    effectiveLeadId = createFreshDistinctLeadId(prevBinding?.leadId);
  }

  return {
    leadId: effectiveLeadId,
    fingerprint: currentFingerprint,
  };
}

/**
 * Stateful submission controller shared between Quiz.jsx and automated tests.
 * Guarantees synchronous double-submit protection, fail-safe sessionStorage
 * persistence before POST, payload-bound ID reuse/rotation, and strict terminal-only cleanup.
 */
export function createQuizSessionController({ onQuizSubmit }) {
  const init = resolveInitialLeadSession();

  const state = {
    step: init.step,
    formData: init.formData,
    leadId: init.leadId,
    isRetryLocked: init.isRetryLocked,
    isSubmitting: false,
    submitting: false,
    submittedBinding: init.submittedBinding,
    unboundDraftId: init.unboundDraftId,
    phoneError: '',
    submitFeedback: null,
  };

  const getState = () => ({
    ...state,
    formData: { ...state.formData },
    submittedBinding: state.submittedBinding ? { ...state.submittedBinding } : null,
  });

  const updateFormData = (patch) => {
    const next = { ...state.formData, ...patch };
    state.formData = next;

    if (state.submittedBinding) {
      const resolved = resolveLeadIdForFormChange({
        nextFormData: next,
        submittedBinding: state.submittedBinding,
        currentUnboundDraftId: state.unboundDraftId,
      });
      state.unboundDraftId = resolved.unboundDraftId;
      state.leadId = resolved.leadId;
      if (!resolved.matchesBinding) {
        state.isRetryLocked = false;
        if (state.submitFeedback) {
          state.submitFeedback = null;
        }
      }
      writeStoredLeadSession({
        submittedBinding: state.submittedBinding,
        draft: {
          step: state.step,
          formData: { ...next, company_website: '' },
          isRetryLocked: false,
        },
      });
    }
    return getState();
  };

  const setStep = (nextStep) => {
    state.step = nextStep;
    if (state.submittedBinding) {
      writeStoredLeadSession({
        submittedBinding: state.submittedBinding,
        draft: {
          step: nextStep,
          formData: { ...state.formData, company_website: '' },
          isRetryLocked: state.isRetryLocked,
        },
      });
    }
    return getState();
  };

  const submit = async () => {
    if (state.submitting || state.isSubmitting || state.isRetryLocked) {
      return { blocked: true, reason: state.isRetryLocked ? 'RETRY_LOCKED' : 'ALREADY_SUBMITTING' };
    }

    const currentForm = state.formData;
    const e164Phone = normalizeQuizPhoneToE164(currentForm.phone);
    if (!e164Phone) {
      state.phoneError = 'Пожалуйста, введите полный номер телефона в формате +7 (XXX) XXX-XX-XX';
      return { blocked: true, reason: 'INVALID_PHONE' };
    }

    state.submitting = true;
    state.isSubmitting = true;
    state.phoneError = '';
    state.submitFeedback = null;

    const { discountedPrice: submitDiscountedPrice } = computeQuizPricing(currentForm.breakdown);
    const activeBinding = resolveLeadIdForSubmission({
      currentForm,
      e164Phone,
      prevBinding: state.submittedBinding,
      currentLeadId: state.leadId,
    });

    // Fail-safe persistence gate: MUST save { leadId, fingerprint } before sending POST
    if (!currentForm.company_website) {
      const persisted = writeStoredLeadSession({
        submittedBinding: activeBinding,
        draft: {
          step: state.step,
          formData: { ...currentForm, company_website: '' },
          isRetryLocked: false,
        },
      });

      if (!persisted) {
        state.submitting = false;
        state.isSubmitting = false;
        state.submitFeedback = {
          type: 'error',
          title: 'Не удалось сохранить защиту от повторной отправки',
          message: 'Хранилище браузера (sessionStorage) недоступно или переполнено. Чтобы исключить риск дублирования заявки, отправка остановлена. Пожалуйста, позвоните диспетчеру напрямую.',
          retryAllowed: true,
        };
        return { blocked: true, reason: 'STORAGE_UNAVAILABLE' };
      }
    }

    state.submittedBinding = activeBinding;
    state.unboundDraftId = null;
    state.leadId = activeBinding.leadId;

    const submission = {
      ...currentForm,
      phone: e164Phone,
      id: activeBinding.leadId,
      discount: '10%',
      estimatedPrice: `от ${submitDiscountedPrice.toLocaleString('ru-RU')} ₽`,
      status: 'NEW',
    };

    try {
      const res = await onQuizSubmit(submission);

      if (res && res.success) {
        if (isConfirmedTerminalDelivery(res)) {
          state.submittedBinding = null;
          state.unboundDraftId = null;
          finalizeConfirmedLeadSession(activeBinding.leadId);
        } else {
          // Non-terminal or unconfirmed FSM state (already in Sheets): clear visual draft for modal close, retain ID<->fingerprint guard
          writeStoredLeadSession({
            submittedBinding: activeBinding,
            draft: null,
          });
        }
        return { blocked: false, result: res, submission };
      }

      const failure = classifySubmissionFailure(res);
      if (failure.lockRetry) {
        state.isRetryLocked = true;
        writeStoredLeadSession({
          submittedBinding: activeBinding,
          draft: {
            step: state.step,
            formData: { ...currentForm, company_website: '' },
            isRetryLocked: true,
          },
        });
      }
      state.submitFeedback = failure.feedback;
      return { blocked: false, result: res, submission };
    } catch {
      state.submitFeedback = {
        type: 'error',
        title: 'Ошибка соединения',
        message: 'Произошла непредвиденная ошибка при отправке заявки. Данные в форме сохранены.',
        retryAllowed: true,
      };
      return { blocked: false, result: null, submission };
    } finally {
      state.submitting = false;
      state.isSubmitting = false;
    }
  };

  return {
    getState,
    updateFormData,
    setStep,
    submit,
  };
}
