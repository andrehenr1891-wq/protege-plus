'use client';

import { useEffect, useState } from 'react';
import { Plug, Activity, Play, AlertTriangle, CheckCircle2, Clock, BellRing } from 'lucide-react';
import { formatDateTimeBR } from '@/lib/format';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

export function AdminIntegrationsTab({
  partners,
  onNotify,
}: {
  partners: AnyRow[];
  onNotify: (type: 'ok' | 'err', text: string) => void;
}) {
  const [data, setData] = useState<AnyRow | null>(null);
  const [queueData, setQueueData] = useState<AnyRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [runningAuto, setRunningAuto] = useState(false);

  // Form cadastro/edição de conector
  const [name, setName] = useState('');
  const [providerSlug, setProviderSlug] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [providerType, setProviderType] = useState('insurer_api');
  const [environment, setEnvironment] = useState<'homologacao' | 'producao'>('homologacao');
  const [modality, setModality] = useState<'api_automated' | 'partner_redirect' | 'whatsapp_business' | 'manual_assisted'>('api_automated');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [authType, setAuthType] = useState<'bearer' | 'api_key' | 'oauth2' | 'none'>('bearer');
  const [credentialsSecret, setCredentialsSecret] = useState('');
  const [timeoutMs, setTimeoutMs] = useState('10000');
  const [retryMax, setRetryMax] = useState('2');
  const [rateLimitPerMin, setRateLimitPerMin] = useState('60');
  const [technicalOwner, setTechnicalOwner] = useState('');
  const [documentationUrl, setDocumentationUrl] = useState('');
  const [credentialsExpiresAt, setCredentialsExpiresAt] = useState('');
  const [isActive, setIsActive] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [intRes, qRes] = await Promise.all([
        fetch('/api/admin/integrations'),
        fetch('/api/automations/run'),
      ]);
      if (intRes.ok) setData(await intRes.json());
      if (qRes.ok) setQueueData(await qRes.json());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [intRes, qRes] = await Promise.all([
          fetch('/api/admin/integrations'),
          fetch('/api/automations/run'),
        ]);
        if (!active) return;
        if (intRes.ok) setData(await intRes.json());
        if (qRes.ok) setQueueData(await qRes.json());
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleSaveConnector(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/admin/integrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        partnerId: partnerId || null,
        name,
        providerSlug,
        providerType,
        environment,
        modality,
        endpointUrl: endpointUrl || null,
        authType,
        credentialsSecret: credentialsSecret || null,
        timeoutMs: Number(timeoutMs),
        retryMax: Number(retryMax),
        rateLimitPerMin: Number(rateLimitPerMin),
        technicalOwner: technicalOwner || null,
        documentationUrl: documentationUrl || null,
        credentialsExpiresAt: credentialsExpiresAt ? new Date(credentialsExpiresAt).toISOString() : null,
        isActive,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      onNotify('err', json.error || 'Falha ao salvar conector.');
      return;
    }
    onNotify('ok', 'Conector salvo na Central de Integrações com credenciais criptografadas (AES-256-GCM).');
    setName('');
    setProviderSlug('');
    setEndpointUrl('');
    setCredentialsSecret('');
    await load();
  }

  async function handleTestRealConnection(integrationId: string) {
    setTestingId(integrationId);
    try {
      const res = await fetch('/api/admin/integrations', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ integrationId }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify('err', json.error || 'Erro ao executar teste real.');
        return;
      }
      onNotify(
        json.ok ? 'ok' : 'err',
        `Teste real [${json.availabilityStatus}] HTTP ${json.httpStatus} (${json.latencyMs}ms): ${json.message}`
      );
      await load();
    } finally {
      setTestingId(null);
    }
  }

  async function handleRunAutomations() {
    setRunningAuto(true);
    try {
      const res = await fetch('/api/automations/run', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        onNotify('err', json.error || 'Falha ao executar automações.');
        return;
      }
      onNotify(
        'ok',
        `Automações executadas: ${json.followUpsQueued} follow-up(s), ${json.renewalsQueued} renovação(ões), ${json.integrationAlertsQueued} alerta(s), ${json.queueProcessed} item(ns) processado(s) (${json.queueDelivered} entregue(s), ${json.queueAwaitingProvider} aguardando provedor).`
      );
      await load();
    } finally {
      setRunningAuto(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="protege-card p-10 text-center text-xs text-slate-500">
        Carregando Central de Integrações, métricas reais e Fila de Notificações...
      </div>
    );
  }

  const s = data?.summary || {};

  return (
    <div className="space-y-6 text-xs">
      {/* Métricas Reais da Central de Integrações (Seção 3.3 e 5) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total Conectores', val: s.total ?? 0, tone: 'text-[#0B1F3A]' },
          { label: 'Ativas (Saudáveis)', val: s.active ?? 0, tone: 'text-emerald-700' },
          { label: 'Em Homologação', val: s.inHomologation ?? 0, tone: 'text-[#155EEF]' },
          { label: 'Pendentes / Manual', val: s.pendingOrAwaiting ?? 0, tone: 'text-amber-700' },
          { label: 'Com Falha / Indisp.', val: s.failing ?? 0, tone: 'text-rose-700' },
          { label: 'Credenc. Expiradas', val: s.expiredCredentials ?? 0, tone: 'text-rose-800' },
        ].map((card) => (
          <div key={card.label} className="protege-card p-4">
            <p className="text-[11px] text-slate-500 font-semibold">{card.label}</p>
            <p className={`text-2xl font-extrabold tabular-nums mt-1 ${card.tone}`}>{card.val}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Lista de Conectores com Teste Real */}
        <div className="lg:col-span-7 space-y-4">
          <div className="protege-card p-6 space-y-3">
            <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
              <Plug className="w-4 h-4 text-[#155EEF]" /> Central de Integrações — Conectores e Telemetria Real
            </h2>
            <p className="text-slate-600">
              O botão <strong>Testar Conexão (Real)</strong> executa uma chamada HTTP verdadeira ao endpoint configurado (com proteção anti-SSRF), valida expiração de credenciais e grava status e latência reais no banco.
            </p>
            {(data?.integrations || []).map((integ: AnyRow) => (
              <div key={integ.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-extrabold text-[#0B1F3A]">{integ.name}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">
                        {integ.provider_type}
                      </span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${integ.environment === 'producao' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'}`}>
                        {integ.environment}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                      {integ.endpoint_url || 'manual_assisted'} • Webhook: {integ.webhook_path}
                    </p>
                  </div>
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${integ.availability_status === 'healthy' ? 'bg-emerald-100 text-emerald-800' : ['unavailable', 'degraded', 'credentials_expired'].includes(integ.availability_status) ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>
                    {integ.availability_status}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-white p-2.5 rounded-lg border border-slate-200">
                  <div>
                    <span className="text-slate-400 block">Cotações</span>
                    <strong className="tabular-nums">{integ.quotes_count}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Taxa Sucesso</span>
                    <strong className="tabular-nums">{integ.success_rate_pct !== null ? `${integ.success_rate_pct}%` : '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Latência Média</span>
                    <strong className="tabular-nums">{integ.avg_latency_ms}ms</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Última Consulta</span>
                    <strong>{integ.last_query_at ? formatDateTimeBR(integ.last_query_at) : 'Nunca'}</strong>
                  </div>
                </div>

                {integ.last_error_message && (
                  <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{integ.last_error_message}</span>
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                  <span>
                    Cofre: <strong>{integ.has_credentials ? 'AES-256-GCM' : 'Sem credencial'}</strong> • Resp.: <strong>{integ.technical_owner || 'Não definido'}</strong> • Limite: {integ.rate_limit_per_min}/min
                  </span>
                  <button
                    type="button"
                    disabled={testingId === integ.id}
                    onClick={() => handleTestRealConnection(integ.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF] disabled:opacity-50"
                  >
                    <Play className="w-3 h-3" />
                    {testingId === integ.id ? 'Testando HTTP...' : 'Testar Conexão (Real)'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Erros por Endpoint + Logs */}
          <div className="protege-card p-6 space-y-3">
            <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-[#0D9488]" /> Erros por Endpoint & Logs Recentes
            </h3>
            {(data?.errorsByEndpoint || []).length > 0 && (
              <div className="space-y-1.5 pb-3 border-b border-slate-200">
                {(data?.errorsByEndpoint || []).map((err: AnyRow, idx: number) => (
                  <div key={idx} className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 flex justify-between gap-2 text-[11px]">
                    <span className="text-rose-900">
                      <strong>{err.integration_name}</strong> ({err.endpoint}): {err.last_error}
                    </span>
                    <span className="font-bold text-rose-700 shrink-0">{err.error_count} falha(s)</span>
                  </div>
                ))}
              </div>
            )}
            <div className="space-y-1.5 max-h-56 overflow-y-auto text-[11px]">
              {(data?.recentLogs || []).map((log: AnyRow) => (
                <div key={log.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2">
                  <div>
                    <span className={`font-bold ${log.success ? 'text-emerald-700' : 'text-rose-700'}`}>
                      [{log.direction}]
                    </span>{' '}
                    {log.integration_name} — HTTP {log.response_status} ({log.latency_ms ?? 0}ms)
                    {log.error_message && <span className="text-rose-700"> • {log.error_message}</span>}
                  </div>
                  <span className="text-slate-400 shrink-0">{formatDateTimeBR(log.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Form Novo Conector + Motor de Fila de Notificações */}
        <div className="lg:col-span-5 space-y-6">
          <form onSubmit={handleSaveConnector} className="protege-card p-6 space-y-2.5">
            <h3 className="text-sm font-extrabold text-[#0B1F3A]">Cadastrar / Atualizar Conector de Fornecedor</h3>
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do conector *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <input required value={providerSlug} onChange={(e) => setProviderSlug(e.target.value)} placeholder="Slug único (ex.: seguradora-x-api) *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <select value={partnerId} onChange={(e) => setPartnerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="">Sem parceiro específico (Global / Provedor)</option>
              {partners.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select value={providerType} onChange={(e) => setProviderType(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="insurer_api">Seguradora API</option>
                <option value="multicalculo">Plataforma Multicálculo</option>
                <option value="consortium_admin_api">Administradora Consórcio</option>
                <option value="broker_partner">Corretora Parceira</option>
                <option value="authorized_distributor">Distribuidor Autorizado</option>
                <option value="open_insurance">Open Insurance Brasil</option>
                <option value="commercial_api">API Comercial</option>
                <option value="whatsapp_business">WhatsApp Business</option>
              </select>
              <select value={environment} onChange={(e) => setEnvironment(e.target.value as 'homologacao' | 'producao')} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="homologacao">Homologação</option>
                <option value="producao">Produção</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={modality} onChange={(e) => setModality(e.target.value as typeof modality)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="api_automated">API Automatizada</option>
                <option value="partner_redirect">Redirecionamento</option>
                <option value="manual_assisted">Manual Assistido</option>
                <option value="whatsapp_business">WhatsApp Business</option>
              </select>
              <select value={authType} onChange={(e) => setAuthType(e.target.value as typeof authType)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="bearer">Bearer Token</option>
                <option value="api_key">API Key Header</option>
                <option value="oauth2">OAuth2 Client Credentials</option>
                <option value="none">Sem autenticação</option>
              </select>
            </div>
            <input value={endpointUrl} onChange={(e) => setEndpointUrl(e.target.value)} placeholder="URL base HTTPS oficial do parceiro" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <input type="password" value={credentialsSecret} onChange={(e) => setCredentialsSecret(e.target.value)} placeholder="Token / API Key (criptografado AES-256-GCM)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <div className="grid grid-cols-3 gap-2">
              <input type="number" value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} title="Timeout (ms)" placeholder="Timeout ms" className="px-2.5 py-2 rounded-xl border border-slate-300" />
              <input type="number" value={retryMax} onChange={(e) => setRetryMax(e.target.value)} title="Retries" placeholder="Retries" className="px-2.5 py-2 rounded-xl border border-slate-300" />
              <input type="number" value={rateLimitPerMin} onChange={(e) => setRateLimitPerMin(e.target.value)} title="Req/min" placeholder="Req/min" className="px-2.5 py-2 rounded-xl border border-slate-300" />
            </div>
            <input value={technicalOwner} onChange={(e) => setTechnicalOwner(e.target.value)} placeholder="Responsável técnico" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <input value={documentationUrl} onChange={(e) => setDocumentationUrl(e.target.value)} placeholder="Link da documentação técnica oficial" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <div>
              <label className="text-[11px] text-slate-500">Validade das credenciais (opcional)</label>
              <input type="date" value={credentialsExpiresAt} onChange={(e) => setCredentialsExpiresAt(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            </div>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="rounded" />
              <span>Ativar no motor multi-provedor imediatamente</span>
            </label>
            <button type="submit" className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
              Salvar Conector Seguro
            </button>
          </form>

          {/* Fila de Notificações & Automações */}
          <div className="protege-card p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
                <BellRing className="w-4 h-4 text-[#0D9488]" /> Fila de Notificações & Automações
              </h3>
              <button
                type="button"
                disabled={runningAuto}
                onClick={handleRunAutomations}
                className="px-3 py-1.5 rounded-lg bg-[#0D9488] text-white font-semibold hover:bg-teal-700 disabled:opacity-50"
              >
                {runningAuto ? 'Processando...' : 'Executar Fila Agora'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-1.5">
                {queueData?.providers?.emailConfigured ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Clock className="w-3.5 h-3.5 text-amber-600" />}
                <span>E-mail: <strong>{queueData?.providers?.emailConfigured ? 'Ativo' : 'Aguard. chave'}</strong></span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-1.5">
                {queueData?.providers?.whatsappConfigured ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Clock className="w-3.5 h-3.5 text-amber-600" />}
                <span>WhatsApp: <strong>{queueData?.providers?.whatsappConfigured ? 'Ativo' : 'Aguard. Meta'}</strong></span>
              </div>
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto text-[11px]">
              {(queueData?.queue || []).slice(0, 15).map((q: AnyRow) => (
                <div key={q.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-[#0B1F3A] truncate">[{q.channel}] {q.subject}</p>
                    <p className="text-slate-500 truncate">{q.recipient_address || 'in_app'} • Tentativas: {q.attempts}/{q.max_attempts}</p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold h-fit shrink-0 ${q.status === 'delivered' ? 'bg-emerald-100 text-emerald-800' : q.status === 'failed' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>
                    {q.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
