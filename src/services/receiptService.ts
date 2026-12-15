import { db, getSettings } from '../db/database';
import { convertCurrency, type CurrencyCode } from './currencyService';
import type {
  CategorySplit,
  ExpenseCategory,
  ParsedReceiptDraft,
  Receipt,
  ReceiptItem,
  Transaction,
} from '../types/finance';
import { daysAgoISO, normalizeText, todayISO, uid } from '../utils/format';

export interface ReconciliationCandidate {
  transaction: Transaction;
  score: number;
  reasons: string[];
  amountDiff: number;
  dayDiff: number;
}

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(normalizeText(a).split(' ').filter((t) => t.length > 2));
  const tb = new Set(normalizeText(b).split(' ').filter((t) => t.length > 2));
  if (ta.size === 0 || tb.size === 0) return 0;
  let matches = 0;
  for (const t of ta) {
    if (tb.has(t)) matches += 1;
  }
  return matches / Math.max(ta.size, tb.size);
}

export async function findReconciliationMatches(
  draft: Pick<ParsedReceiptDraft, 'storeName' | 'total' | 'purchaseDate' | 'currency'>,
): Promise<ReconciliationCandidate[]> {
  const [allTx, settings] = await Promise.all([db.transactions.toArray(), getSettings()]);
  const candidates: ReconciliationCandidate[] = [];

  const receiptTime = new Date(`${draft.purchaseDate}T12:00:00`).getTime();
  const receiptInEur = convertCurrency(
    draft.total,
    draft.currency,
    'EUR',
    settings.exchangeRatesToEur,
  );

  for (const tx of allTx) {
    if (tx.type !== 'expense' || tx.receiptId) continue;

    const txTime = new Date(`${tx.date}T12:00:00`).getTime();
    const dayDiff = Math.round(Math.abs(receiptTime - txTime) / 86400000);
    if (dayDiff > 5) continue;

    const txCur = tx.currency ?? settings.primaryCurrency;
    const sameCurrency = txCur === draft.currency;
    const txInEur = convertCurrency(tx.amount, txCur, 'EUR', settings.exchangeRatesToEur);

    const amountDiff = sameCurrency
      ? Math.abs(tx.amount - draft.total)
      : Math.abs(txInEur - receiptInEur);
    const refAmount = sameCurrency ? draft.total : receiptInEur;
    const amountRatio = refAmount > 0 ? amountDiff / refAmount : 1;

    if (amountDiff > 4 && amountRatio > 0.08) continue;

    const nameSim = tokenOverlap(tx.merchant, draft.storeName);

    let score = 0;
    const reasons: string[] = [];

    if (amountDiff < 0.05) {
      score += 0.55;
      reasons.push(
        sameCurrency ? 'Valor e moeda idênticos à notificação' : 'Valor equivalente após câmbio',
      );
    } else if (amountRatio <= 0.04) {
      score += 0.4;
      reasons.push(
        sameCurrency
          ? `Diferença mínima de ${amountDiff.toFixed(2)} ${draft.currency}`
          : 'Valor compatível entre moedas (taxa de câmbio)',
      );
    } else {
      score += 0.15;
    }

    if (dayDiff === 0) {
      score += 0.25;
      reasons.push('Mesma data de compra');
    } else if (dayDiff <= 2) {
      score += 0.15;
      reasons.push(`${dayDiff} dia(s) de diferença`);
    }

    if (nameSim >= 0.5) {
      score += 0.2;
      reasons.push('Estabelecimento compatível');
    } else if (nameSim > 0) {
      score += 0.1;
      reasons.push('Nome parcialmente similar');
    }

    if (score >= 0.5) {
      candidates.push({
        transaction: tx,
        score: Math.min(1, score),
        reasons,
        amountDiff,
        dayDiff,
      });
    }
  }

  return candidates.sort((a, b) => b.score - a.score).slice(0, 3);
}

export function computeSplitsFromItems(
  items: { category: ExpenseCategory; totalPrice: number }[],
): CategorySplit[] {
  const map = new Map<ExpenseCategory, { amount: number; count: number }>();
  for (const item of items) {
    const cur = map.get(item.category) ?? { amount: 0, count: 0 };
    cur.amount += item.totalPrice;
    cur.count += 1;
    map.set(item.category, cur);
  }
  return Array.from(map.entries())
    .map(([category, v]) => ({
      category,
      amount: Number(v.amount.toFixed(2)),
      itemCount: v.count,
    }))
    .sort((a, b) => b.amount - a.amount);
}

