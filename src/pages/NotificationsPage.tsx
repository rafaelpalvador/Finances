import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BellRing,
  CheckCircle2,
  Play,
  Plus,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { db } from '../db/database';
import {
  formatMoney,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from '../services/currencyService';
import {
  checkAndroidNotificationPermission,
  openAndroidNotificationSettings,
  syncAllowedPackagesToNative,
} from '../services/notificationBridge';
import {
  ingestNotification,
  SAMPLE_MULTI_NOTIFICATIONS,
} from '../services/notificationParser';
import { uid } from '../utils/format';

interface NotificationsPageProps {
  onNotify: (msg: string) => void;
}

export function NotificationsPage({ onNotify }: NotificationsPageProps) {
  const rules = useLiveQuery(() => db.notificationRules.toArray(), []) ?? [];
  const accounts = useLiveQuery(() => db.accounts.toArray(), []) ?? [];
  const settings = useLiveQuery(() => db.settings.get('default'));
  const logs =
    useLiveQuery(() => db.rawNotifications.orderBy('receivedAt').reverse().limit(40).toArray(), []) ??
    [];

  const primaryCurrency: CurrencyCode = settings?.primaryCurrency ?? 'EUR';

  const [nativeStatus, setNativeStatus] = useState<{ isNative: boolean; granted: boolean }>({
    isNative: false,
    granted: false,
  });

  const [regionFilter, setRegionFilter] = useState<'ALL' | 'EU' | 'PT' | 'PL' | 'BR'>('ALL');
  const [showAddRule, setShowAddRule] = useState(false);
  const [newAppName, setNewAppName] = useState('');
  const [newPackageName, setNewPackageName] = useState('');
  const [newCurrency, setNewCurrency] = useState<CurrencyCode>('EUR');

  const [customApp, setCustomApp] = useState('com.revolut.revolut');
  const [customTitle, setCustomTitle] = useState('Card payment');
  const [customText, setCustomText] = useState('Zapłacono 112,40 zł w BIEDRONKA WARSZAWA.');
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    void checkAndroidNotificationPermission().then(setNativeStatus);
  }, []);

  async function toggleRule(id: string, current: boolean) {
    await db.notificationRules.update(id, { enabled: !current });
    await syncAllowedPackagesToNative();
    onNotify(!current ? 'App adicionado à allow-list de captura.' : 'Captura pausada para este app.');
  }

  async function updateRuleAccount(id: string, defaultAccountId: string) {
    await db.notificationRules.update(id, { defaultAccountId });
    onNotify('Conta/cartão padrão atualizado.');
  }

  async function handleAddCustomRule(e: React.FormEvent) {
    e.preventDefault();
    if (!newAppName.trim() || !newPackageName.trim()) {
      onNotify('Informe nome do banco e package name Android.');
      return;
    }
    await db.notificationRules.put({
      id: uid('rule'),
      appName: newAppName.trim(),
      packageName: newPackageName.trim(),
      region: 'EU',
      enabled: true,
      defaultAccountId: accounts[0]?.id ?? 'acc_revolut_eur',
      defaultCurrency: newCurrency,
      autoApproveThreshold: 0.9,
    });
    await syncAllowedPackagesToNative();
    setNewAppName('');
    setNewPackageName('');
    setShowAddRule(false);
    onNotify(`App "${newAppName.trim()}" adicionado à allow-list!`);
  }

  async function runCapture(payload: {
    packageName: string;
    appName: string;
    title: string;
    text: string;
  }) {
    setProcessing(true);
    try {
      const result = await ingestNotification(payload);
      if (result.raw.status === 'parsed' && result.transaction) {
        onNotify(
          `Capturado (${result.raw.parserUsed === 'gemini_ai' ? 'Google Gemini' : 'Regex Local'}): ${
            result.transaction.merchant
          } — ${formatMoney(result.transaction.amount, result.transaction.currency)}`,
        );
      } else if (result.raw.status === 'ignored_marketing') {
        onNotify('Filtro anti-spam ativado: notificação promocional ignorada.');
      } else if (result.raw.status === 'duplicate') {
        onNotify('Duplicidade detectada e bloqueada automaticamente.');
      } else {
        onNotify(result.raw.reason || 'Notificação registrada mas requer API Key Gemini.');
      }
    } finally {
      setProcessing(false);
    }
  }

  async function handleCustomSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!customText.trim()) return;
    const rule = rules.find((r) => r.packageName === customApp);
    await runCapture({
      packageName: customApp,
      appName: rule?.appName ?? 'Banco Personalizado',
      title: customTitle.trim() || 'Notificação Bancária',
      text: customText.trim(),
    });
  }

  const filteredRules = rules.filter((r) =>
    regionFilter === 'ALL' ? true : (r.region ?? 'EU') === regionFilter,
  );

  const parsedCount = logs.filter((l) => l.status === 'parsed').length;
  const spamBlockedCount = logs.filter((l) => l.status === 'ignored_marketing').length;

  return (
    <div className="stack-md">
      <header className="page-header">
        <div>
          <h1 className="page-title">Captura de Notificações (Multi-País)</h1>
          <p className="page-subtitle">
            Detecta automaticamente EUR (€), PLN (zł), BRL (R$), GBP (£), USD ($) e outras moedas
            em bancos de Portugal, Polônia, Europa e Brasil.
          </p>
        </div>
        <div className="header-actions">
          <span className={`tag ${nativeStatus.granted ? 'tag-brand' : 'tag-info'}`}>
            <Smartphone size={13} />
            {nativeStatus.isNative
              ? nativeStatus.granted
                ? 'Listener Android Ativo'
                : 'Permissão Android Pendente'
              : 'Modo Web / Simulador Ativo'}
          </span>
        </div>
      </header>

      <section className="surface">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 18,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ maxWidth: 680 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <ShieldCheck size={18} color="var(--brand)" />
              <h2 className="surface-title">Privacidade Local-first — Zero Senha Bancária</h2>
            </div>
            <p style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
              Suporta notificações em <strong>Português, Polonês e Inglês</strong> (Revolut, Wise,
              Google Wallet, MB WAY, Millennium BCP, PKO BP IKO, mBank, BLIK, Nubank). Se um banco
              usar formato incomum, o <strong>Google Gemini</strong> extrai valor e moeda automaticamente.
            </p>
          </div>
          {nativeStatus.isNative ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void openAndroidNotificationSettings()}
            >
              <BellRing size={16} />
              {nativeStatus.granted ? 'Gerenciar Acesso no Android' : 'Conceder Acesso às Notificações'}
            </button>
          ) : (
            <div style={{ display: 'flex', gap: 16 }}>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Capturadas</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 18 }}>
                  {parsedCount}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Spams bloqueados</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 18 }}>
                  {spamBlockedCount}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="grid-asymmetric">
        <div className="surface stack-md">
          <div>
            <h2 className="surface-title">Testar & Simular Notificações Internacionais</h2>
            <p className="surface-caption">
              Teste a detecção automática de moeda e estabelecimento em Portugal, Polônia, Reino Unido e Brasil.
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10 }}>
            {SAMPLE_MULTI_NOTIFICATIONS.map((sample) => (
              <button
                key={sample.label}
                type="button"
                className="surface-tight"
                disabled={processing}
                onClick={() => void runCapture(sample.payload)}
                style={{
                  textAlign: 'left',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                  <span className="tag tag-brand">{sample.tag}</span>
                  <Play size={13} color="var(--brand)" />
                </div>
                <strong style={{ fontSize: 12.5 }}>{sample.label}</strong>
                <span style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.35 }}>
                  {sample.payload.text}
                </span>
              </button>
            ))}
          </div>

          <form
            onSubmit={handleCustomSubmit}
            className="surface-tight stack-sm"
            style={{ background: 'var(--bg-subtle)' }}
          >
            <strong style={{ fontSize: 13 }}>Colar notificação real de qualquer banco</strong>
            <div className="grid-2">
              <label className="field">
                <span className="field-label">Aplicativo de Origem</span>
                <select
                  className="select"
                  value={customApp}
                  onChange={(e) => setCustomApp(e.target.value)}
                >
                  {rules.map((r) => (
                    <option key={r.id} value={r.packageName}>
                      {r.appName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Título da Notificação</span>
                <input
                  className="input"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Texto Completo da Notificação</span>
              <textarea
                id="notif-custom-text"
                className="textarea"
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                id="btn-process-custom-notif"
                type="submit"
                className="btn btn-primary"
                disabled={processing}
              >
                <Sparkles size={15} />
                {processing ? 'Processando...' : 'Capturar & Interpretar Agora'}
              </button>
            </div>
          </form>
        </div>

        {/* Allow-list of EU / PT / PL / BR Banking Apps */}
        <div className="surface stack-sm">
          <div className="surface-header" style={{ marginBottom: 4 }}>
            <div>
              <h2 className="surface-title">Allow-list de Bancos (Android)</h2>
              <p className="surface-caption">
                Europa, Portugal, Polônia, Brasil — ou adicione qualquer outro país.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-subtle btn-sm"
              onClick={() => setShowAddRule((v) => !v)}
            >
              <Plus size={14} />
              Outro banco
            </button>
          </div>

          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {(['ALL', 'EU', 'PT', 'PL', 'BR'] as const).map((reg) => (
              <button
                key={reg}
                type="button"
                className={`btn btn-sm ${regionFilter === reg ? 'btn-primary' : 'btn-subtle'}`}
                onClick={() => setRegionFilter(reg)}
              >
                {reg === 'ALL' ? 'Todos' : reg}
              </button>
            ))}
          </div>

          {showAddRule && (
            <form
              onSubmit={handleAddCustomRule}
              className="surface-tight stack-sm"
              style={{ background: 'var(--bg-subtle)' }}
            >
              <label className="field">
                <span className="field-label">Nome do Banco / App</span>
                <input
                  className="input"
                  placeholder="Ex: Sparkasse DE, ČSOB CZ, Monzo UK"
                  value={newAppName}
                  onChange={(e) => setNewAppName(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Package Name Android</span>
                <input
                  className="input mono"
                  placeholder="Ex: com.starfinanz.smob.android.sfinanzstatus"
                  value={newPackageName}
                  onChange={(e) => setNewPackageName(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Moeda Padrão</span>
                <select
                  className="select"
                  value={newCurrency}
                  onChange={(e) => setNewCurrency(e.target.value as CurrencyCode)}
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.code} — {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="btn btn-primary btn-sm">
                Adicionar à Allow-list
              </button>
            </form>
          )}

          <div className="row-list" style={{ maxHeight: 460, overflowY: 'auto' }}>
            {filteredRules.map((rule) => (
              <div key={rule.id} className="row-item">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{rule.appName}</span>
                    {rule.defaultCurrency && <span className="tag">{rule.defaultCurrency}</span>}
                  </div>
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                    {rule.packageName}
                  </div>
                  <select
                    className="select"
                    style={{ marginTop: 6, padding: '5px 8px', fontSize: 12, maxWidth: 230 }}
                    value={rule.defaultAccountId}
                    onChange={(e) => void updateRuleAccount(rule.id, e.target.value)}
                    aria-label={`Conta padrão para ${rule.appName}`}
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({acc.currency})
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={rule.enabled}
                  className={`toggle ${rule.enabled ? 'on' : ''}`}
                  onClick={() => void toggleRule(rule.id, rule.enabled)}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Capture Audit Log */}
      <section className="surface">
        <div className="surface-header">
          <div>
            <h2 className="surface-title">Histórico de Notificações Capturadas</h2>
            <p className="surface-caption">
              Veja o texto original, a moeda detectada e o motor que interpretou cada compra.
            </p>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>App</th>
                <th>Texto Capturado</th>
                <th>Motor</th>
                <th>Status</th>
                <th className="text-right">Valor</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{log.appName}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      {new Date(log.receivedAt).toLocaleString('pt-BR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  </td>
                  <td style={{ maxWidth: 420 }}>
                    <div style={{ fontWeight: 500 }}>{log.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{log.text}</div>
                    {log.reason && (
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 3 }}>
                        {log.reason}
                      </div>
                    )}
                  </td>
                  <td>
                    {log.parserUsed === 'gemini_ai' ? (
                      <span className="tag tag-brand">
                        <Sparkles size={11} /> Google Gemini
                      </span>
                    ) : log.parserUsed === 'local_regex' ? (
                      <span className="tag">Regex Local</span>
                    ) : (
                      <span className="tag tag-warning">Pendente IA</span>
                    )}
                  </td>
                  <td>
                    {log.status === 'parsed' && (
                      <span className="tag tag-brand">
                        <CheckCircle2 size={11} /> Lançado
                      </span>
                    )}
                    {log.status === 'ignored_marketing' && (
                      <span className="tag">Spam Ignorado</span>
                    )}
                    {log.status === 'duplicate' && <span className="tag tag-warning">Duplicado</span>}
                    {log.status === 'needs_ai' && <span className="tag tag-expense">Precisa Gemini</span>}
                  </td>
                  <td className="text-right mono" style={{ fontWeight: 600 }}>
                    {log.parsedAmount
                      ? formatMoney(log.parsedAmount, log.parsedCurrency ?? primaryCurrency)
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
