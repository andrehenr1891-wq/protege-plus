'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Menu, X, LogOut, ShieldCheck, LayoutDashboard, Building2, UserCheck, Briefcase } from 'lucide-react';
import type { SessionUser } from '@/lib/auth';

const PUBLIC_NAV = [
  { href: '/seguros', label: 'Seguros' },
  { href: '/consorcios', label: 'Consórcios' },
  { href: '/solucoes-financeiras', label: 'Financeiro' },
  { href: '/cotacao', label: 'Cotação' },
  { href: '/comparador', label: 'Comparador' },
  { href: '/seja-parceiro', label: 'Parceiros' },
  { href: '/faq', label: 'FAQ' },
  { href: '/contato', label: 'Contato' },
];

function getPortalTarget(role: SessionUser['role']): { href: string; label: string; icon: typeof LayoutDashboard } {
  switch (role) {
    case 'super_admin':
    case 'admin':
      return { href: '/admin', label: 'Admin', icon: LayoutDashboard };
    case 'commercial_manager':
      return { href: '/admin', label: 'Gerência', icon: LayoutDashboard };
    case 'finance':
      return { href: '/admin?tab=comissoes', label: 'Financeiro', icon: LayoutDashboard };
    case 'support':
      return { href: '/admin?tab=compliance', label: 'Suporte', icon: LayoutDashboard };
    case 'partner_admin':
    case 'partner_agent':
      return { href: '/parceiro', label: 'Parceiro', icon: Building2 };
    case 'broker_susep':
    case 'seller':
      return { href: '/vendedor', label: 'Consultor', icon: Briefcase };
    default:
      return { href: '/cliente', label: 'Meu Painel', icon: ShieldCheck };
  }
}

export function Navbar({ session }: { session: SessionUser | null }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const portal = session ? getPortalTarget(session.role) : null;

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.assign('/');
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2">
        <Link href="/" className="flex items-center gap-2 shrink-0 group" id="nav-logo">
          <span className="w-8 h-8 rounded-xl bg-[#0B1F3A] flex items-center justify-center shadow-sm group-hover:bg-[#155EEF] transition-colors">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 2.5L4.5 5.8V11.8C4.5 16.6 7.7 20.9 12 22C16.3 20.9 19.5 16.6 19.5 11.8V5.8L12 2.5Z"
                stroke="#14B8A6"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path d="M12 8V16M8 12H16" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </span>
          <div className="leading-none">
            <span className="block text-base font-extrabold tracking-tight text-[#0B1F3A]">
              PROTEGE<span className="text-[#0D9488]">+</span>
            </span>
            <span className="hidden xl:block text-[10px] font-medium text-slate-500 tracking-wide whitespace-nowrap">
              Seguros • Consórcios • Finanças
            </span>
          </div>
        </Link>

        <nav className="hidden lg:flex items-center gap-0.5" aria-label="Navegação principal">
          {PUBLIC_NAV.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`px-2 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#0B1F3A]/5 text-[#155EEF] font-semibold'
                    : 'text-slate-600 hover:text-[#0B1F3A] hover:bg-slate-100/70'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="hidden lg:flex items-center gap-1.5 shrink-0">
          {session && portal ? (
            <>
              {(session.role === 'super_admin' || session.role === 'admin') && (
                <div className="flex items-center gap-0.5">
                  <Link
                    href="/vendedor"
                    className="px-2 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap"
                  >
                    Vendedor
                  </Link>
                  <Link
                    href="/parceiro"
                    className="px-2 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap"
                  >
                    Parceiro
                  </Link>
                </div>
              )}
              <Link
                href={portal.href}
                id="nav-portal-link"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B1F3A] text-white text-xs font-semibold hover:bg-[#143258] transition-colors whitespace-nowrap"
              >
                <portal.icon className="w-3.5 h-3.5 text-[#14B8A6] shrink-0" />
                {portal.label}
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                id="nav-logout-btn"
                title={`Sair (${session.email})`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50 text-xs font-medium transition-colors whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                Sair
              </button>
            </>
          ) : (
            <>
              <Link
                href="/entrar"
                id="nav-login-link"
                className="px-3 py-1.5 rounded-xl text-xs font-semibold text-[#0B1F3A] hover:bg-slate-100 transition-colors whitespace-nowrap"
              >
                Entrar
              </Link>
              <Link
                href="/cotacao"
                id="nav-quote-cta"
                className="px-3.5 py-1.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7] transition-colors shadow-sm whitespace-nowrap"
              >
                Cotar Agora
              </Link>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-label="Abrir menu"
          className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-2">
          {PUBLIC_NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className="block px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              {item.label}
            </Link>
          ))}
          <div className="pt-3 border-t border-slate-200 flex flex-col gap-2">
            {session && portal ? (
              <>
                <Link
                  href={portal.href}
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0B1F3A] text-white text-sm font-semibold"
                >
                  <UserCheck className="w-4 h-4 text-[#14B8A6]" />
                  {portal.label} ({session.fullName.split(' ')[0]})
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-medium text-rose-700"
                >
                  Encerrar sessão
                </button>
              </>
            ) : (
              <>
                <Link
                  href="/entrar"
                  onClick={() => setMobileOpen(false)}
                  className="text-center px-4 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold text-[#0B1F3A]"
                >
                  Entrar
                </Link>
                <Link
                  href="/cadastro"
                  onClick={() => setMobileOpen(false)}
                  className="text-center px-4 py-2.5 rounded-xl bg-[#155EEF] text-white text-sm font-semibold"
                >
                  Criar Conta Gratuita
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
