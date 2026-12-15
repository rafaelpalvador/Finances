import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Download,
  Globe,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  clearAllUserData,
  db,
  exportDatabaseJson,
  importDatabaseJson,
  resetAllAccountBalances,
  switchPrimaryCurrency,
  updateSettings,
} from '../db/database';
import { ensureSeeded } from '../db/seed';
import {
  DEFAULT_EUR_RATES,
  fetchLiveEcbRates,
  formatMoney,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from '../services/currencyService';
import type { Account, AccountType } from '../types/finance';
import { sanitizeCsvCell, uid } from '../utils/format';

interface SettingsPageProps {
  onNotify: (msg: string) => void;
}

export function SettingsPage({ onNotify }: SettingsPageProps) {
  const importRef = useRef<HTMLInputElement>(null);
  const settings = useLiveQuery(() => db.settings.get('default'));
  const accounts = useLiveQuery(() => db.accounts.toArray(), []) ?? [];
  const budgets = useLiveQuery(() => db.budgets.toArray(), []) ?? [];
  const learnings = useLiveQuery(() => db.categoryLearnings.toArray(), []) ?? [];

  const primaryCurrency: CurrencyCode = settings?.primaryCurrency ?? 'EUR';
  const eurRates = settings?.exchangeRatesToEur ?? DEFAULT_EUR_RATES;

  const [income, setIncome] = useState('0');
  const [savingsGoal, setSavingsGoal] = useState('0');
  const [autoApprove, setAutoApprove] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [refreshingRates, setRefreshingRates] = useState(false);

  // Safe account deletion with link migration state
  const [pendingDeleteAccount, setPendingDeleteAccount] = useState<{
    account: Account;
    txCount: number;
    subCount: number;
    ruleCount: number;
    targetAccountId: string;
  } | null>(null);

  // Add new account/card state
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [newAccName, setNewAccName] = useState('');
  const [newAccInst, setNewAccInst] = useState('');
  const [newAccType, setNewAccType] = useState<AccountType>('checking');
  const [newAccCurrency, setNewAccCurrency] = useState<CurrencyCode>('PLN');
  const [newAccLimit, setNewAccLimit] = useState('5000');

  useEffect(() => {
    if (!settings) return;
    setIncome(String(settings.monthlyExpectedIncome));
    setSavingsGoal(String(settings.savingsGoalMonthly));
    setAutoApprove(Boolean(settings.autoApproveNotifications));
  }, [settings]);

  async function saveGeneral(e: React.FormEvent) {
    e.preventDefault();
    await updateSettings({
      monthlyExpectedIncome: Math.max(0, Number(income.replace(',', '.')) || 0),
      savingsGoalMonthly: Math.max(0, Number(savingsGoal.replace(',', '.')) || 0),
      autoApproveNotifications: autoApprove,
    });
    onNotify('Metas de renda e poupança atualizadas.');
  }

  async function handleRefreshRates() {
    setRefreshingRates(true);
    try {
      const live = await fetchLiveEcbRates();
      await updateSettings({
        exchangeRatesToEur: live.rates,
        ratesUpdatedAt: live.date,
      });
      onNotify(`Taxas do Banco Central Europeu atualizadas (${live.date})!`);
    } catch (err) {
      onNotify(
        `Sem acesso às taxas online (${err instanceof Error ? err.message : 'offline'}). Usando taxas salvas localmente.`,
      );
    } finally {
      setRefreshingRates(false);
    }
  }

  async function updateSingleRate(code: CurrencyCode, rawVal: string) {
    const val = Number(rawVal.replace(',', '.'));
    if (!Number.isFinite(val) || val <= 0) return;
    await updateSettings({
      exchangeRatesToEur: {
        ...eurRates,
        [code]: Number(val.toFixed(4)),
      },
    });
    onNotify(`Taxa manual salva: 1 EUR = ${val} ${code}.`);
  }

  async function handleAddAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!newAccName.trim()) return;
    await db.accounts.put({
      id: uid('acc'),
      name: newAccName.trim(),
      institution: newAccInst.trim() || newAccName.trim(),
      type: newAccType,
      currency: newAccCurrency,
      balance: 0,
      creditLimit: newAccType === 'credit_card' ? Number(newAccLimit) || 5000 : undefined,
      closingDay: newAccType === 'credit_card' ? 25 : undefined,
      dueDay: newAccType === 'credit_card' ? 5 : undefined,
      color: '#0F6A4B',
    });
    setNewAccName('');
    setNewAccInst('');
    setShowAddAccount(false);
    onNotify(`Conta "${newAccName.trim()}" (${newAccCurrency}) adicionada!`);
  }

  async function updateAccountBalance(id: string, name: string, currency: CurrencyCode, value: string) {
    const num = Number(value.replace(',', '.')) || 0;
    await db.accounts.update(id, { balance: Number(num.toFixed(2)) });
    onNotify(`Valor de "${name}" atualizado para ${formatMoney(num, currency)}.`);
  }

  async function updateAccountCurrency(id: string, name: string, currency: CurrencyCode) {
    await db.accounts.update(id, { currency });
    onNotify(`Moeda de "${name}" alterada para ${currency}.`);
  }

  async function zeroSingleAccount(id: string, name: string, currency: CurrencyCode) {
    await db.accounts.update(id, { balance: 0 });
    onNotify(`"${name}" zerado para ${formatMoney(0, currency)}.`);
  }

  async function handleRequestDeleteAccount(acc: Account) {
    if (accounts.length <= 1) {
      onNotify('Você precisa manter pelo menos 1 conta cadastrada.');
      return;
    }
    const [txCount, subCount, ruleCount] = await Promise.all([
      db.transactions.where('accountId').equals(acc.id).count(),
      db.subscriptions.filter((s) => s.accountId === acc.id).count(),
      db.notificationRules.filter((r) => r.defaultAccountId === acc.id).count(),
    ]);

    if (txCount === 0 && subCount === 0 && ruleCount === 0) {
      await db.accounts.delete(acc.id);
      onNotify(`Conta "${acc.name}" removida.`);
      return;
    }

    const fallback = accounts.find((a) => a.id !== acc.id)!;
    setPendingDeleteAccount({
      account: acc,
      txCount,
      subCount,
      ruleCount,
      targetAccountId: fallback.id,
    });
  }

  async function handleConfirmMigrateAndDelete() {
    if (!pendingDeleteAccount) return;
    const { account, targetAccountId } = pendingDeleteAccount;
    const targetAcc = accounts.find((a) => a.id === targetAccountId);
    if (!targetAcc) return;

    await db.transaction(
      'rw',
      [db.accounts, db.transactions, db.subscriptions, db.notificationRules],
      async () => {
        await db.transactions
          .where('accountId')
          .equals(account.id)
          .modify({ accountId: targetAccountId });
        await db.subscriptions
          .filter((s) => s.accountId === account.id)
          .modify({ accountId: targetAccountId });
        await db.notificationRules
          .filter((r) => r.defaultAccountId === account.id)
          .modify({ defaultAccountId: targetAccountId });
        await db.accounts.delete(account.id);
      },
    );

    setPendingDeleteAccount(null);
    onNotify(
      `Vínculos transferidos para "${targetAcc.name}" e conta "${account.name}" removida com segurança.`,
    );
  }

  async function handleZeroOnlyBalances() {
    await resetAllAccountBalances();
    onNotify('Saldos e faturas de todas as contas/cartões foram zerados.');
  }

  async function updateBudgetLimit(id: string, value: string) {
    const num = Math.max(0, Number(value.replace(',', '.')) || 0);
    await db.budgets.update(id, { monthlyLimit: num });
  }

  async function handleExportJson() {
    const content = await exportDatabaseJson();
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexo-financas-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Backup JSON exportado (sua API Key Gemini foi omitida por segurança).');
  }

  async function handleExportCsv() {
    const txs = await db.transactions.orderBy('date').reverse().toArray();
    const header = 'Data,Estabelecimento,Tipo,Categoria,Valor,Moeda,Origem,Status';
    const rows = txs.map((t) =>
      [
        sanitizeCsvCell(t.date),
        sanitizeCsvCell(t.merchant),
        sanitizeCsvCell(t.type),
        sanitizeCsvCell(t.category),
        t.amount.toFixed(2),
        sanitizeCsvCell(t.currency ?? primaryCurrency),
        sanitizeCsvCell(t.origin),
        sanitizeCsvCell(t.status),
      ].join(','),
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexo-financas-extrato-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Extrato CSV seguro exportado.');
  }

  async function handleImportJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importDatabaseJson(text);
      onNotify('Backup restaurado com sucesso!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao importar arquivo JSON.');
    }
    e.target.value = '';
  }

  async function handleResetDemo() {
    await ensureSeeded(true);
    setConfirmClearAll(false);
    onNotify('Dados de demonstração (Portugal/Polônia/Brasil) restaurados.');
  }

  async function handleStartFresh() {
    await clearAllUserData();
    setConfirmClearAll(false);
    onNotify(
      `Todos os números, faturas, gastos, notas e metas foram zerados para ${formatMoney(0, primaryCurrency)}!`,
    );
  }

  return (
    <div className="stack-md">
      <header className="page-header">
        <div>
          <h1 className="page-title">Configurações, Moedas & Dados Locais</h1>
          <p className="page-subtitle">
            Gerencie múltiplas moedas (Portugal, Polônia, Europa e viagens), contas bancárias e
            resets locais.
          </p>
        </div>
      </header>

      {/* Multi-Currency & Live ECB Exchange Rates */}
      <section className="surface stack-sm">
        <div className="surface-header" style={{ marginBottom: 4 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={18} color="var(--brand)" />
              <h2 className="surface-title">Moeda Principal & Taxas de Câmbio (BCE)</h2>
            </div>
            <p className="surface-caption">
              Todos os gráficos e totais convertem automaticamente para a moeda principal.
              {settings?.ratesUpdatedAt
                ? ` Última atualização BCE: ${settings.ratesUpdatedAt}.`
                : ' Usando taxas de referência offline.'}
            </p>
          </div>
          <button
            id="btn-refresh-ecb-rates"
            type="button"
            className="btn btn-primary btn-sm"
            disabled={refreshingRates}
            onClick={() => void handleRefreshRates()}
          >
            <RefreshCw size={14} />
            {refreshingRates ? 'Atualizando...' : 'Atualizar Câmbio Agora'}
          </button>
        </div>

        <div className="grid-2">
          <label className="field">
            <span className="field-label">Moeda Principal de Exibição</span>
            <select
              className="select"
              value={primaryCurrency}
              onChange={(e) => {
                const c = e.target.value as CurrencyCode;
                void switchPrimaryCurrency(c);
                onNotify(`Moeda principal alterada para ${c}. Metas e totais convertidos.`);
              }}
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.code} — {c.name}
                </option>
              ))}
            </select>
          </label>
          <div className="surface-tight" style={{ background: 'var(--bg-subtle)' }}>
            <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Referência rápida (1 EUR)</div>
            <div className="mono" style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>
              1 EUR = {eurRates.PLN} PLN · {eurRates.BRL} BRL · {eurRates.GBP} GBP · {eurRates.USD}{' '}
              USD
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
            gap: 8,
            marginTop: 4,
          }}
        >
          {SUPPORTED_CURRENCIES.filter((c) => c.code !== 'EUR').map((c) => (
            <div
              key={c.code}
              className="surface-tight"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: '8px 10px' }}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                {c.flag} {c.code}
              </span>
              <input
                key={`${c.code}-${eurRates[c.code]}`}
                type="number"
                step="0.01"
                className="input mono"
                style={{ width: 82, padding: '4px 6px', fontSize: 12, textAlign: 'right' }}
                defaultValue={eurRates[c.code]}
                onBlur={(e) => void updateSingleRate(c.code, e.target.value)}
                aria-label={`Taxa 1 EUR para ${c.code}`}
              />
            </div>
          ))}
        </div>
      </section>

      {/* Multi-Currency Accounts & Cards Manager */}
      <section className="surface stack-sm">
        <div className="surface-header" style={{ marginBottom: 4 }}>
          <div>
            <h2 className="surface-title">Contas & Cartões por País / Moeda</h2>
            <p className="surface-caption">
              Crie contas em EUR (Portugal), PLN (Polônia), BRL (Brasil) ou qualquer outra moeda, e
              edite ou zere saldos/faturas individualmente.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowAddAccount((v) => !v)}
            >
              <Plus size={14} />
              Nova Conta / Cartão
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleZeroOnlyBalances()}
            >
              <RotateCcw size={14} />
              Zerar todos os saldos
            </button>
          </div>
        </div>

        {showAddAccount && (
          <form
            onSubmit={handleAddAccount}
            className="surface-tight stack-sm"
            style={{ background: 'var(--bg-subtle)' }}
          >
            <strong style={{ fontSize: 13 }}>Adicionar Conta ou Cartão</strong>
            <div className="grid-3">
              <label className="field">
                <span className="field-label">Nome da Conta / Cartão</span>
                <input
                  className="input"
                  placeholder="Ex: mBank Polônia, ActivoBank PT"
                  value={newAccName}
                  onChange={(e) => setNewAccName(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Tipo</span>
                <select
                  className="select"
                  value={newAccType}
                  onChange={(e) => setNewAccType(e.target.value as AccountType)}
                >
                  <option value="checking">Conta Corrente</option>
                  <option value="credit_card">Cartão de Crédito</option>
                  <option value="wallet">Carteira / Dinheiro</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Moeda da Conta</span>
                <select
                  className="select"
                  value={newAccCurrency}
                  onChange={(e) => setNewAccCurrency(e.target.value as CurrencyCode)}
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.code} ({c.symbol})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {newAccType === 'credit_card' && (
              <label className="field" style={{ maxWidth: 220 }}>
                <span className="field-label">Limite do Cartão ({newAccCurrency})</span>
                <input
                  type="number"
                  className="input mono"
                  value={newAccLimit}
                  onChange={(e) => setNewAccLimit(e.target.value)}
                />
              </label>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="btn btn-primary btn-sm">
                Criar Conta
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowAddAccount(false)}
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        <div className="row-list">
          {accounts.map((acc) => {
            const accCur = acc.currency ?? primaryCurrency;
            return (
              <div key={acc.id} className="row-item" style={{ flexWrap: 'wrap', gap: 10 }}>
                <div style={{ minWidth: 160, flex: 1 }}>
                  <strong style={{ fontSize: 13.5 }}>{acc.name}</strong>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    {acc.type === 'credit_card' ? 'Fatura aberta atual' : 'Saldo atual'}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <select
                    className="select"
                    style={{ width: 'auto', padding: '5px 8px', fontSize: 12 }}
                    value={accCur}
                    onChange={(e) =>
                      void updateAccountCurrency(acc.id, acc.name, e.target.value as CurrencyCode)
                    }
                    aria-label={`Moeda de ${acc.name}`}
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.code}
                      </option>
                    ))}
                  </select>
                  <input
                    key={`${acc.id}-${acc.balance}`}
                    type="number"
                    step="0.01"
                    className="input mono"
                    style={{ width: 116, textAlign: 'right', padding: '6px 9px' }}
                    defaultValue={acc.balance}
                    onBlur={(e) =>
                      void updateAccountBalance(acc.id, acc.name, accCur, e.target.value)
                    }
                    aria-label={`Valor de ${acc.name}`}
                  />
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => void zeroSingleAccount(acc.id, acc.name, accCur)}
                  >
                    Zerar
                  </button>
                  {accounts.length > 1 && (
                    <button
                      type="button"
                      className="btn-icon"
                      title="Excluir conta/cartão"
                      onClick={() => void handleRequestDeleteAccount(acc)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {pendingDeleteAccount && (
          <div
            className="surface-tight stack-sm"
            style={{
              background: 'var(--expense-soft)',
              borderColor: 'var(--expense)',
              marginTop: 8,
            }}
          >
            <div style={{ fontSize: 13 }}>
              <strong style={{ color: 'var(--expense)' }}>
                A conta "{pendingDeleteAccount.account.name}" possui vínculos ativos:
              </strong>{' '}
              {pendingDeleteAccount.txCount} lançamento(s), {pendingDeleteAccount.subCount}{' '}
              assinatura(s) e {pendingDeleteAccount.ruleCount} regra(s) de notificação. Escolha
              para qual conta transferir esses vínculos antes de excluir:
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                className="select"
                style={{ flex: '1 1 200px' }}
                value={pendingDeleteAccount.targetAccountId}
                onChange={(e) =>
                  setPendingDeleteAccount({
                    ...pendingDeleteAccount,
                    targetAccountId: e.target.value,
                  })
                }
                aria-label="Conta de destino para migração"
              >
                {accounts
                  .filter((a) => a.id !== pendingDeleteAccount.account.id)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
              </select>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setPendingDeleteAccount(null)}
              >
                Cancelar
              </button>
              <button
                id="btn-confirm-migrate-delete-account"
                type="button"
                className="btn btn-danger btn-sm"
                style={{ background: 'var(--expense)', color: '#fff' }}
                onClick={() => void handleConfirmMigrateAndDelete()}
              >
                Transferir & Excluir
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="grid-2">
        <form onSubmit={saveGeneral} className="surface stack-sm">
          <h2 className="surface-title">Parâmetros do "Livre para Gastar" ({primaryCurrency})</h2>
          <label className="field">
            <span className="field-label">Renda Mensal Esperada ({primaryCurrency})</span>
            <input
              className="input mono"
              value={income}
              onChange={(e) => setIncome(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Meta Mensal de Poupança ({primaryCurrency})</span>
            <input
              className="input mono"
              value={savingsGoal}
              onChange={(e) => setSavingsGoal(e.target.value)}
            />
          </label>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 12px',
              background: 'var(--bg-subtle)',
              borderRadius: 8,
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Aprovar notificações de alta confiança</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                Pula a fila "Para Revisar" quando a confiança for ≥ 90%
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoApprove}
              className={`toggle ${autoApprove ? 'on' : ''}`}
              onClick={() => setAutoApprove((v) => !v)}
            >
              <span className="toggle-knob" />
            </button>
          </div>
          <div>
            <button type="submit" className="btn btn-primary">
              Salvar Parâmetros
            </button>
          </div>
        </form>

        <div className="surface stack-sm">
          <h2 className="surface-title">Resetar Números & Backup</h2>
          <p className="surface-caption">
            Zere completamente todos os números para começar com seus gastos reais (sua chave do
            Google Gemini e moedas permanecem salvas).
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={() => void handleExportJson()}>
              <Download size={15} />
              Exportar Backup JSON
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void handleExportCsv()}>
              <Download size={15} />
              Exportar Extrato CSV
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => importRef.current?.click()}
            >
              <Upload size={15} />
              Importar Backup JSON
            </button>
          </div>
          <input
            ref={importRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => void handleImportJson(e)}
          />

          <div
            style={{
              marginTop: 12,
              paddingTop: 14,
              borderTop: '1px solid var(--border-hairline)',
              display: 'flex',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <button type="button" className="btn btn-subtle" onClick={() => void handleResetDemo()}>
              <RotateCcw size={15} />
              Restaurar Demo (PT/PL/BR)
            </button>
            {!confirmClearAll ? (
              <button
                id="settings-btn-zero-all"
                type="button"
                className="btn btn-danger"
                onClick={() => setConfirmClearAll(true)}
              >
                <Trash2 size={15} />
                Zerar Todos os Números
              </button>
            ) : (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmClearAll(false)}
                >
                  Cancelar
                </button>
                <button
                  id="settings-btn-confirm-zero-all"
                  type="button"
                  className="btn btn-danger btn-sm"
                  style={{ background: 'var(--expense)', color: '#fff' }}
                  onClick={() => void handleStartFresh()}
                >
                  Confirmar: Zerar Tudo
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="grid-2">
        <div className="surface stack-sm">
          <h2 className="surface-title">Orçamentos Mensais ({primaryCurrency})</h2>
          <div className="stack-sm">
            {budgets.map((b) => (
              <div
                key={b.id}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
              >
                <span style={{ fontSize: 13, fontWeight: 500 }}>{b.category}</span>
                <input
                  type="number"
                  className="input mono"
                  style={{ width: 130, textAlign: 'right', padding: '6px 9px' }}
                  defaultValue={b.monthlyLimit}
                  onBlur={(e) => {
                    void updateBudgetLimit(b.id, e.target.value);
                    onNotify(
                      `Meta de ${b.category} salva (${formatMoney(
                        Number(e.target.value) || 0,
                        primaryCurrency,
                      )}).`,
                    );
                  }}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="surface stack-sm">
          <h2 className="surface-title">Memória de Categorias da IA ({learnings.length})</h2>
          <p className="surface-caption">
            Regras aprendidas automaticamente quando você ajusta um estabelecimento ou item.
          </p>
          <div className="row-list">
            {learnings.map((l) => (
              <div key={l.id} className="row-item">
                <div>
                  <strong style={{ fontSize: 13 }}>{l.keyword}</strong>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    Escopo: {l.scope === 'product' ? 'Produto' : 'Estabelecimento'} →{' '}
                    <strong>{l.category}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => void db.categoryLearnings.delete(l.id)}
                  title="Remover regra"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
