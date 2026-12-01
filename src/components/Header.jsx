import React from 'react';
import { MapPin, Phone } from 'lucide-react';
import Logo from './Logo';
import { CONTACT_PHONE } from '../config/contacts.js';

export default function Header() {
  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-sm">
      <div className="max-w-5xl mx-auto px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          {/* Logo & City */}
          <div className="flex items-center gap-3">
            <Logo variant="crystal" />
            <div className="hidden lg:flex items-center gap-1 text-[11px] text-slate-500 font-medium pl-3 border-l border-slate-200">
              <MapPin className="w-3.5 h-3.5 text-rose-500" />
              <span>Москва и МО • 08:00–23:00</span>
            </div>
          </div>

          {/* Right Actions */}
          <div className="flex items-center gap-2 md:gap-3">
            <a
              href={CONTACT_PHONE.href}
              aria-label={`Позвонить по номеру ${CONTACT_PHONE.display}`}
              className="flex items-center gap-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/80 px-2.5 py-2 md:px-3.5 md:py-2 rounded-xl font-bold text-xs md:text-sm transition-all active:scale-95"
            >
              <Phone className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="hidden sm:inline">{CONTACT_PHONE.display}</span>
            </a>

            <a
              href="#quiz-calculator"
              className="hidden md:flex items-center gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white px-4 py-2 rounded-xl font-bold text-sm shadow-md shadow-blue-500/20 transition-all active:scale-95"
            >
              <span>Рассчитать стоимость</span>
            </a>
          </div>
        </div>
      </div>
    </header>
  );
}
