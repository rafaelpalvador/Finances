import { useEffect, useState } from 'react';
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
import {
  computeInstallmentParcelAmount,
  computeInstallmentProjections,
} from '../services/analyticsService';
import {
  convertCurrency,
  DEFAULT_EUR_RATES,
  formatMoney,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from '../services/currencyService';
import {
  ALL_CATEGORIES,
  CATEGORY_COLORS,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type SubscriptionItem,
  type Transaction,
} from '../types/finance';
import { formatDateBR, todayISO, uid } from '../utils/format';

interface CardsAndTransactionsPageProps {
  onNotify: (msg: string) => void;
}

type InnerTab = 'transactions' | 'cards' | 'subscriptions';

export function CardsAndTransactionsPage({ onNotify }: CardsAndTransactionsPageProps) {
  const accounts = useLiveQuery(() => db.accounts.toArray(), []) ?? [];
  const transactions =
    useLiveQuery(() => db.transactions.orderBy('date').reverse().toArray(), []) ?? [];
  const subscriptions = useLiveQuery(() => db.subscriptions.toArray(), []) ?? [];
  const settings = useLiveQuery(() => db.settings.get('default'));

  const primaryCurrency: CurrencyCode = settings?.primaryCurrency ?? 'EUR';
  const eurRates = settings?.exchangeRatesToEur ?? DEFAULT_EUR_RATES;

  const [tab, setTab] = useState<InnerTab>('transactions');
  const [search, setSearch] = useState('');
  const [originFilter, setOriginFilter] = useState<string>('all');
  const [currencyFilter, setCurrencyFilter] = useState<string>('all');
  const [showNewTx, setShowNewTx] = useState(false);

  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [txCurrency, setTxCurrency] = useState<CurrencyCode>(primaryCurrency);
  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [category, setCategory] = useState<ExpenseCategory>('Alimentação & Mercado');
  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState(todayISO());
  const [installments, setInstallments] = useState(1);
  const [installmentAmountMode, setInstallmentAmountMode] = useState<'total' | 'per_parcel'>('total');

  useEffect(() => {
    if (accounts.length > 0 && !accounts.some((a) => a.id === accountId)) {
      setAccountId(accounts[0].id);
      setTxCurrency(accounts[0].currency ?? primaryCurrency);
    }
  }, [accounts, accountId, primaryCurrency]);

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const creditCards = accounts.filter((a) => a.type === 'credit_card');
  const projections = computeInstallmentProjections(
    transactions,
    accounts,
    primaryCurrency,
    eurRates,
    5,
  );

  const filteredTransactions = transactions.filter((tx) => {
    if (originFilter !== 'all' && tx.origin !== originFilter) return false;
    if (currencyFilter !== 'all' && (tx.currency ?? primaryCurrency) !== currencyFilter) {
      return false;
    }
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
  const monthlySubTotal = activeSubs.reduce((s, sub) => {
    const monthlyOrig = sub.billingCycle === 'monthly' ? sub.amount : sub.amount / 12;
    return (
      s + convertCurrency(monthlyOrig, sub.currency ?? primaryCurrency, primaryCurrency, eurRates)
    );
  }, 0);

  async function handleAddTransaction(e: React.FormEvent) {
    e.preventDefault();
    const numeric = Number(amount.replace(',', '.'));
    if (!merchant.trim() || !numeric || numeric <= 0) {
      onNotify('Informe estabelecimento e valor válido.');
      return;
    }

    const isInstallment = type === 'expense' && installments > 1;
    let txAmount = Number(numeric.toFixed(2));
    let installmentTotalAmount: number | undefined;
    if (isInstallment) {
      if (installmentAmountMode === 'total') {
        installmentTotalAmount = Number(numeric.toFixed(2));
        txAmount = computeInstallmentParcelAmount(installmentTotalAmount, installments, 1);
      } else {
        txAmount = Number(numeric.toFixed(2));
        installmentTotalAmount = Number((txAmount * installments).toFixed(2));
      }
    }

    const targetAccountId = accountId || accounts[0]?.id || 'acc_revolut_eur';
    const tx: Transaction = {
      id: uid('tx'),
      type,
      amount: txAmount,
      currency: txCurrency,
      merchant: merchant.trim(),
      description:
        isInstallment && installmentTotalAmount
          ? `Parcela 1/${installments} (total ${formatMoney(installmentTotalAmount, txCurrency)})`
          : undefined,
      date,
      category: type === 'income' ? 'Salário & Receitas' : category,
      accountId: targetAccountId,
      status: 'confirmed',
      origin: 'manual',
      installmentCurrent: isInstallment ? 1 : undefined,
      installmentTotal: isInstallment ? installments : undefined,
      installmentTotalAmount,
      createdAt: new Date().toISOString(),
    };

    await db.transaction('rw', [db.transactions, db.accounts], async () => {
      await db.transactions.put(tx);
      const acc = await db.accounts.get(targetAccountId);
      if (acc) {
        const convertedForAcc = convertCurrency(
          txAmount,
          txCurrency,
          acc.currency ?? primaryCurrency,
          eurRates,
        );
        const delta =
          acc.type === 'credit_card'
            ? type === 'expense'
              ? convertedForAcc
              : -convertedForAcc
            : type === 'expense'
              ? -convertedForAcc
              : convertedForAcc;
        await db.accounts.update(acc.id, { balance: Number((acc.balance + delta).toFixed(2)) });
      }
    });

    setMerchant('');
    setAmount('');
    setInstallments(1);
    setInstallmentAmountMode('total');
    setShowNewTx(false);
    onNotify(
      isInstallment && installmentTotalAmount
        ? `Compra parcelada salva: ${installments}x de ${formatMoney(txAmount, txCurrency)} (total ${formatMoney(installmentTotalAmount, txCurrency)}).`
        : `Lançamento de ${formatMoney(txAmount, txCurrency)} salvo.`,
    );
  }

  async function deleteTransaction(tx: Transaction) {
    await db.transaction('rw', [db.transactions, db.accounts], async () => {
      await db.transactions.delete(tx.id);
      const acc = await db.accounts.get(tx.accountId);
      if (acc) {
        const convertedForAcc = convertCurrency(
          tx.amount,
          tx.currency ?? primaryCurrency,
          acc.currency ?? primaryCurrency,
          eurRates,
        );
        const reverseDelta =
          acc.type === 'credit_card'
            ? tx.type === 'expense'
              ? -convertedForAcc
              : convertedForAcc
            : tx.type === 'expense'
              ? convertedForAcc
              : -convertedForAcc;
        await db.accounts.update(acc.id, {
          balance: Number((acc.balance + reverseDelta).toFixed(2)),
        });
      }
    });
    onNotify(`Transação "${tx.merchant}" removida e saldo atualizado.`);
  }

  function openNewTxForm(nextType: 'income' | 'expense') {
    setType(nextType);
    if (nextType === 'income') {
      const checking =
        accounts.find((a) => a.type !== 'credit_card' && a.currency === primaryCurrency) ??
        accounts.find((a) => a.type !== 'credit_card');
      if (checking) {
        setAccountId(checking.id);
        setTxCurrency(checking.currency ?? primaryCurrency);
      }
      setCategory('Salário & Receitas');
    } else {
      setCategory('Alimentação & Mercado');
    }
    setShowNewTx(true);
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
            Lançamentos multi-moeda (original + convertido em {primaryCurrency}), faturas de cartões
            e Radar de Assinaturas.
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
            id="btn-add-income-cards"
            type="button"
            className="btn btn-primary"
            onClick={() => openNewTxForm('income')}
          >
            <Plus size={16} />
            Adicionar Dinheiro
          </button>
          <button
            id="btn-add-expense-cards"
            type="button"
            className="btn btn-secondary"
            onClick={() => openNewTxForm('expense')}
          >
            <Plus size={16} />
            Novo Gasto
          </button>
        </div>
      </header>

      {showNewTx && (
        <form onSubmit={handleAddTransaction} className="surface stack-sm">
          <h2 className="surface-title">Lançamento Manual Multi-Moeda</h2>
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
                placeholder="Ex: Pingo Doce, Biedronka, Salário"
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                required
              />
            </label>
            <div className="grid-2" style={{ gap: 8 }}>
              <label className="field">
                <span className="field-label">Valor</span>
                <input
                  className="input mono"
                  placeholder="0,00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Moeda</span>
                <select
                  className="select"
                  value={txCurrency}
                  onChange={(e) => setTxCurrency(e.target.value as CurrencyCode)}
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.code}
                    </option>
                  ))}
                </select>
              </label>
            </div>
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
                onChange={(e) => {
                  const id = e.target.value;
                  setAccountId(id);
                  const chosen = accountMap.get(id);
                  if (chosen?.currency) setTxCurrency(chosen.currency);
                }}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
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
          {type === 'expense' && installments > 1 && (
            <div
              className="surface-tight"
              style={{
                background: 'var(--bg-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <label className="field" style={{ flex: '1 1 220px' }}>
                <span className="field-label">O valor digitado acima é:</span>
                <select
                  className="select"
                  value={installmentAmountMode}
                  onChange={(e) =>
                    setInstallmentAmountMode(e.target.value as 'total' | 'per_parcel')
                  }
                >
                  <option value="total">Valor total da compra (dividir em {installments}x)</option>
                  <option value="per_parcel">Valor de cada parcela mensal</option>
                </select>
              </label>
              {(() => {
                const n = Number(amount.replace(',', '.'));
                if (!Number.isFinite(n) || n <= 0) return null;
                const parcelVal =
                  installmentAmountMode === 'total'
                    ? computeInstallmentParcelAmount(n, installments, 1)
                    : Number(n.toFixed(2));
                const totalVal =
                  installmentAmountMode === 'total'
                    ? Number(n.toFixed(2))
                    : Number((n * installments).toFixed(2));
                return (
                  <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                    Fatura mensal:{' '}
                    <strong className="mono">{formatMoney(parcelVal, txCurrency)}/mês</strong> ·
                    Total: <strong className="mono">{formatMoney(totalVal, txCurrency)}</strong>
                  </div>
                );
              })()}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setShowNewTx(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              Salvar Lançamento
            </button>
          </div>
        </form>
      )}

      {/* TAB 1: Unified Multi-Currency Ledger */}
      {tab === 'transactions' && (
        <section className="surface stack-sm">
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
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
                placeholder="Buscar por estabelecimento, categoria..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              className="select"
              style={{ width: 'auto' }}
              value={currencyFilter}
              onChange={(e) => setCurrencyFilter(e.target.value)}
            >
              <option value="all">Todas as moedas</option>
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.code}
                </option>
              ))}
            </select>
            <select
              className="select"
              style={{ width: 'auto' }}
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value)}
            >
              <option value="all">Todas as origens</option>
              <option value="merged">Notificação + Fatura</option>
              <option value="notification">Apenas Notificação</option>
              <option value="receipt">Apenas Fatura</option>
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
                  const txCur = tx.currency ?? primaryCurrency;
                  const converted = convertCurrency(tx.amount, txCur, primaryCurrency, eurRates);
                  return (
                    <tr key={tx.id}>
                      <td className="mono" style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                        {formatDateBR(tx.date)}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {tx.merchant}
                          <span className="tag">{txCur}</span>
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
                                {sp.category}: {formatMoney(sp.amount, txCur)} ({sp.itemCount}{' '}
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
                            <ReceiptText size={11} /> Notif + Fatura
                          </span>
                        )}
                        {tx.origin === 'notification' && <span className="tag tag-info">Notificação</span>}
                        {tx.origin === 'receipt' && <span className="tag tag-brand">Fatura</span>}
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
                        <div>
                          {tx.type === 'income' || tx.type === 'refund' ? '+' : '-'}
                          {formatMoney(tx.amount, txCur)}
                        </div>
                        {txCur !== primaryCurrency && (
                          <div style={{ fontSize: 10.5, fontWeight: 400, color: 'var(--ink-muted)' }}>
                            ≈ {formatMoney(converted, primaryCurrency)}
                          </div>
                        )}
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

      {/* TAB 2: Multi-Currency Credit Cards & Installments */}
      {tab === 'cards' && (
        <div className="stack-md">
          <div className="grid-2">
            {creditCards.map((card) => {
              const cardCur = card.currency ?? primaryCurrency;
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
                        <span className="tag tag-info">{cardCur}</span>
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
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Fatura Aberta ({cardCur})</div>
                      <div className="kpi-value">{formatMoney(card.balance, cardCur)}</div>
                      {cardCur !== primaryCurrency && (
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          ≈{' '}
                          {formatMoney(
                            convertCurrency(card.balance, cardCur, primaryCurrency, eurRates),
                            primaryCurrency,
                          )}
                        </div>
                      )}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Limite Disponível</div>
                      <div className="mono" style={{ fontWeight: 600, color: 'var(--brand)' }}>
                        {formatMoney(available, cardCur)}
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
                <h2 className="surface-title">
                  Projeção de Compras Parceladas ({primaryCurrency})
                </h2>
                <p className="surface-caption">
                  Parcelas em qualquer moeda convertidas automaticamente para {primaryCurrency}.
                </p>
              </div>
            </div>

            <div className="grid-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              {projections.map((p) => (
                <div key={p.monthKey} className="surface-tight stack-sm">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{p.monthLabel}</strong>
                    <span className="mono" style={{ fontWeight: 700 }}>
                      {formatMoney(p.total, primaryCurrency)}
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
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '64%' }}>
                            {it.merchant} ({it.installmentLabel})
                          </span>
                          <span className="mono">
                            {formatMoney(it.originalAmount, it.originalCurrency)}
                          </span>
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

      {/* TAB 3: Multi-Currency Subscriptions Radar */}
      {tab === 'subscriptions' && (
        <div className="stack-md">
          <div className="grid-3">
            <div className="kpi-card">
              <div className="kpi-label">Custo Mensal ({primaryCurrency})</div>
              <div className="kpi-value">{formatMoney(monthlySubTotal, primaryCurrency)}</div>
              <div className="kpi-meta">{activeSubs.length} serviços recorrentes ativos</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Impacto Anual Projetado</div>
              <div className="kpi-value">{formatMoney(monthlySubTotal * 12, primaryCurrency)}</div>
              <div className="kpi-meta">Total em 12 meses convertido para {primaryCurrency}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Alertas de Reajuste</div>
              <div className="kpi-value kpi-warning">
                {activeSubs.filter((s) => s.previousAmount && s.amount > s.previousAmount).length}
              </div>
              <div className="kpi-meta">Serviços que ficaram mais caros</div>
            </div>
          </div>

          <section className="surface">
            <div className="surface-header">
              <div>
                <h2 className="surface-title">Radar de Assinaturas & Recorrências</h2>
                <p className="surface-caption">
                  Acompanhe assinaturas em Euro, Złoty, Real ou Dólar num único lugar.
                </p>
              </div>
            </div>

            <div className="row-list">
              {subscriptions.map((sub) => {
                const subCur = sub.currency ?? primaryCurrency;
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
                        <span className="tag">{subCur}</span>
                        {hiked && (
                          <span className="tag tag-expense">
                            <AlertTriangle size={11} /> Subiu +{hikePct.toFixed(1)}%
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                        Próxima cobrança: {formatDateBR(sub.nextBillingDate)} · {acc?.name ?? 'Conta'}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <div style={{ textAlign: 'right' }}>
                        <div className="mono" style={{ fontWeight: 700, fontSize: 14.5 }}>
                          {formatMoney(sub.amount, subCur)}
                        </div>
                        {subCur !== primaryCurrency && (
                          <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                            ≈{' '}
                            {formatMoney(
                              convertCurrency(sub.amount, subCur, primaryCurrency, eurRates),
                              primaryCurrency,
                            )}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className={`btn btn-sm ${sub.active ? 'btn-secondary' : 'btn-primary'}`}
                        onClick={() => void toggleSubscription(sub)}
                      >
                        {sub.active ? 'Cancelar' : 'Reativar'}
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