export async function saveReceiptWithItems(params: {
  draft: ParsedReceiptDraft;
  imageDataUrl?: string;
  accountId: string;
  reconcileWithTransactionId?: string;
}): Promise<{ receipt: Receipt; transaction: Transaction }> {
  const settings = await getSettings();
  const receiptId = uid('rec');
  const nowIso = new Date().toISOString();
  const splits = computeSplitsFromItems(params.draft.items);
  const dominantCategory: ExpenseCategory = splits[0]?.category ?? 'Alimentação & Mercado';
  const currency: CurrencyCode = params.draft.currency ?? settings.primaryCurrency ?? 'EUR';

  const itemsToSave: ReceiptItem[] = params.draft.items.map((it) => ({
    ...it,
    id: uid('ri'),
    receiptId,
    currency,
    storeName: params.draft.storeName,
    purchaseDate: params.draft.purchaseDate,
  }));

  let existingTransaction: Transaction | undefined;
  let transaction: Transaction;

  if (params.reconcileWithTransactionId) {
    const existing = await db.transactions.get(params.reconcileWithTransactionId);
    if (!existing) {
      throw new Error('Transação selecionada para reconciliação não encontrada.');
    }
    existingTransaction = existing;
    transaction = {
      ...existing,
      merchant: params.draft.storeName || existing.merchant,
      amount: params.draft.total,
      currency,
      date: params.draft.purchaseDate,
      category: dominantCategory,
      origin: 'merged',
      status: 'confirmed',
      receiptId,
      categorySplits: splits.length > 1 ? splits : undefined,
      description: `Notificação vinculada à fatura/recibo (${itemsToSave.length} produtos em ${currency})`,
    };
  } else {
    transaction = {
      id: uid('tx'),
      type: 'expense',
      amount: params.draft.total,
      currency,
      merchant: params.draft.storeName,
      description: `Fatura/NF com ${itemsToSave.length} produto(s) extraído(s)`,
      date: params.draft.purchaseDate,
      time: params.draft.purchaseTime,
      category: dominantCategory,
      accountId: params.accountId,
      status: 'confirmed',
      origin: 'receipt',
      receiptId,
      categorySplits: splits.length > 1 ? splits : undefined,
      createdAt: nowIso,
    };
  }

  const receipt: Receipt = {
    id: receiptId,
    storeName: params.draft.storeName,
    cnpj: params.draft.cnpj,
    purchaseDate: params.draft.purchaseDate,
    purchaseTime: params.draft.purchaseTime,
    paymentMethod: params.draft.paymentMethod,
    currency,
    subtotal: params.draft.subtotal,
    discount: params.draft.discount,
    total: params.draft.total,
    qrCodeUrl: params.draft.qrCodeUrl,
    accessKey: params.draft.accessKey,
    imageDataUrl: params.imageDataUrl,
    transactionId: transaction.id,
    extractionEngine: params.draft.extractionEngine,
    itemCount: itemsToSave.length,
    createdAt: nowIso,
  };

  await db.transaction(
    'rw',
    [db.receipts, db.receiptItems, db.transactions, db.accounts, db.categoryLearnings],
    async () => {
      await db.receipts.put(receipt);
      if (itemsToSave.length > 0) {
        await db.receiptItems.bulkPut(itemsToSave);
      }
      await db.transactions.put(transaction);

      if (existingTransaction) {
        // Atomically reconcile any difference in amount or currency on the linked account's balance
        const acc = await db.accounts.get(existingTransaction.accountId);
        if (acc) {
          const accCur = acc.currency ?? settings.primaryCurrency;
          const oldInAccCur = convertCurrency(
            existingTransaction.amount,
            existingTransaction.currency ?? settings.primaryCurrency,
            accCur,
            settings.exchangeRatesToEur,
          );
          const newInAccCur = convertCurrency(
            params.draft.total,
            currency,
            accCur,
            settings.exchangeRatesToEur,
          );
          const diff = newInAccCur - oldInAccCur;
          if (Math.abs(diff) >= 0.005) {
            const delta = acc.type === 'credit_card' ? diff : -diff;
            await db.accounts.update(acc.id, {
              balance: Number((acc.balance + delta).toFixed(2)),
            });
          }
        }
      } else {
        const acc = await db.accounts.get(params.accountId);
        if (acc) {
          const amountInAccCurrency = convertCurrency(
            params.draft.total,
            currency,
            acc.currency ?? settings.primaryCurrency,
            settings.exchangeRatesToEur,
          );
          const delta =
            acc.type === 'credit_card' ? amountInAccCurrency : -amountInAccCurrency;
          await db.accounts.update(params.accountId, {
            balance: Number((acc.balance + delta).toFixed(2)),
          });
        }
      }

      for (const item of itemsToSave) {
        const key = normalizeText(item.normalizedName);
        if (key.length >= 3) {
          await db.categoryLearnings.put({
            id: `cl_prod_${key.slice(0, 32)}`,
            keyword: key,
            scope: 'product',
            category: item.category,
            updatedAt: nowIso,
          });
        }
      }
    },
  );

  return { receipt, transaction };
}

