import {
  convertCurrency,
  DEFAULT_EUR_RATES,
  type CurrencyCode,
} from './currencyService';
import type {
  Account,
  BudgetGoal,
  ExpenseCategory,
  ReceiptItem,
  SubscriptionItem,
  Transaction,
} from '../types/finance';
import { normalizeText, todayISO } from '../utils/format';

export interface ProductPriceInsight {
  key: string;
  normalizedName: string;
  category: ExpenseCategory;
  unit: string;
  occurrences: number;
  firstPrice: number; // in primaryCurrency
  latestPrice: number; // in primaryCurrency
  minPrice: number; // in primaryCurrency
  maxPrice: number; // in primaryCurrency
  avgPrice: number; // in primaryCurrency
  changePct: number;
  cheapestStore: string;
  latestStore: string;
  latestDate: string;
  history: {
    date: string;
    price: number; // converted to primaryCurrency
    originalPrice: number;
    originalCurrency: CurrencyCode;
    store: string;
    quantity: number;
  }[];
}

export interface MarketDuelEntry {
  storeName: string;
  wins: number;
  itemsCompared: number;
  avgBasketDiffPct: number;
  totalSpent: number; // converted to primaryCurrency
}

export interface PersonalInflationSummary {
  overallInflationPct: number;
  trackedProductsCount: number;
  totalItemsLogged: number;
  products: ProductPriceInsight[];
  marketDuel: MarketDuelEntry[];
}

export function computePersonalInflation(
  items: ReceiptItem[],
  primaryCurrency: CurrencyCode = 'EUR',
  eurRates: Record<string, number> = DEFAULT_EUR_RATES,
): PersonalInflationSummary {
  const groups = new Map<string, ReceiptItem[]>();

  for (const item of items) {
    const key = normalizeText(item.normalizedName);
    if (!key) continue;
    const arr = groups.get(key) ?? [];
    arr.push(item);
    groups.set(key, arr);
  }

  const products: ProductPriceInsight[] = [];
  let weightedPrev = 0;
  let weightedCurr = 0;
  let trackedWithHistory = 0;

  for (const [key, list] of groups.entries()) {
    const sorted = [...list].sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
    const converted = sorted.map((it) => {
      const origCur = it.currency ?? primaryCurrency;
      return {
        item: it,
        priceInPrimary: convertCurrency(it.unitPrice, origCur, primaryCurrency, eurRates),
        origCur,
      };
    });

    const prices = converted.map((c) => c.priceInPrimary);
    const first = converted[0];
    const latest = converted[converted.length - 1];
    const minEntry = converted.reduce(
      (best, cur) => (cur.priceInPrimary < best.priceInPrimary ? cur : best),
      converted[0],
    );
    const maxPrice = Math.max(...prices);
    const avgPrice = prices.reduce((s, p) => s + p, 0) / prices.length;
    const changePct =
      converted.length >= 2 && first.priceInPrimary > 0
        ? ((latest.priceInPrimary - first.priceInPrimary) / first.priceInPrimary) * 100
        : 0;

    if (converted.length >= 2) {
      trackedWithHistory += 1;
      weightedPrev += first.priceInPrimary;
      weightedCurr += latest.priceInPrimary;
    }

    products.push({
      key,
      normalizedName: latest.item.normalizedName,
      category: latest.item.category,
      unit: latest.item.unit,
      occurrences: converted.length,
      firstPrice: first.priceInPrimary,
      latestPrice: latest.priceInPrimary,
      minPrice: minEntry.priceInPrimary,
      maxPrice,
      avgPrice,
      changePct,
      cheapestStore: minEntry.item.storeName,
      latestStore: latest.item.storeName,
      latestDate: latest.item.purchaseDate,
      history: converted.map((c) => ({
        date: c.item.purchaseDate,
        price: Number(c.priceInPrimary.toFixed(2)),
        originalPrice: c.item.unitPrice,
        originalCurrency: c.origCur,
        store: c.item.storeName,
        quantity: c.item.quantity,
      })),
    });
  }

  const storeStats = new Map<
    string,
    { wins: number; itemsCompared: number; diffSum: number; totalSpent: number }
  >();

  for (const item of items) {
    const st = storeStats.get(item.storeName) ?? {
      wins: 0,
      itemsCompared: 0,
      diffSum: 0,
      totalSpent: 0,
    };
    st.totalSpent += convertCurrency(
      item.totalPrice,
      item.currency ?? primaryCurrency,
      primaryCurrency,
      eurRates,
    );
    storeStats.set(item.storeName, st);
  }

  for (const product of products) {
    const byStore = new Map<string, number[]>();
    for (const h of product.history) {
      const arr = byStore.get(h.store) ?? [];
      arr.push(h.price);
      byStore.set(h.store, arr);
    }
    if (byStore.size >= 2) {
      const storeAvgs = Array.from(byStore.entries()).map(([store, arr]) => ({
        store,
        avg: arr.reduce((a, b) => a + b, 0) / arr.length,
      }));
      const overallAvg = storeAvgs.reduce((s, x) => s + x.avg, 0) / storeAvgs.length;
      storeAvgs.sort((a, b) => a.avg - b.avg);
      const winner = storeAvgs[0].store;

      for (const sa of storeAvgs) {
        const entry = storeStats.get(sa.store);
        if (!entry) continue;
        entry.itemsCompared += 1;
        if (sa.store === winner) entry.wins += 1;
        if (overallAvg > 0) {
          entry.diffSum += ((sa.avg - overallAvg) / overallAvg) * 100;
        }
      }
    }
  }

  const marketDuel: MarketDuelEntry[] = Array.from(storeStats.entries())
    .map(([storeName, s]) => ({
      storeName,
      wins: s.wins,
      itemsCompared: s.itemsCompared,
      avgBasketDiffPct: s.itemsCompared > 0 ? s.diffSum / s.itemsCompared : 0,
      totalSpent: s.totalSpent,
    }))
    .sort((a, b) => a.avgBasketDiffPct - b.avgBasketDiffPct);

  const overallInflationPct =
    weightedPrev > 0 ? ((weightedCurr - weightedPrev) / weightedPrev) * 100 : 0;

  products.sort(
    (a, b) => b.occurrences - a.occurrences || Math.abs(b.changePct) - Math.abs(a.changePct),
  );

  return {
    overallInflationPct,
    trackedProductsCount: trackedWithHistory,
    totalItemsLogged: items.length,
    products,
    marketDuel,
  };
}

