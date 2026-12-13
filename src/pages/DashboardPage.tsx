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
  CATEGORY_COLORS,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type Transaction,
} from '../types/finance';
import { formatBRL, formatShortDateBR, normalizeText } from '../utils/format';
import { SankeyChart } from '../components/SankeyChart';
import type { NavTab } from '../components/Layout';

interface DashboardPageProps {
  onNavigate: (tab: NavTab) => void;
  onNotify: (msg: string) => void;
}

export function DashboardPage({ onNavigate, onNotify }: DashboardPageProps) {
  const [confirmReset, setConfirmReset] = useState(false);

  const accounts = useLiveQuery(() => db.accounts.toArray(), []) ?? [];
  const transactions = useLiveQuery(() => db.transactions.toArray(), []) ?? [];
  const subscriptions = useLiveQuery(() => db.subscriptions.toArray(), []) ?? [];
  const budgets = useLiveQuery(() => db.budgets.toArray(), []) ?? [];
  const receiptItems = useLiveQuery(() => db.receiptItems.toArray(), []) ?? [];
  const settings = useLiveQuery(() => db.settings.get('default'));

  const safe = computeSafeToSpend({
    transactions,
    subscriptions,
    expectedIncome: settings?.monthlyExpectedIncome ?? 0,
    savingsGoal: settings?.savingsGoalMonthly ?? 0,
  });

  const breakdown = computeCategoryBreakdown(transactions, budgets);
  const inflation = computePersonalInflation(receiptItems);

  const pendingReview = transactions
    .filter((t) => t.status === 'pending_review')
    .sort((a, b) => b.date.localeCompare(a.date));

  const openCreditBills = accounts
    .filter((a) => a.type === 'credit_card')
    .reduce((s, a) => s + a.balance, 0);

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
            Fluxo de caixa, compras capturadas de notificações e inteligência de notas fiscais.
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
            Enviar Foto de NF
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
              Apaga lançamentos, notas, notificações e zera faturas/saldos/metas para R$ 0,00 (sua
              chave do Google Gemini é mantida).
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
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

      {/* Top 4 KPIs (Quicken Simplifi Safe-to-Spend + Destrincha Inflation + Cards) */}
      <section className="grid-kpi" aria-label="Indicadores principais">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Livre para Gastar (Mês)</span>
            <span className="tag tag-brand">Simplifi</span>
          </div>
          <div className={`kpi-value ${safe.safeToSpendMonth >= 0 ? 'kpi-positive' : 'kpi-negative'}`}>
            {formatBRL(safe.safeToSpendMonth)}
          </div>
          <div className="kpi-meta num">
            <strong>{formatBRL(Math.max(0, safe.safeToSpendPerDay))}/dia</strong> nos próximos{' '}
            {safe.daysLeftInMonth} dias (já descontando meta de {formatBRL(safe.savingsGoal)})
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Gasto no Mês</span>
            <span className="tag">{safe.budgetUtilizationPct.toFixed(0)}%</span>
          </div>
          <div className="kpi-value">{formatBRL(safe.totalSpent)}</div>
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
            Renda base: {formatBRL(safe.monthIncome)} · Contas futuras: {formatBRL(safe.committedBills)}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Faturas de Cartão Abertas</span>
            <span className="tag">{accounts.filter((a) => a.type === 'credit_card').length} cartões</span>
          </div>
          <div className="kpi-value">{formatBRL(openCreditBills)}</div>
          <div className="kpi-meta">
            Inclui compras parceladas e notificações capturadas no mês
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
            Baseado em {inflation.totalItemsLogged} itens de NF ({inflation.trackedProductsCount}{' '}
            produtos comparados)
          </div>
        </div>
      </section>

      {/* Main Asymmetric Section: Copilot Money "To Review" Queue + Monarch Sankey */}
      <section className="grid-asymmetric">
        <div className="surface">
          <div className="surface-header">
            <div>
              <h2 className="surface-title">Fluxo de Caixa Mensal (Sankey)</h2>
              <p className="surface-caption">
                Para onde sua renda está indo — incluindo divisão automática por produto das NFs.
              </p>
            </div>
            <span className="tag tag-brand">Split por item ativo</span>
          </div>
          <SankeyChart
            income={safe.monthIncome}
            categories={breakdown.map((b) => ({ category: b.category, spent: b.spent }))}
            savingsOrRemaining={Math.max(0, safe.monthIncome - safe.totalSpent)}
          />
        </div>

        <div className="surface">
          <div className="surface-header">
            <div>
              <h2 className="surface-title">Fila "Para Revisar"</h2>
              <p className="surface-caption">
                Compras capturadas via notificação aguardando aprovação ou vínculo com NF.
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
            <div
              style={{
                padding: '28px 14px',
                textAlign: 'center',
                color: 'var(--ink-muted)',
              }}
            >
              <p style={{ fontWeight: 600, color: 'var(--ink-primary)', marginBottom: 4 }}>
                Tudo revisado!
              </p>
              <p style={{ fontSize: 13 }}>
                Novas compras detectadas nas notificações do celular aparecerão aqui.
              </p>
            </div>
          ) : (
            <div className="row-list">
              {pendingReview.map((tx) => {
                const acc = accountMap.get(tx.accountId);
                return (
                  <div key={tx.id} className="row-item" style={{ alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13.5 }}>{tx.merchant}</strong>
                        <span className="tag tag-warning">Notificação</span>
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
                          title="Subir foto da Nota Fiscal para vincular itens a esta compra"
                        >
                          + Anexar NF
                        </button>
                      </div>
                    </div>

                    <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
                      <span className="mono" style={{ fontWeight: 700, fontSize: 14 }}>
                        {formatBRL(tx.amount)}
                      </span>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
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
            <h2 className="surface-title">Orçamento por Categoria</h2>
            <p className="surface-caption">
              Valores reais já considerando a separação automática de itens dentro das Notas Fiscais.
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

        <div className="grid-3">
          {breakdown.slice(0, 6).map((item) => {
            const pct = item.budgetLimit > 0 ? (item.spent / item.budgetLimit) * 100 : 0;
            const color = CATEGORY_COLORS[item.category] ?? '#0F6A4B';
            return (
              <div key={item.category} className="surface-tight">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 7 }}>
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
                    {formatBRL(item.spent)}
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
                      ? `Meta: ${formatBRL(item.budgetLimit)} (${pct.toFixed(0)}%)`
                      : `${item.pctOfTotal.toFixed(1)}% do total`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
