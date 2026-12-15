import Dexie, { type Table } from 'dexie';
import { DEFAULT_EUR_RATES } from '../services/currencyService';
import type {
  Account,
  AiChatMessage,
  AppSettings,
  BudgetGoal,
  CategoryLearning,
  NotificationRule,
  RawNotification,
  Receipt,
  ReceiptItem,
  SubscriptionItem,
  Transaction,
} from '../types/finance';

export class NexoFinanceDB extends Dexie {
  accounts!: Table<Account, string>;
  transactions!: Table<Transaction, string>;
  receipts!: Table<Receipt, string>;
  receiptItems!: Table<ReceiptItem, string>;
  notificationRules!: Table<NotificationRule, string>;
  rawNotifications!: Table<RawNotification, string>;
  categoryLearnings!: Table<CategoryLearning, string>;
  subscriptions!: Table<SubscriptionItem, string>;
  budgets!: Table<BudgetGoal, string>;
  aiMessages!: Table<AiChatMessage, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('NexoFinancasDB');
    this.version(1).stores({
      accounts: 'id, type, institution',
      transactions: 'id, date, type, category, accountId, status, origin, receiptId',
      receipts: 'id, purchaseDate, storeName, transactionId',
      receiptItems: 'id, receiptId, normalizedName, category, storeName, purchaseDate',
      notificationRules: 'id, packageName, enabled',
      rawNotifications: 'id, packageName, receivedAt, status',
      categoryLearnings: 'id, keyword, scope',
      subscriptions: 'id, nextBillingDate, active',
      budgets: 'id, category',
      aiMessages: 'id, createdAt',
      settings: 'id',
    });

    // v2: Multi-currency support (EUR, PLN, BRL, GBP, USD, etc.)
    this.version(2)
      .stores({
        accounts: 'id, type, institution, currency',
        transactions: 'id, date, type, category, accountId, status, origin, receiptId, currency',
        receipts: 'id, purchaseDate, storeName, transactionId, currency',
        receiptItems: 'id, receiptId, normalizedName, category, storeName, purchaseDate, currency',
        notificationRules: 'id, packageName, enabled, region',
        rawNotifications: 'id, packageName, receivedAt, status',
        categoryLearnings: 'id, keyword, scope',
        subscriptions: 'id, nextBillingDate, active, currency',
        budgets: 'id, category',
        aiMessages: 'id, createdAt',
        settings: 'id',
      })
      .upgrade(async (tx) => {
        await tx
          .table('accounts')
          .toCollection()
          .modify((a: Partial<Account>) => {
            if (!a.currency) a.currency = 'EUR';
          });
        await tx
          .table('transactions')
          .toCollection()
          .modify((t: Partial<Transaction>) => {
            if (!t.currency) t.currency = 'EUR';
          });
        await tx
          .table('receipts')
          .toCollection()
          .modify((r: Partial<Receipt>) => {
            if (!r.currency) r.currency = 'EUR';
          });
        await tx
          .table('receiptItems')
          .toCollection()
          .modify((i: Partial<ReceiptItem>) => {
            if (!i.currency) i.currency = 'EUR';
          });
        await tx
          .table('subscriptions')
          .toCollection()
          .modify((s: Partial<SubscriptionItem>) => {
            if (!s.currency) s.currency = 'EUR';
          });
        await tx
          .table('settings')
          .toCollection()
          .modify((s: Partial<AppSettings>) => {
            if (!s.primaryCurrency) s.primaryCurrency = 'EUR';
            if (!s.exchangeRatesToEur) s.exchangeRatesToEur = { ...DEFAULT_EUR_RATES };
          });
      });

    // v3: Permanent notification eventId index for reliable native queue ack & deduplication
    this.version(3).stores({
      accounts: 'id, type, institution, currency',
      transactions: 'id, date, type, category, accountId, status, origin, receiptId, currency',
      receipts: 'id, purchaseDate, storeName, transactionId, currency',
      receiptItems: 'id, receiptId, normalizedName, category, storeName, purchaseDate, currency',
      notificationRules: 'id, packageName, enabled, region',
      rawNotifications: 'id, nativeEventId, packageName, receivedAt, status',
      categoryLearnings: 'id, keyword, scope',
      subscriptions: 'id, nextBillingDate, active, currency',
      budgets: 'id, category',
      aiMessages: 'id, createdAt',
      settings: 'id',
    });
  }
}

