import React from 'react';
import { Phone, ArrowRight, Calculator } from 'lucide-react';
import { CONTACT_PHONE } from '../config/contacts.js';

export default function MobileQuickBar({ onScrollToQuiz }) {
  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 px-3 py-2.5 shadow-2xl">
      <div className="flex items-center gap-2">
        <a
          href={CONTACT_PHONE.href}
          aria-label={`Позвонить ${CONTACT_PHONE.display}`}
          className="py-3 px-3.5 bg-emerald-600 active:bg-emerald-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/20 transition-all shrink-0"
        >
          <Phone className="w-4 h-4 shrink-0" />
          <span>Позвонить</span>
        </a>

        <button
          onClick={onScrollToQuiz}
          className="flex-1 py-3 px-3 bg-gradient-to-r from-blue-600 to-indigo-600 active:from-blue-700 active:to-indigo-700 text-white font-bold text-xs sm:text-sm rounded-xl flex items-center justify-center gap-1.5 shadow-md shadow-blue-500/25 transition-all"
        >
          <Calculator className="w-4 h-4 text-amber-300 shrink-0" />
          <span className="sm:hidden">Расчёт со скидкой 10%</span>
          <span className="hidden sm:inline">Рассчитать стоимость со скидкой 10%</span>
          <ArrowRight className="w-4 h-4 text-white/80 shrink-0" />
        </button>
      </div>
    </div>
  );
}
