import Link from 'next/link';
import type { Metadata } from 'next';
import { Building2, ShieldCheck, KeyRound, Landmark, ArrowRight } from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const metadata: Metadata = {
  title: 'Parceiros Autorizados',
  description:
    'Conheça as seguradoras, administradoras de consórcios e instituições financeiras parceiras cadastradas na PROTEGE+.',
};

export const dynamic = 'force-dynamic';

export default async function ParceirosAutorizadosPage() {
  const dbReady = isDatabaseConfigured();
  let partners: Array<{
    id: string;
    name: string;
    legal_name: string;
    cnpj: string;
    partner_type: string;
    regulatory_authority: string;
    regulatory_code: string | null;
    description: string | null;
    sla_hours: number;
    is_demo: boolean;
  }> = [];
  let insurers: Array<{
    partner_id: string;
    susep_registration_code: string;
    authorized_lines: string[];
    assistance_phone: string | null;
  }> = [];
  let admins: Array<{
    partner_id: string;
    bcb_authorization_code: string;
    default_adjustment_index: string;
    bid_rules_summary: string;
  }> = [];
  let dbError = false;

  if (dbReady) {
    try {
      const res = await withPublicContext(async (client) => {
        const [p, i, a] = await Promise.all([
          client.query<(typeof partners)[number]>(
            `SELECT * FROM public.partners WHERE approval_status = 'approved' AND active = TRUE ORDER BY partner_type, name`
          ),
          client.query<(typeof insurers)[number]>(
            `SELECT partner_id, susep_registration_code, authorized_lines, assistance_phone FROM public.insurers WHERE active = TRUE`
          ),
          client.query<(typeof admins)[number]>(
            `SELECT partner_id, bcb_authorization_code, default_adjustment_index, bid_rules_summary FROM public.consortium_administrators WHERE active = TRUE`
          ),
        ]);
        return { partners: p.rows, insurers: i.rows, admins: a.rows };
      });
      partners = res.partners;
      insurers = res.insurers;
      admins = res.admins;
    } catch (err) {
      console.error('[ParceirosAutorizadosPage DB]', err);
      dbError = true;
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#155EEF]">
            Transparência Institucional e Regulatória
          </p>
          <h1 className="text-3xl font-extrabold text-[#0B1F3A] mt-1">
            Parceiros, Seguradoras e Administradoras Autorizadas
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            A PROTEGE+ opera exclusivamente por meio de parceiros regulados pela SUSEP e pelo Banco Central. Registros de homologação exibem selo <strong>DEMO</strong>.
          </p>
        </div>
        <Link href="/parceiro" className="px-4 py-2.5 rounded-xl bg-[#0B1F3A] text-white text-xs font-semibold w-fit">
          Acessar Portal do Parceiro
        </Link>
      </div>

      {(!dbReady || dbError) && (
        <DatabaseSetupNotice
          title={
            dbError
              ? 'Erro temporário ao consultar parceiros no banco PostgreSQL'
              : 'Diretório de parceiros aguardando vinculação do banco PostgreSQL'
          }
          description="Os registros de seguradoras (SUSEP), administradoras de consórcios (BCB) e instituições parceiras são mantidos exclusivamente no banco relacional PostgreSQL. Conecte Neon ou Supabase em Vercel Dashboard → Storage e clique em Redeploy."
        />
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {partners.map((pt) => {
          const ins = insurers.find((x) => x.partner_id === pt.id);
          const adm = admins.find((x) => x.partner_id === pt.id);
          return (
            <div key={pt.id} className="protege-card p-6 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D9488]">
                    {pt.partner_type === 'insurer' ? (
                      <ShieldCheck className="w-4 h-4" />
                    ) : pt.partner_type === 'consortium_admin' ? (
                      <KeyRound className="w-4 h-4" />
                    ) : (
                      <Landmark className="w-4 h-4" />
                    )}
                    {pt.regulatory_authority.toUpperCase()} • {pt.regulatory_code || 'Verificado'}
                  </span>
                  {pt.is_demo && (
                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                      DEMO
                    </span>
                  )}
                </div>

                <div>
                  <h2 className="text-lg font-extrabold text-[#0B1F3A] flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                    {pt.name}
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">{pt.legal_name} • CNPJ {pt.cnpj}</p>
                </div>

                {pt.description && <p className="text-xs text-slate-600 leading-relaxed">{pt.description}</p>}

                {ins && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] space-y-1">
                    <p><strong>Ramos autorizados:</strong> {ins.authorized_lines.join(', ')}</p>
                    {ins.assistance_phone && <p><strong>Assistência 24h:</strong> {ins.assistance_phone}</p>}
                  </div>
                )}

                {adm && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] space-y-1">
                    <p><strong>Índice de reajuste:</strong> {adm.default_adjustment_index}</p>
                    <p className="text-slate-600">{adm.bid_rules_summary}</p>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-500">SLA médio: <strong>{pt.sla_hours}h</strong></span>
                <Link href="/cotacao" className="font-semibold text-[#155EEF] inline-flex items-center gap-1 hover:underline">
                  Solicitar cotação <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