export const db = new NexoFinanceDB();

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'default',
  primaryCurrency: 'EUR',
  exchangeRatesToEur: { ...DEFAULT_EUR_RATES },
  ratesUpdatedAt: undefined,
  geminiApiKey: '',
  extractionModel: 'gemini-3.5-flash-lite',
  analysisModel: 'gemini-4-neon',
  anonymizePrompts: false,
  monthlyExpectedIncome: 3400,
  savingsGoalMonthly: 600,
  autoApproveNotifications: false,
  theme: 'light',
  aiCallsCount: {
    ocr: 0,
    notifications: 0,
    chat: 0,
  },
  seededDemo: false,
};

function upgradeDeprecatedModel(model: string | undefined, fallback: string): string {
  const m = (model || '').trim();
  if (!m || m.startsWith('gemini-2.0') || m.startsWith('gemini-2.5')) return fallback;
  if (m === 'gemini-4-argon') return 'gemini-4-carbon';
  return m;
}

export async function getSettings(): Promise<AppSettings> {
  const existing = await db.settings.get('default');
  if (existing) {
    const fixedExtraction = upgradeDeprecatedModel(existing.extractionModel, 'gemini-3.5-flash-lite');
    const fixedAnalysis = upgradeDeprecatedModel(existing.analysisModel, 'gemini-4-neon');
    const normalized: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...existing,
      extractionModel: fixedExtraction,
      analysisModel: fixedAnalysis,
      primaryCurrency: existing.primaryCurrency ?? 'EUR',
      exchangeRatesToEur: {
        ...DEFAULT_EUR_RATES,
        ...(existing.exchangeRatesToEur ?? {}),
      },
    };
    if (
      fixedExtraction !== existing.extractionModel ||
      fixedAnalysis !== existing.analysisModel
    ) {
      await db.settings.put(normalized);
    }
    return normalized;
  }
  await db.settings.put(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}

export async function updateSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getSettings();
  const next: AppSettings = {
    ...current,
    ...partial,
    id: 'default',
    exchangeRatesToEur: partial.exchangeRatesToEur
      ? { ...current.exchangeRatesToEur, ...partial.exchangeRatesToEur }
      : current.exchangeRatesToEur,
    aiCallsCount: partial.aiCallsCount
      ? { ...current.aiCallsCount, ...partial.aiCallsCount }
      : current.aiCallsCount,
  };
  await db.settings.put(next);
  return next;
}

export async function incrementAiCall(kind: 'ocr' | 'notifications' | 'chat'): Promise<void> {
  const current = await getSettings();
  await updateSettings({
    aiCallsCount: {
      ...current.aiCallsCount,
      [kind]: (current.aiCallsCount[kind] ?? 0) + 1,
    },
  });
}

export async function exportDatabaseJson(): Promise<string> {
  const [
    accounts,
    transactions,
    receipts,
    receiptItems,
    notificationRules,
    rawNotifications,
    categoryLearnings,
    subscriptions,
    budgets,
    settings,
  ] = await Promise.all([
    db.accounts.toArray(),
    db.transactions.toArray(),
    db.receipts.toArray(),
    db.receiptItems.toArray(),
    db.notificationRules.toArray(),
    db.rawNotifications.toArray(),
    db.categoryLearnings.toArray(),
    db.subscriptions.toArray(),
    db.budgets.toArray(),
    db.settings.toArray(),
  ]);

  const safeSettings = settings.map((s) => ({ ...s, geminiApiKey: '' }));

  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: 'Nexo Finanças',
      version: 2,
      data: {
        accounts,
        transactions,
        receipts,
        receiptItems,
        notificationRules,
        rawNotifications,
        categoryLearnings,
        subscriptions,
        budgets,
        settings: safeSettings,
      },
    },
    null,
    2,
  );
}