export interface SafeToSpendSummary {
  monthIncome: number;
  committedBills: number;
  savingsGoal: number;
  spentVariable: number;
  totalSpent: number;
  safeToSpendMonth: number;
  safeToSpendPerDay: number;
  daysLeftInMonth: number;
  budgetUtilizationPct: number;
}

export function computeSafeToSpend(params: {
  transactions: Transaction[];
  subscriptions: SubscriptionItem[];
  expectedIncome: number;
  savingsGoal: number;
  primaryCurrency: CurrencyCode;
  eurRates: Record<string, number>;
}): SafeToSpendSummary {
  const { primaryCurrency, eurRates } = params;
  const today = new Date();
  const currentMonth = todayISO().slice(0, 7);
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const daysLeftInMonth = Math.max(1, daysInMonth - today.getDate() + 1);

  const monthTx = params.transactions.filter((t) => t.date.startsWith(currentMonth));
  // Only confirmed incomes count as available money; pending expenses remain prudently reserved
  const loggedIncome = monthTx
    .filter((t) => t.type === 'income' && t.status !== 'pending_review')
    .reduce(
      (s, t) => s + convertCurrency(t.amount, t.currency ?? primaryCurrency, primaryCurrency, eurRates),
      0,
    );
  const monthIncome = Math.max(params.expectedIncome, loggedIncome);

  const refunds = monthTx
    .filter((t) => t.type === 'refund' && t.status !== 'pending_review')
    .reduce(
      (s, t) => s + convertCurrency(t.amount, t.currency ?? primaryCurrency, primaryCurrency, eurRates),
      0,
    );

  const totalSpent = Math.max(
    0,
    monthTx
      .filter((t) => t.type === 'expense')
      .reduce(
        (s, t) =>
          s + convertCurrency(t.amount, t.currency ?? primaryCurrency, primaryCurrency, eurRates),
        0,
      ) - refunds,
  );

  const remainingSubscriptions = params.subscriptions
    .filter((s) => s.active && s.billingCycle === 'monthly' && s.nextBillingDate.startsWith(currentMonth))
    .reduce(
      (sum, s) =>
        sum + convertCurrency(s.amount, s.currency ?? primaryCurrency, primaryCurrency, eurRates),
      0,
    );

  const committedBills = remainingSubscriptions;
  const spendableEnvelope = Math.max(0, monthIncome - params.savingsGoal - committedBills);
  const safeToSpendMonth = spendableEnvelope - totalSpent;
  const safeToSpendPerDay = safeToSpendMonth / daysLeftInMonth;
  const budgetUtilizationPct =
    spendableEnvelope > 0 ? Math.min(100, (totalSpent / spendableEnvelope) * 100) : 0;

  return {
    monthIncome,
    committedBills,
    savingsGoal: params.savingsGoal,
    spentVariable: totalSpent,
    totalSpent,
    safeToSpendMonth,
    safeToSpendPerDay,
    daysLeftInMonth,
    budgetUtilizationPct,
  };
}

export interface CategoryBreakdown {
  category: ExpenseCategory;
  spent: number; // in primaryCurrency
  budgetLimit: number;
  pctOfTotal: number;
  txCount: number;
}