export function parseNfceQrCodeString(rawQr: string): {
  accessKey?: string;
  cnpj?: string;
  currency?: CurrencyCode;
  url?: string;
} {
  const clean = rawQr.trim();
  // Portugal AT QR Code (ex: A:500829993*...*O:38.60*...)
  if (clean.includes('A:') && clean.includes('*')) {
    const nifMatch = clean.match(/A:(\d{9})/);
    const atcudMatch = clean.match(/\*H:([^*]+)/);
    return {
      cnpj: nifMatch ? `PT${nifMatch[1]}` : undefined,
      accessKey: atcudMatch?.[1] ?? clean.slice(0, 44),
      currency: 'EUR',
    };
  }
  // Brazil NFC-e / SAT 44-digit access key
  const keyMatch = clean.replace(/[\s.-]/g, '').match(/(\d{44})/);
  const accessKey = keyMatch?.[1];
  let cnpj: string | undefined;
  if (accessKey) {
    const rawCnpj = accessKey.slice(6, 20);
    cnpj = `${rawCnpj.slice(0, 2)}.${rawCnpj.slice(2, 5)}.${rawCnpj.slice(5, 8)}/${rawCnpj.slice(8, 12)}-${rawCnpj.slice(12, 14)}`;
  }
  return {
    accessKey,
    cnpj,
    currency: accessKey ? 'BRL' : undefined,
    url: clean.startsWith('http') ? clean : undefined,
  };
}

export const DEMO_RECEIPT_PRESETS: { label: string; draft: ParsedReceiptDraft }[] = [
  {
    label: '🇵🇹 Fatura Continente — € 38,60 (Match c/ Notif. Revolut)',
    draft: {
      storeName: 'Continente Modelo',
      cnpj: 'PT500100144',
      purchaseDate: daysAgoISO(1),
      purchaseTime: '19:13',
      paymentMethod: 'Revolut Visa',
      currency: 'EUR',
      subtotal: 40.6,
      discount: 2.0,
      total: 38.6,
      extractionEngine: 'demo_ocr',
      items: [
        {
          rawName: 'CAFE DELTA Q MOIDO 250G',
          normalizedName: 'Café Torrado 250g',
          brand: 'Delta',
          quantity: 2,
          unit: 'UN',
          unitPrice: 4.5,
          discount: 0,
          totalPrice: 9.0,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'AZEITE VIRGEM EXTRA 750ML',
          normalizedName: 'Azeite Extra Virgem 750ml',
          quantity: 1,
          unit: 'UN',
          unitPrice: 9.8,
          discount: 1.0,
          totalPrice: 8.8,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'PEITO FRANGO KG',
          normalizedName: 'Peito de Frango',
          quantity: 1.5,
          unit: 'KG',
          unitPrice: 6.6,
          discount: 0,
          totalPrice: 9.9,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'AMACIADOR ROUPA COMFORT',
          normalizedName: 'Amaciante Roupa 1.5L',
          quantity: 1,
          unit: 'UN',
          unitPrice: 6.4,
          discount: 1.0,
          totalPrice: 5.4,
          category: 'Casa & Limpeza',
        },
        {
          rawName: 'RACAO CAES CONTINENTE 2KG',
          normalizedName: 'Ração Cães 2kg',
          quantity: 1,
          unit: 'PCT',
          unitPrice: 5.5,
          discount: 0,
          totalPrice: 5.5,
          category: 'Pet',
        },
      ],
    },
  },
  {
    label: '🇵🇱 Paragon Biedronka — 112,40 zł (Match c/ Simulador BLIK)',
    draft: {
      storeName: 'Biedronka Warszawa',
      cnpj: 'PL7791011327',
      purchaseDate: todayISO(),
      purchaseTime: new Date().toTimeString().slice(0, 5),
      paymentMethod: 'BLIK / PKO BP',
      currency: 'PLN',
      subtotal: 112.4,
      discount: 0,
      total: 112.4,
      extractionEngine: 'demo_ocr',
      items: [
        {
          rawName: 'KAWA JACOBS 250G',
          normalizedName: 'Café Torrado 250g',
          brand: 'Jacobs',
          quantity: 2,
          unit: 'UN',
          unitPrice: 17.5,
          discount: 0,
          totalPrice: 35.0,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'MLEKO UHT 1L',
          normalizedName: 'Leite 1L',
          quantity: 6,
          unit: 'UN',
          unitPrice: 3.6,
          discount: 0,
          totalPrice: 21.6,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'FILET Z KURCZAKA KG',
          normalizedName: 'Peito de Frango',
          quantity: 1.6,
          unit: 'KG',
          unitPrice: 24.5,
          discount: 0,
          totalPrice: 39.2,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'PAPIER TOALETOWY 12SZT',
          normalizedName: 'Papel Higiênico 12un',
          quantity: 1,
          unit: 'PCT',
          unitPrice: 16.6,
          discount: 0,
          totalPrice: 16.6,
          category: 'Casa & Limpeza',
        },
      ],
    },
  },
];