export async function importDatabaseJson(jsonText: string): Promise<void> {
  const parsed = JSON.parse(jsonText);
  if (!parsed?.data || !Array.isArray(parsed.data.accounts)) {
    throw new Error('Arquivo de backup inválido.');
  }
  const currentSettings = await getSettings();
  const d = parsed.data;
  await db.transaction(
    'rw',
    [
      db.accounts,
      db.transactions,
      db.receipts,
      db.receiptItems,
      db.notificationRules,
      db.rawNotifications,
      db.categoryLearnings,
      db.subscriptions,
      db.budgets,
      db.settings,
    ],
    async () => {
      await Promise.all([
        db.accounts.clear(),
        db.transactions.clear(),
        db.receipts.clear(),
        db.receiptItems.clear(),
        db.notificationRules.clear(),
        db.rawNotifications.clear(),
        db.categoryLearnings.clear(),
        db.subscriptions.clear(),
        db.budgets.clear(),
      ]);

      if (d.accounts?.length) await db.accounts.bulkPut(d.accounts);
      if (d.transactions?.length) await db.transactions.bulkPut(d.transactions);
      if (d.receipts?.length) await db.receipts.bulkPut(d.receipts);
      if (d.receiptItems?.length) await db.receiptItems.bulkPut(d.receiptItems);
      if (d.notificationRules?.length) await db.notificationRules.bulkPut(d.notificationRules);
      if (d.rawNotifications?.length) await db.rawNotifications.bulkPut(d.rawNotifications);
      if (d.categoryLearnings?.length) await db.categoryLearnings.bulkPut(d.categoryLearnings);
      if (d.subscriptions?.length) await db.subscriptions.bulkPut(d.subscriptions);
      if (d.budgets?.length) await db.budgets.bulkPut(d.budgets);
      if (d.settings?.[0]) {
        await db.settings.put({
          ...DEFAULT_SETTINGS,
          ...d.settings[0],
          geminiApiKey: currentSettings.geminiApiKey,
          id: 'default',
        });
      }
    },
  );
}

export async function clearAllUserData(): Promise<void> {
  const currentSettings = await getSettings();
  await db.transaction(
    'rw',
    [
      db.accounts,
      db.transactions,
      db.receipts,
      db.receiptItems,
      db.rawNotifications,
      db.subscriptions,
      db.aiMessages,
    ],
    async () => {
      await Promise.all([
        db.transactions.clear(),
        db.receipts.clear(),
        db.receiptItems.clear(),
        db.rawNotifications.clear(),
        db.subscriptions.clear(),
        db.aiMessages.clear(),
      ]);

      const accounts = await db.accounts.toArray();
      await Promise.all(accounts.map((acc) => db.accounts.update(acc.id, { balance: 0 })));
    },
  );
  await updateSettings({
    ...currentSettings,
    monthlyExpectedIncome: 0,
    savingsGoalMonthly: 0,
    aiCallsCount: { ocr: 0, notifications: 0, chat: 0 },
    seededDemo: true,
  });
}

export async function resetAllAccountBalances(): Promise<void> {
  const accounts = await db.accounts.toArray();
  await Promise.all(accounts.map((acc) => db.accounts.update(acc.id, { balance: 0 })));
}

export async function switchPrimaryCurrency(newCurrency: AppSettings['primaryCurrency']): Promise<void> {
  const current = await getSettings();
  const oldCurrency = current.primaryCurrency;
  if (oldCurrency === newCurrency) return;

  const rates = current.exchangeRatesToEur;
  const fromPerEur = rates[oldCurrency] ?? DEFAULT_EUR_RATES[oldCurrency] ?? 1;
  const toPerEur = rates[newCurrency] ?? DEFAULT_EUR_RATES[newCurrency] ?? 1;
  const factor = fromPerEur > 0 ? toPerEur / fromPerEur : 1;

  await db.transaction('rw', [db.budgets, db.settings], async () => {
    const budgets = await db.budgets.toArray();
    await Promise.all(
      budgets.map((b) =>
        db.budgets.update(b.id, {
          monthlyLimit: Number((b.monthlyLimit * factor).toFixed(2)),
        }),
      ),
    );
    await db.settings.put({
      ...current,
      primaryCurrency: newCurrency,
      monthlyExpectedIncome: Number((current.monthlyExpectedIncome * factor).toFixed(2)),
      savingsGoalMonthly: Number((current.savingsGoalMonthly * factor).toFixed(2)),
    });
  });
}