export function computeCategoryBreakdown(
  transactions: Transaction[],
  budgets: BudgetGoal[],
  primaryCurrency: CurrencyCode = 'EUR',
  eurRates: Record<string, number> = DEFAULT_EUR_RATES,
  monthPrefix = todayISO().slice(0, 7),
): CategoryBreakdown[] {
  const map = new Map<ExpenseCategory, { spent: number; txCount: number }>();

  for (const tx of transactions) {
    if (tx.type !== 'expense' || !tx.date.startsWith(monthPrefix)) continue;
    const txCur = tx.currency ?? primaryCurrency;

    if (tx.categorySplits && tx.categorySplits.length > 0) {
      for (const sp of tx.categorySplits) {
        const cur = map.get(sp.category) ?? { spent: 0, txCount: 0 };
        cur.spent += convertCurrency(sp.amount, txCur, primaryCurrency, eurRates);
        cur.txCount += 1;
        map.set(sp.category, cur);
      }
    } else {
      const cur = map.get(tx.category) ?? { spent: 0, txCount: 0 };
      cur.spent += convertCurrency(tx.amount, txCur, primaryCurrency, eurRates);
      cur.txCount += 1;
      map.set(tx.category, cur);
    }
  }

  const total = Array.from(map.values()).reduce((s, x) => s + x.spent, 0) || 1;
  const budgetMap = new Map(budgets.map((b) => [b.category, b.monthlyLimit]));

  return Array.from(map.entries())
    .map(([category, data]) => ({
      category,
      spent: Number(data.spent.toFixed(2)),
      budgetLimit: budgetMap.get(category) ?? 0,
      pctOfTotal: (data.spent / total) * 100,
      txCount: data.txCount,
    }))
    .sort((a, b) => b.spent - a.spent);
}

/**
 * Computes the cent-accurate monthly installment amount for a given parcel (1-indexed),
 * adjusting the final parcel by any rounding remainder so the sum of all parcels equals totalPurchaseAmount.
 */
export function computeInstallmentParcelAmount(
  totalPurchaseAmount: number,
  installmentTotal: number,
  parcelNumber: number,
): number {
  if (!Number.isFinite(totalPurchaseAmount) || totalPurchaseAmount <= 0 || installmentTotal <= 1) {
    return Number(Math.max(0, totalPurchaseAmount || 0).toFixed(2));
  }
  const totalCents = Math.round(totalPurchaseAmount * 100);
  const baseCents = Math.floor(totalCents / installmentTotal);
  if (parcelNumber >= installmentTotal) {
    const lastCents = totalCents - baseCents * (installmentTotal - 1);
    return Number((lastCents / 100).toFixed(2));
  }
  return Number((baseCents / 100).toFixed(2));
}

export interface InstallmentProjection {
  monthLabel: string;
  monthKey: string;
  total: number; // in primaryCurrency
  items: {
    merchant: string;
    amount: number; // converted to primaryCurrency
    originalAmount: number;
    originalCurrency: CurrencyCode;
    installmentLabel: string;
    accountName: string;
  }[];
}

export function computeInstallmentProjections(
  transactions: Transaction[],
  accounts: Account[],
  primaryCurrency: CurrencyCode = 'EUR',
  eurRates: Record<string, number> = DEFAULT_EUR_RATES,
  monthsAhead = 5,
): InstallmentProjection[] {
  const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
  const installmentTx = transactions.filter(
    (t) =>
      t.type === 'expense' &&
      t.installmentCurrent &&
      t.installmentTotal &&
      t.installmentTotal > 1,
  );

  const now = new Date();
  const monthsPt = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const projections: InstallmentProjection[] = [];

  for (let offset = 0; offset < monthsAhead; offset++) {
    const dt = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const monthKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const monthLabel = `${monthsPt[dt.getMonth()]}/${String(dt.getFullYear()).slice(2)}`;

    const items: InstallmentProjection['items'] = [];
    let total = 0;

    for (const tx of installmentTx) {
      const futureParcel = (tx.installmentCurrent ?? 1) + offset;
      const totalParcels = tx.installmentTotal ?? 1;
      if (futureParcel <= totalParcels) {
        const origCur = tx.currency ?? primaryCurrency;
        const parcelOrigAmount = tx.installmentTotalAmount
          ? computeInstallmentParcelAmount(tx.installmentTotalAmount, totalParcels, futureParcel)
          : tx.amount;
        const conv = convertCurrency(parcelOrigAmount, origCur, primaryCurrency, eurRates);
        total += conv;
        items.push({
          merchant: tx.merchant,
          amount: Number(conv.toFixed(2)),
          originalAmount: parcelOrigAmount,
          originalCurrency: origCur,
          installmentLabel: `${futureParcel}/${totalParcels}`,
          accountName: accountMap.get(tx.accountId) ?? 'Cartão',
        });
      }
    }

    projections.push({
      monthLabel,
      monthKey,
      total: Number(total.toFixed(2)),
      items,
    });
  }

  return projections;
}
