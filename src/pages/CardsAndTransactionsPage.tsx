import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  CreditCard,
  Plus,
  ReceiptText,
  Repeat,
  Search,
  Trash2,
} from 'lucide-react';
import { db } from '../db/database';
import { computeInstallmentProjections } from '../services/analyticsService';
import {
  ALL_CATEGORIES,
  CATEGORY_COLORS,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type SubscriptionItem,
  type Transaction,
} from '../types/finance';
import { formatBRL, formatDateBR, todayISO, uid } from '../utils/format';

interface CardsAndTransactionsPageProps {
  onNotify: (msg: string) => void;
}

type InnerTab = 'transactions' | 'cards' | 'subscriptions';

export function CardsAndTransactionsPage({ onNotify }: CardsAndTransactionsPageProps) {
  const [tab, setTab] = useState<InnerTab>('transactions');
  const [search, setSearch] = useState('');
  const [originFilter, setOriginFilter] = useState<string>('all');
  const [showNewTx, setShowNewTx] = useState(false);

  // Manual quick entry state
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [category, setCategory] = useState<ExpenseCategory>('Alimentação & Mercado');
  const [accountId, setAccountId] = useState('acc_nubank_cc');
  const [date, setDate] = useState(todayISO());
  const [installments, setInstallments] = useState(1);

  const accounts = useLiveQuery(() => db.accounts.toArray(), []) ?? [];
  const transactions =
    useLiveQuery(() => db.transactions.orderBy('date').reverse().toArray(), []) ?? [];
  const subscriptions = useLiveQuery(() => db.subscriptions.toArray(), []) ?? [];

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const creditCards = accounts.filter((a) => a.type === 'credit_card');
  const projections = computeInstallmentProjections(transactions, accounts, 5);

  const filteredTransactions = transactions.filter((tx) => {
    if (originFilter !== 'all' && tx.origin !== originFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        tx.merchant.toLowerCase().includes(q) ||
        tx.category.toLowerCase().includes(q) ||
        (tx.description ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeSubs = subscriptions.filter((s) => s.active);
  const monthlySubTotal = activeSubs.reduce(
    (s, sub) => s + (sub.billingCycle === 'monthly' ? sub.amount : sub.amount / 12),
    0,
  );

  async function handleAddTransaction(e: React.FormEvent) {
    e.preventDefault();
    const numeric = Number(amount.replace(',', '.'));
    if (!merchant.trim() || !numeric || numeric <= 0) {
      onNotify('Informe estabelecimento e valor válido.');
      return;
    }

    const tx: Transaction = {
      id: uid('tx'),
      type,
      amount: numeric,
      merchant: merchant.trim(),
      date,
      category: type === 'income' ? 'Salário & Receitas' : category,
      accountId: accountId || accounts[0]?.id || 'acc_inter_checking',
      status: 'confirmed',
      origin: 'manual',
      installmentCurrent: installments > 1 ? 1 : undefined,
      installmentTotal: installments > 1 ? installments : undefined,
      createdAt: new Date().toISOString(),
    };

    await db.transaction('rw', [db.transactions, db.accounts], async () => {
      await db.transactions.put(tx);
      const acc = await db.accounts.get(tx.accountId);
      if (acc) {
        const delta =
          acc.type === 'credit_card'
            ? type === 'expense'
              ? numeric
              : -numeric
            : type === 'expense'
              ? -numeric
              : numeric;
        await db.accounts.update(acc.id, { balance: Number((acc.balance + delta).toFixed(2)) });
      }
    });

    setMerchant('');
    setAmount('');
    setInstallments(1);
    setShowNewTx(false);
    onNotify('Lançamento registrado com sucesso.');
  }

  async function deleteTransaction(tx: Transaction) {
    await db.transactions.delete(tx.id);
    onNotify(`Transação "${tx.merchant}" removida.`);
  }

  async function toggleSubscription(sub: SubscriptionItem) {
    await db.subscriptions.update(sub.id, { active: !sub.active });
    onNotify(sub.active ? `${sub.name} marcada como cancelada.` : `${sub.name} reativada.`);
  }

  return (
    <div className="stack-md">
      <header className="page-header">
        <div>
          <h1 className="page-title">Cartões, Extrato & Assinaturas</h1>
          <p className="page-subtitle">
            Gestão de faturas e parcelas brasileiras (Mobills), extrato unificado e Radar de
            Assinaturas (Rocket Money).
          </p>
        </div>
        <div className="header-actions">
          <div className="segmented-tabs" role="tablist">
            <button
              type="button"
              className={`segmented-tab ${tab === 'transactions' ? 'active' : ''}`}
              onClick={() => setTab('transactions')}
            >
              Extrato ({transactions.length})
            </button>
            <button
              type="button"
              className={`segmented-tab ${tab === 'cards' ? 'active' : ''}`}
              onClick={() => setTab('cards')}
            >
              Cartões & Parcelas
            </button>
            <button
              type="button"
              className={`segmented-tab ${tab === 'subscriptions' ? 'active' : ''}`}
              onClick={() => setTab('subscriptions')}
            >
              Assinaturas ({activeSubs.length})
            </button>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowNewTx((v) => !v)}
          >
            <Plus size={16} />
            Novo Lançamento
          </button>
        </div>
      </header>

      {showNewTx && (
        <form onSubmit={handleAddTransaction} className="surface stack-sm">
          <h2 className="surface-title">Lançamento Manual Rápido</h2>
          <div className="grid-3">
            <label className="field">
              <span className="field-label">Tipo</span>
              <select
                className="select"
                value={type}
                onChange={(e) => setType(e.target.value as 'expense' | 'income')}
              >
                <option value="expense">Despesa</option>
                <option value="income">Receita</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Estabelecimento / Descrição</span>
              <input
                className="input"
                placeholder="Ex: Mercado, Freelance, Farmácia"
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Valor da Parcela / Total (R$)</span>
              <input
                className="input mono"
                placeholder="0,00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Categoria</span>
              <select
                className="select"
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              >
                {(type === 'income' ? ALL_CATEGORIES : EXPENSE_CATEGORIES).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Conta / Cartão</span>
              <select
                className="select"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid-2" style={{ gap: 10 }}>
              <label className="field">
                <span className="field-label">Data</span>
                <input
                  type="date"
                  className="input"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">Parcelas</span>
                <input
                  type="number"
                  min={1}
                  max={48}
                  className="input"
                  value={installments}
                  onChange={(e) => setInstallments(Math.max(1, Number(e.target.value) || 1))}
                />
              </label>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setShowNewTx(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              Salvar Lançamento
            </button>
          </div>
        </form>
      )}

      {/* TAB 1: Unified Ledger */}
      {tab === 'transactions' && (
        <section className="surface stack-sm">
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
              <Search
                size={15}
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--ink-muted)',
                }}
              />
              <input
                className="input"
                style={{ paddingLeft: 34 }}
                placeholder="Buscar por estabelecimento, categoria ou observação..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              className="select"
              style={{ width: 'auto' }}
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value)}
            >
              <option value="all">Todas as origens</option>
              <option value="merged">Notificação + NF (Vinculada)</option>
              <option value="notification">Apenas Notificação</option>
              <option value="receipt">Apenas Nota Fiscal</option>
              <option value="manual">Manual</option>
            </select>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Estabelecimento & Detalhes</th>
                  <th>Conta / Cartão</th>
                  <th>Origem</th>
                  <th className="text-right">Valor</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filteredTransactions.map((tx) => {
                  const acc = accountMap.get(tx.accountId);
                  return (
                    <tr key={tx.id}>
                      <td className="mono" style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                        {formatDateBR(tx.date)}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {tx.merchant}
                          {tx.installmentTotal && tx.installmentTotal > 1 && (
                            <span className="tag tag-info">
                              {tx.installmentCurrent}/{tx.installmentTotal}x
                            </span>
                          )}
                          {tx.status === 'pending_review' && (
                            <span className="tag tag-warning">Revisar</span>
                          )}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                          {tx.category}
                          {tx.description ? ` · ${tx.description}` : ''}
                        </div>
                        {tx.categorySplits && tx.categorySplits.length > 1 && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                            {tx.categorySplits.map((sp) => (
                              <span
                                key={sp.category}
                                className="tag"
                                style={{
                                  borderLeft: `3px solid ${CATEGORY_COLORS[sp.category] ?? '#0F6A4B'}`,
                                  borderRadius: 4,
                                }}
                              >
                                {sp.category}: {formatBRL(sp.amount)} ({sp.itemCount}{' '}
                                {sp.itemCount === 1 ? 'item' : 'itens'})
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: 12.5 }}>{acc?.name ?? '—'}</td>
                      <td>
                        {tx.origin === 'merged' && (
                          <span className="tag tag-brand">
                            <ReceiptText size={11} /> Notif + NF
                          </span>
                        )}
                        {tx.origin === 'notification' && <span className="tag tag-info">Notificação</span>}
                        {tx.origin === 'receipt' && <span className="tag tag-brand">Nota Fiscal</span>}
                        {tx.origin === 'manual' && <span className="tag">Manual</span>}
                      </td>
                      <td
                        className="text-right mono"
                        style={{
                          fontWeight: 700,
                          color:
                            tx.type === 'income' || tx.type === 'refund'
                              ? 'var(--brand)'
                              : 'var(--ink-primary)',
                        }}
                      >
                        {tx.type === 'income' || tx.type === 'refund' ? '+' : '-'}
                        {formatBRL(tx.amount)}
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          className="btn-icon"
                          title="Excluir transação"
                          onClick={() => void deleteTransaction(tx)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 2: Credit Cards & Installment Projections (BR style) */}
      {tab === 'cards' && (
        <div className="stack-md">
          <div className="grid-2">
            {creditCards.map((card) => {
              const limit = card.creditLimit ?? 1;
              const usagePct = Math.min(100, (card.balance / limit) * 100);
              const available = Math.max(0, limit - card.balance);
              return (
                <div key={card.id} className="surface stack-sm">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <CreditCard size={18} color="var(--brand)" />
                        <h3 className="surface-title">{card.name}</h3>
                      </div>
                      <p className="surface-caption">
                        Final {card.last4 ?? '••••'} · Fecha dia {card.closingDay ?? 25} · Vence dia{' '}
                        {card.dueDay ?? 5}
                      </p>
                    </div>
                    <span className="tag">{usagePct.toFixed(0)}% usado</span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 6 }}>
                    <div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Fatura Atual Aberta</div>
                      <div className="kpi-value">{formatBRL(card.balance)}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Limite Disponível</div>
                      <div className="mono" style={{ fontWeight: 600, color: 'var(--brand)' }}>
                        {formatBRL(available)}
                      </div>
                    </div>
                  </div>

                  <div className="progress-track">
                    <div
                      className={`progress-fill ${usagePct > 85 ? 'danger' : usagePct > 65 ? 'warning' : ''}`}
                      style={{ width: `${usagePct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <section className="surface">
            <div className="surface-header">
              <div>
                <h2 className="surface-title">Projeção de Compras Parceladas (Próximos 5 Meses)</h2>
                <p className="surface-caption">
                  Visualize o valor já comprometido nas próximas faturas com parcelas ativas.
                </p>
              </div>
            </div>

            <div className="grid-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              {projections.map((p) => (
                <div key={p.monthKey} className="surface-tight stack-sm">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{p.monthLabel}</strong>
                    <span className="mono" style={{ fontWeight: 700 }}>
                      {formatBRL(p.total)}
                    </span>
                  </div>
                  <div className="stack-sm" style={{ gap: 6 }}>
                    {p.items.length === 0 ? (
                      <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Sem parcelas</span>
                    ) : (
                      p.items.map((it, idx) => (
                        <div
                          key={`${p.monthKey}-${idx}`}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: 12,
                            color: 'var(--ink-secondary)',
                          }}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '68%' }}>
                            {it.merchant} ({it.installmentLabel})
                          </span>
                          <span className="mono">{formatBRL(it.amount)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Subscription Radar (Rocket Money inspired) */}
      {tab === 'subscriptions' && (
        <div className="stack-md">
          <div className="grid-3">
            <div className="kpi-card">
              <div className="kpi-label">Custo Mensal em Assinaturas</div>
              <div className="kpi-value">{formatBRL(monthlySubTotal)}</div>
              <div className="kpi-meta">{activeSubs.length} serviços recorrentes ativos</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Impacto Anual Projetado</div>
              <div className="kpi-value">{formatBRL(monthlySubTotal * 12)}</div>
              <div className="kpi-meta">Total em 12 meses se todas permanecerem ativas</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Alertas de Reajuste Detectados</div>
              <div className="kpi-value kpi-warning">
                {activeSubs.filter((s) => s.previousAmount && s.amount > s.previousAmount).length}
              </div>
              <div className="kpi-meta">Serviços que ficaram mais caros recentemente</div>
            </div>
          </div>

          <section className="surface">
            <div className="surface-header">
              <div>
                <h2 className="surface-title">Radar de Assinaturas & Recorrências</h2>
                <p className="surface-caption">
                  Acompanhe renovações automáticas e aumentos silenciosos de preço.
                </p>
              </div>
            </div>

            <div className="row-list">
              {subscriptions.map((sub) => {
                const hiked = sub.previousAmount && sub.amount > sub.previousAmount;
                const hikePct =
                  hiked && sub.previousAmount
                    ? ((sub.amount - sub.previousAmount) / sub.previousAmount) * 100
                    : 0;
                const acc = accountMap.get(sub.accountId);
                return (
                  <div key={sub.id} className="row-item" style={{ opacity: sub.active ? 1 : 0.55 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <Repeat size={15} color="var(--brand)" />
                        <strong style={{ fontSize: 14 }}>{sub.name}</strong>
                        {hiked && (
                          <span className="tag tag-expense">
                            <AlertTriangle size={11} /> Subiu +{hikePct.toFixed(1)}% (era{' '}
                            {formatBRL(sub.previousAmount!)})
                          </span>
                        )}
                        {!sub.active && <span className="tag">Cancelada</span>}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                        Próxima cobrança: {formatDateBR(sub.nextBillingDate)} · {acc?.name ?? 'Conta'} ·{' '}
                        {sub.category}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <div style={{ textAlign: 'right' }}>
                        <div className="mono" style={{ fontWeight: 700, fontSize: 14.5 }}>
                          {formatBRL(sub.amount)}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          /{sub.billingCycle === 'monthly' ? 'mês' : 'ano'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`btn btn-sm ${sub.active ? 'btn-secondary' : 'btn-primary'}`}
                        onClick={() => void toggleSubscription(sub)}
                      >
                        {sub.active ? 'Marcar cancelada' : 'Reativar'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
