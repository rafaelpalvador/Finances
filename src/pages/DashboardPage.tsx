import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  BellRing,
  Check,
  ReceiptText,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { clearAllUserData, db } from '../db/database';
import {
  computeCategoryBreakdown,
  computePersonalInflation,
  computeSafeToSpend,
} from '../services/analyticsService';
import {
  convertCurrency,
  CURRENCY_MAP,
  DEFAULT_EUR_RATES,
  formatMoney,
  QUICK_CURRENCIES,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from '../services/currencyService';
import {
  CATEGORY_COLORS,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type Transaction,
} from '../types/finance';
import { formatShortDateBR, normalizeText, todayISO } from '../utils/format';
import { SankeyChart } from '../components/SankeyChart';
import type { NavTab } from '../components/Layout';

interface DashboardPageProps {
  onNavigate: (tab: NavTab) => void;
  onNotify: (msg: string) => void;
  onChangeCurrency: (currency: CurrencyCode) => void;
}

export function DashboardPage({
  onNavigate,
  onNotify,
  onChangeCurrency,
}: DashboardPageProps) {
  const [confirmReset, setConfirmReset] = useState(false);

  const accounts = useLiveQuery(() => db.accounts.toArray(), []) ?? [];
  const transactions = useLiveQuery(() => db.transactions.toArray(), []) ?? [];
  const subscriptions = useLiveQuery(() => db.subscriptions.toArray(), []) ?? [];
  const budgets = useLiveQuery(() => db.budgets.toArray(), []) ?? [];
  const receiptItems = useLiveQuery(() => db.receiptItems.toArray(), []) ?? [];
  const settings = useLiveQuery(() => db.settings.get('default'));

  const primaryCurrency: CurrencyCode = settings?.primaryCurrency ?? 'EUR';
  const eurRates = settings?.exchangeRatesToEur ?? DEFAULT_EUR_RATES;

  const safe = computeSafeToSpend({
    transactions,
    subscriptions,
    expectedIncome: settings?.monthlyExpectedIncome ?? 0,
    savingsGoal: settings?.savingsGoalMonthly ?? 0,
    primaryCurrency,
    eurRates,
  });

  const breakdown = computeCategoryBreakdown(transactions, budgets, primaryCurrency, eurRates);
  const inflation = computePersonalInflation(receiptItems, primaryCurrency, eurRates);

  const pendingReview = transactions
    .filter((t) => t.status === 'pending_review')
    .sort((a, b) => b.date.localeCompare(a.date));

  const openCreditBills = accounts
    .filter((a) => a.type === 'credit_card')
    .reduce(
      (s, a) =>
        s + convertCurrency(a.balance, a.currency ?? primaryCurrency, primaryCurrency, eurRates),
      0,
    );

  // Per-currency native summary (accounts + monthly spend) so European multi-currency life is always transparent
  const currentMonth = todayISO().slice(0, 7);
  const activeCurrencyCodes = Array.from(
    new Set<CurrencyCode>([
      primaryCurrency,
      ...accounts.map((a) => a.currency ?? primaryCurrency),
      ...transactions.map((t) => t.currency ?? primaryCurrency),
    ]),
  );

  const walletByCurrency = activeCurrencyCodes.map((cur) => {
    const checkingTotal = accounts
      .filter((a) => (a.currency ?? primaryCurrency) === cur && a.type !== 'credit_card')
      .reduce((s, a) => s + a.balance, 0);
    const cardTotal = accounts
      .filter((a) => (a.currency ?? primaryCurrency) === cur && a.type === 'credit_card')
      .reduce((s, a) => s + a.balance, 0);
    const spentMonth = transactions
      .filter(
        (t) =>
          t.type === 'expense' &&
          t.date.startsWith(currentMonth) &&
          (t.currency ?? primaryCurrency) === cur,
      )
      .reduce((s, t) => s + t.amount, 0);
    return { cur, checkingTotal, cardTotal, spentMonth };
  });

  const accountMap = new Map(accounts.map((a) => [a.id, a]));

  async function approveTransaction(tx: Transaction) {
    await db.transactions.update(tx.id, { status: 'confirmed' });
    onNotify(`Compra em ${tx.merchant} confirmada.`);
  }

  async function changeCategoryAndLearn(tx: Transaction, newCategory: ExpenseCategory) {
    await db.transactions.update(tx.id, { category: newCategory });
    const key = normalizeText(tx.merchant);
    if (key.length >= 3) {
      await db.categoryLearnings.put({
        id: `cl_merch_${key.slice(0, 32)}`,
        keyword: key,
        scope: 'merchant',
        category: newCategory,
        updatedAt: new Date().toISOString(),
      });
    }
    onNotify(`Categoria atualizada para "${newCategory}" e regra aprendida pela IA.`);
  }

  async function approveAllPending() {
    for (const tx of pendingReview) {
      await db.transactions.update(tx.id, { status: 'confirmed' });
    }
    onNotify(`${pendingReview.length} compra(s) aprovada(s) na fila de revisão.`);
  }

  async function handleConfirmZeroAll() {
    await clearAllUserData();
    setConfirmReset(false);
    onNotify('Todos os números, faturas, gastos e notas foram zerados! Pronto para uso real.');
  }

  return (
    <div className="stack-md">
      <header className="page-header">
        <div>
          <h1 className="page-title">Visão Geral</h1>
          <p className="page-subtitle">
            Exibindo consolidado em <strong>{CURRENCY_MAP[primaryCurrency]?.flag} {primaryCurrency}</strong>
            {activeCurrencyCodes.length > 1
              ? ` · ${activeCurrencyCodes.length} moedas ativas`
              : ' · Fluxo de caixa, notificações e faturas.'}
          </p>
        </div>
        <div className="header-actions">
          <button
            id="dash-btn-scan-nf"
            type="button"
            className="btn btn-primary"
            onClick={() => onNavigate('receipts')}
          >
            <ReceiptText size={16} />
            Enviar Foto de Fatura
          </button>
          <button
            id="dash-btn-simulate-notif"
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigate('notifications')}
          >
            <BellRing size={16} />
            Notificações
          </button>
          <button
            id="dash-btn-ask-ai"
            type="button"
            className="btn btn-subtle"
            onClick={() => onNavigate('ai')}
          >
            <Sparkles size={16} />
            Perguntar ao Gemini
          </button>
          <button
            id="dash-btn-reset-numbers"
            type="button"
            className="btn btn-danger"
            onClick={() => setConfirmReset((v) => !v)}
          >
            <RotateCcw size={15} />
            Zerar números
          </button>
        </div>
      </header>

      {/* Multi-Currency Switcher & Native Balances Strip */}
      <section className="surface-tight stack-sm" aria-label="Carteira Multi-Moeda">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-secondary)', marginRight: 2 }}>
              Moeda:
            </span>
            {QUICK_CURRENCIES.map((code) => {
              const meta = CURRENCY_MAP[code];
              const isSelected = primaryCurrency === code;
              return (
                <button
                  key={code}
                  type="button"
                  className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-subtle'}`}
                  onClick={() => onChangeCurrency(code)}
                >
                  {meta.flag} {code}
                </button>
              );
            })}
            <select
              className="select"
              style={{ width: 'auto', padding: '5px 8px', fontSize: 12 }}
              value={primaryCurrency}
              onChange={(e) => onChangeCurrency(e.target.value as CurrencyCode)}
              aria-label="Outras moedas"
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.code} ({c.symbol})
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn btn-subtle btn-sm"
            onClick={() => onNavigate('settings')}
          >
            Taxas & Contas →
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 8,
          }}
        >
          {walletByCurrency.map((w) => {
            const meta = CURRENCY_MAP[w.cur];
            return (
              <div
                key={w.cur}
                style={{
                  padding: '9px 11px',
                  borderRadius: 9,
                  background: w.cur === primaryCurrency ? 'var(--brand-soft)' : 'var(--bg-subtle)',
                  cursor: 'pointer',
                }}
                onClick={() => onChangeCurrency(w.cur)}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  <strong style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                    {meta?.flag} {w.cur}
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    Gasto mês: <strong className="mono">{formatMoney(w.spentMonth, w.cur)}</strong>
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 3 }}>
                  Saldo: <strong className="mono">{formatMoney(w.checkingTotal, w.cur)}</strong>
                  {w.cardTotal > 0 ? (
                    <span>
                      {' '}
                      · Fatura: <strong className="mono">{formatMoney(w.cardTotal, w.cur)}</strong>
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {confirmReset && (
        <section
          className="surface-tight"
          style={{
            background: 'var(--expense-soft)',
            borderColor: 'var(--expense)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <strong style={{ fontSize: 13.5, color: 'var(--expense)' }}>
              Zerar todos os números agora?
            </strong>
            <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
              Apaga lançamentos, faturas, notificações e zera saldos/metas para{' '}
              {formatMoney(0, primaryCurrency)} (sua chave do Google Gemini e moeda são mantidas).
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setConfirmReset(false)}
            >
              Cancelar
            </button>
            <button
              id="btn-confirm-zero-all"
              type="button"
              className="btn btn-danger btn-sm"
              style={{ background: 'var(--expense)', color: '#fff' }}
              onClick={() => void handleConfirmZeroAll()}
            >
              Sim, zerar tudo
            </button>
          </div>
        </section>
      )}

      {/* Top 4 KPIs in Primary Currency */}
      <section className="grid-kpi" aria-label="Indicadores principais">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Livre para Gastar (Mês)</span>
            <span className="tag tag-brand">{primaryCurrency}</span>
          </div>
          <div className={`kpi-value ${safe.safeToSpendMonth >= 0 ? 'kpi-positive' : 'kpi-negative'}`}>
            {formatMoney(safe.safeToSpendMonth, primaryCurrency)}
          </div>
          <div className="kpi-meta num">
            <strong>{formatMoney(Math.max(0, safe.safeToSpendPerDay), primaryCurrency)}/dia</strong>{' '}
            nos próximos {safe.daysLeftInMonth} dias (meta:{' '}
            {formatMoney(safe.savingsGoal, primaryCurrency)})
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Gasto no Mês</span>
            <span className="tag">{safe.budgetUtilizationPct.toFixed(0)}%</span>
          </div>
          <div className="kpi-value">{formatMoney(safe.totalSpent, primaryCurrency)}</div>
          <div className="progress-track" style={{ marginTop: 4 }}>
            <div
              className={`progress-fill ${
                safe.budgetUtilizationPct > 90
                  ? 'danger'
                  : safe.budgetUtilizationPct > 75
                    ? 'warning'
                    : ''
              }`}
              style={{ width: `${Math.min(100, safe.budgetUtilizationPct)}%` }}
            />
          </div>
          <div className="kpi-meta">
            Renda base: {formatMoney(safe.monthIncome, primaryCurrency)} · Contas futuras:{' '}
            {formatMoney(safe.committedBills, primaryCurrency)}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Faturas Abertas ({primaryCurrency})</span>
            <span className="tag">
              {accounts.filter((a) => a.type === 'credit_card').length} cartões
            </span>
          </div>
          <div className="kpi-value">{formatMoney(openCreditBills, primaryCurrency)}</div>
          <div className="kpi-meta">
            Consolidado de cartões em diferentes moedas pela taxa atual
          </div>
        </div>

        <div
          className="kpi-card"
          style={{ cursor: 'pointer' }}
          onClick={() => onNavigate('inflation')}
        >
          <div className="kpi-label">
            <span>Inflação do Seu Carrinho</span>
            <TrendingUp size={15} color="var(--warning)" />
          </div>
          <div
            className={`kpi-value ${
              inflation.overallInflationPct > 3 ? 'kpi-negative' : 'kpi-positive'
            }`}
          >
            {inflation.overallInflationPct >= 0 ? '+' : ''}
            {inflation.overallInflationPct.toFixed(1)}%
          </div>
          <div className="kpi-meta">
            {inflation.totalItemsLogged} itens de faturas ({inflation.trackedProductsCount} produtos
            comparados em {primaryCurrency})
          </div>
        </div>
      </section>

      {/* Sankey + Copilot Money "To Review" Queue */}
      <section className="grid-asymmetric">
        <div className="surface">
          <div className="surface-header">
            <div>
              <h2 className="surface-title">Fluxo de Caixa Mensal (Sankey)</h2>
              <p className="surface-caption">
                Todas as moedas convertidas para {primaryCurrency}, com divisão por item das faturas.
              </p>
            </div>
            <span className="tag tag-brand">Split por item ativo</span>
          </div>
          <SankeyChart
            income={safe.monthIncome}
            categories={breakdown.map((b) => ({ category: b.category, spent: b.spent }))}
            savingsOrRemaining={Math.max(0, safe.monthIncome - safe.totalSpent)}
            currency={primaryCurrency}
          />
        </div>

        <div className="surface">
          <div className="surface-header">
            <div>
              <h2 className="surface-title">Fila "Para Revisar"</h2>
              <p className="surface-caption">
                Compras capturadas via notificação em qualquer moeda.
              </p>
            </div>
            {pendingReview.length > 0 && (
              <button
                id="btn-approve-all-review"
                type="button"
                className="btn btn-subtle btn-sm"
                onClick={approveAllPending}
              >
                <Check size={14} />
                Aprovar todas ({pendingReview.length})
              </button>
            )}
          </div>

          {pendingReview.length === 0 ? (
            <div style={{ padding: '28px 14px', textAlign: 'center', color: 'var(--ink-muted)' }}>
              <p style={{ fontWeight: 600, color: 'var(--ink-primary)', marginBottom: 4 }}>
                Tudo revisado!
              </p>
              <p style={{ fontSize: 13 }}>
                Novas compras detectadas nas notificações (EUR, PLN, BRL, etc.) aparecerão aqui.
              </p>
            </div>
          ) : (
            <div className="row-list">
              {pendingReview.map((tx) => {
                const acc = accountMap.get(tx.accountId);
                const txCur = tx.currency ?? primaryCurrency;
                const converted = convertCurrency(tx.amount, txCur, primaryCurrency, eurRates);
                return (
                  <div key={tx.id} className="row-item" style={{ alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13.5 }}>{tx.merchant}</strong>
                        <span className="tag tag-warning">{txCur}</span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                        {formatShortDateBR(tx.date)} {tx.time ?? ''} · {acc?.name ?? 'Conta'}
                      </div>
                      <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <select
                          className="select"
                          style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                          value={tx.category}
                          onChange={(e) =>
                            changeCategoryAndLearn(tx, e.target.value as ExpenseCategory)
                          }
                          aria-label={`Categoria de ${tx.merchant}`}
                        >
                          {EXPENSE_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onNavigate('receipts')}
                        >
                          + Anexar Fatura
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        textAlign: 'right',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-end',
                        gap: 4,
                      }}
                    >
                      <span className="mono" style={{ fontWeight: 700, fontSize: 14 }}>
                        {formatMoney(tx.amount, txCur)}
                      </span>
                      {txCur !== primaryCurrency && (
                        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          ≈ {formatMoney(converted, primaryCurrency)}
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ marginTop: 4 }}
                        onClick={() => approveTransaction(tx)}
                      >
                        <Check size={14} />
                        Aprovar
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Budgets & Category Progress */}
      <section className="surface">
        <div className="surface-header">
          <div>
            <h2 className="surface-title">Orçamento por Categoria ({primaryCurrency})</h2>
            <p className="surface-caption">
              Valores reais convertidos já considerando o split de produtos das faturas.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-subtle btn-sm"
            onClick={() => onNavigate('cards')}
          >
            Ver extrato completo
            <ArrowRight size={14} />
          </button>
        </div>

        {breakdown.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--ink-muted)', padding: '12px 0' }}>
            Nenhuma despesa registrada neste mês ainda.
          </p>
        ) : (
          <div className="grid-3">
            {breakdown.slice(0, 6).map((item) => {
              const pct = item.budgetLimit > 0 ? (item.spent / item.budgetLimit) * 100 : 0;
              const color = CATEGORY_COLORS[item.category] ?? '#0F6A4B';
              return (
                <div key={item.category} className="surface-tight">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 8,
                    }}
                  >
                    <span
                      style={{
                        fontWeight: 600,
                        fontSize: 13,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                      }}
                    >
                      <span
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: '50%',
                          background: color,
                          display: 'inline-block',
                        }}
                      />
                      {item.category}
                    </span>
                    <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                      {formatMoney(item.spent, primaryCurrency)}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div
                      className={`progress-fill ${pct > 100 ? 'danger' : pct > 80 ? 'warning' : ''}`}
                      style={{
                        width: `${Math.min(100, item.budgetLimit > 0 ? pct : item.pctOfTotal)}%`,
                        background: pct <= 80 ? color : undefined,
                      }}
                    />
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 11.5,
                      color: 'var(--ink-muted)',
                      marginTop: 6,
                    }}
                  >
                    <span>{item.txCount} lançamento(s)</span>
                    <span>
                      {item.budgetLimit > 0
                        ? `Meta: ${formatMoney(item.budgetLimit, primaryCurrency)} (${pct.toFixed(0)}%)`
                        : `${item.pctOfTotal.toFixed(1)}% do total`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
