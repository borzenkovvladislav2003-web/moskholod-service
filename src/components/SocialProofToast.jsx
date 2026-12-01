import React, { useState, useEffect, useRef } from 'react';
import { CheckCircle2, X } from 'lucide-react';

const EVENTS = [
  { text: 'Мастер Александр выехал на заказ', location: 'м. Сокол (САО)', time: '3 мин назад', type: 'dispatch' },
  { text: 'Новая заявка: ремонт Samsung', location: 'м. Университет (ЮЗАО)', time: '5 мин назад', type: 'lead' },
  { text: 'Завершен ремонт холодильника Bosch', location: 'м. ВДНХ (СВАО)', time: '12 мин назад', type: 'done' },
  { text: 'Мастер Денис принял срочный заказ', location: 'м. Таганская (ЦАО)', time: '7 мин назад', type: 'dispatch' },
  { text: 'Новая заявка: не морозит Liebherr', location: 'м. Крылатское (ЗАО)', time: '2 мин назад', type: 'lead' },
];

function getQuizViewportState() {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return {
      isQuizOnScreen: false,
      inQuizZone: false,
      isExitedQuiz: true,
      hasVisibleInputFocus: false,
    };
  }

  const quizEl = document.getElementById('quiz-calculator');
  if (!quizEl) {
    return {
      isQuizOnScreen: false,
      inQuizZone: false,
      isExitedQuiz: true,
      hasVisibleInputFocus: false,
    };
  }

  const vh = window.innerHeight;
  const quizRect = quizEl.getBoundingClientRect();
  const isQuizOnScreen = quizRect.bottom > 80 && quizRect.top < vh - 80;

  let hasVisibleInputFocus = false;
  const activeEl = document.activeElement;
  if (activeEl && activeEl !== document.body && quizEl.contains(activeEl)) {
    const ar = activeEl.getBoundingClientRect();
    const isActiveVisible = ar.width > 0 && ar.height > 0 && ar.bottom > 60 && ar.top < vh - 60;
    if (isActiveVisible) {
      const tag = activeEl.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        hasVisibleInputFocus = true;
      }
    }
  }

  const headerSafeTop = 72;
  const isAtHeroTop = window.scrollY <= 40 && quizRect.top >= 280;
  const isPastQuizDownward = quizRect.bottom <= headerSafeTop;
  const isAboveQuizUpward = isAtHeroTop || quizRect.top >= vh - 80;
  const isExitedQuiz = isPastQuizDownward || isAboveQuizUpward;

  let actionControlsVisible = false;
  if (!isAtHeroTop && !isPastQuizDownward) {
    const actionControls = quizEl.querySelector('button[type="submit"]') || quizEl.querySelector('.mt-6.pt-4');
    if (actionControls) {
      const ar = actionControls.getBoundingClientRect();
      if (ar.top < vh - 60 && ar.bottom > headerSafeTop) {
        actionControlsVisible = true;
      }
    }
  }

  // Suppress whenever any active/visible part of the quiz (top, middle, or bottom) is in the viewport
  // after leaving the initial Hero top area, until the user fully exits upward to Hero or downward past Header.
  const isPartiallyOrFullyVisible = quizRect.top < vh - 80 && quizRect.bottom > headerSafeTop;
  const inQuizZone =
    !isPastQuizDownward &&
    !isAtHeroTop &&
    (isPartiallyOrFullyVisible || actionControlsVisible);

  return {
    isQuizOnScreen,
    inQuizZone,
    isExitedQuiz,
    hasVisibleInputFocus,
  };
}

function shouldSuppressForQuiz(quizInteracting) {
  const state = getQuizViewportState();

  if (state.hasVisibleInputFocus) {
    return true;
  }

  if (quizInteracting && state.isQuizOnScreen) {
    return true;
  }

  if (state.inQuizZone) {
    return true;
  }

  return false;
}

export default function SocialProofToast() {
  const [currentEvent, setCurrentEvent] = useState(null);
  const [isVisible, setIsVisible] = useState(false);
  const isVisibleRef = useRef(false);
  const quizInteractingRef = useRef(false);
  const hideTimerRef = useRef(null);
  const rafIdRef = useRef(null);

  const hideToast = () => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (isVisibleRef.current) {
      isVisibleRef.current = false;
      setIsVisible(false);
    }
  };

  useEffect(() => {
    const syncQuizVisibility = () => {
      const state = getQuizViewportState();
      if (state.isExitedQuiz && !state.hasVisibleInputFocus) {
        quizInteractingRef.current = false;
      }
      if (shouldSuppressForQuiz(quizInteractingRef.current)) {
        hideToast();
      }
    };

    const scheduleSyncQuizVisibility = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null;
        syncQuizVisibility();
      });
    };

    const handleQuizInteraction = (e) => {
      const quizEl = document.getElementById('quiz-calculator');
      if (quizEl && e.target instanceof Node && quizEl.contains(e.target)) {
        quizInteractingRef.current = true;
        hideToast();
      }
    };

    const triggerRandomEvent = () => {
      if (shouldSuppressForQuiz(quizInteractingRef.current)) {
        hideToast();
        return;
      }

      const random = EVENTS[Math.floor(Math.random() * EVENTS.length)];
      isVisibleRef.current = true;
      setCurrentEvent(random);
      setIsVisible(true);

      if (hideTimerRef.current !== null) {
        clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = setTimeout(() => {
        hideTimerRef.current = null;
        if (isVisibleRef.current) {
          isVisibleRef.current = false;
          setIsVisible(false);
        }
      }, 5000);
    };

    window.addEventListener('scroll', scheduleSyncQuizVisibility, { passive: true });
    window.addEventListener('resize', scheduleSyncQuizVisibility, { passive: true });
    document.addEventListener('pointerdown', handleQuizInteraction, { passive: true });
    document.addEventListener('focusin', handleQuizInteraction);

    // Show first toast after 4 seconds
    const initialTimer = setTimeout(() => {
      triggerRandomEvent();
    }, 4000);

    // Then every 18 seconds
    const interval = setInterval(() => {
      triggerRandomEvent();
    }, 18000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      if (hideTimerRef.current !== null) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      window.removeEventListener('scroll', scheduleSyncQuizVisibility);
      window.removeEventListener('resize', scheduleSyncQuizVisibility);
      document.removeEventListener('pointerdown', handleQuizInteraction);
      document.removeEventListener('focusin', handleQuizInteraction);
    };
  }, []);

  if (!currentEvent || !isVisible) return null;

  return (
    <div className="fixed bottom-20 md:bottom-4 left-4 z-30 max-w-xs sm:max-w-sm bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-2xl p-3 shadow-xl shadow-slate-900/10 transition-all duration-300 animate-slide-up flex items-start gap-2.5">
      <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0 mt-0.5">
        <CheckCircle2 className="w-4 h-4 stroke-[2.5]" />
      </div>

      <div className="flex-1 pr-1">
        <div className="text-xs font-bold text-slate-900 leading-snug">
          {currentEvent.text}
        </div>
        <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
          <span className="text-blue-600 font-medium">{currentEvent.location}</span>
          <span>•</span>
          <span>{currentEvent.time}</span>
        </div>
      </div>

      <button
        type="button"
        onClick={hideToast}
        className="text-slate-400 hover:text-slate-600 p-0.5 rounded-full"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
