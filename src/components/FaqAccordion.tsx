'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, Search, HelpCircle } from 'lucide-react';

export interface FaqRow {
  id: string;
  category: string;
  question: string;
  answer: string;
}

const CAT_LABELS: Record<string, string> = {
  all: 'Todas',
  institucional: 'Institucional & Regulação',
  seguros: 'Seguros',
  consorcios: 'Consórcios',
  contratacao: 'Contratação & Emissão',
  lgpd: 'Privacidade & LGPD',
  geral: 'Geral',
};

export function FaqAccordion({ items }: { items: FaqRow[] }) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [openId, setOpenId] = useState<string | null>(items[0]?.id ?? null);

  const categories = useMemo(() => {
    const uniq = Array.from(new Set(items.map((i) => i.category)));
    return ['all', ...uniq];
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (q && !`${item.question} ${item.answer}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, category, search]);

  return (
    <div className="space-y-6">
      <div className="protege-card p-5 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar dúvida (ex.: SUSEP, franquia, lance, LGPD, cancelamento)..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
                category === cat
                  ? 'bg-[#0B1F3A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {CAT_LABELS[cat] || cat}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="protege-card p-10 text-center space-y-2">
          <HelpCircle className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-bold text-[#0B1F3A]">Nenhuma pergunta encontrada para essa busca.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const isOpen = openId === item.id;
            return (
              <div key={item.id} className="protege-card overflow-hidden">
                <button
                  type="button"
                  onClick={() => setOpenId(isOpen ? null : item.id)}
                  className="w-full px-6 py-4 text-left flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                >
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#0D9488]">
                      {CAT_LABELS[item.category] || item.category}
                    </span>
                    <p className="text-sm sm:text-base font-bold text-[#0B1F3A] mt-0.5">{item.question}</p>
                  </div>
                  <ChevronDown
                    className={`w-5 h-5 text-slate-400 shrink-0 transition-transform ${isOpen ? 'rotate-180 text-[#155EEF]' : ''}`}
                  />
                </button>
                {isOpen && (
                  <div className="px-6 pb-5 pt-1 text-sm text-slate-600 leading-relaxed border-t border-slate-100">
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
