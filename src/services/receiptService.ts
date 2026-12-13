import { db } from '../db/database';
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
  score: number; // 0 to 1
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
  draft: Pick<ParsedReceiptDraft, 'storeName' | 'total' | 'purchaseDate'>,
): Promise<ReconciliationCandidate[]> {
  const allTx = await db.transactions.toArray();
  const candidates: ReconciliationCandidate[] = [];

  const receiptTime = new Date(`${draft.purchaseDate}T12:00:00`).getTime();

  for (const tx of allTx) {
    // Only match expenses that don't already have a receipt linked
    if (tx.type !== 'expense' || tx.receiptId) continue;

    const txTime = new Date(`${tx.date}T12:00:00`).getTime();
    const dayDiff = Math.round(Math.abs(receiptTime - txTime) / 86400000);
    if (dayDiff > 5) continue;

    const amountDiff = Math.abs(tx.amount - draft.total);
    const amountRatio = draft.total > 0 ? amountDiff / draft.total : 1;
    if (amountDiff > 10 && amountRatio > 0.08) continue;

    const nameSim = tokenOverlap(tx.merchant, draft.storeName);

    let score = 0;
    const reasons: string[] = [];

    if (amountDiff < 0.05) {
      score += 0.55;
      reasons.push('Valor idêntico ao da notificação');
    } else if (amountDiff <= 2.0) {
      score += 0.35;
      reasons.push(`Diferença mínima de R$ ${amountDiff.toFixed(2)}`);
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
  const receiptId = uid('rec');
  const nowIso = new Date().toISOString();
  const splits = computeSplitsFromItems(params.draft.items);
  const dominantCategory: ExpenseCategory = splits[0]?.category ?? 'Alimentação & Mercado';

  const itemsToSave: ReceiptItem[] = params.draft.items.map((it) => ({
    ...it,
    id: uid('ri'),
    receiptId,
    storeName: params.draft.storeName,
    purchaseDate: params.draft.purchaseDate,
  }));

  let transaction: Transaction;

  if (params.reconcileWithTransactionId) {
    const existing = await db.transactions.get(params.reconcileWithTransactionId);
    if (!existing) {
      throw new Error('Transação selecionada para reconciliação não encontrada.');
    }
    transaction = {
      ...existing,
      merchant: params.draft.storeName || existing.merchant,
      amount: params.draft.total,
      date: params.draft.purchaseDate,
      category: dominantCategory,
      origin: 'merged',
      status: 'confirmed',
      receiptId,
      categorySplits: splits.length > 1 ? splits : undefined,
      description: `Notificação vinculada à NF-e (${itemsToSave.length} produtos extraídos)`,
    };
  } else {
    transaction = {
      id: uid('tx'),
      type: 'expense',
      amount: params.draft.total,
      merchant: params.draft.storeName,
      description: `Nota Fiscal com ${itemsToSave.length} produto(s) extraído(s)`,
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

      // Update account balance only if it's a brand new transaction (not reconciled!)
      if (!params.reconcileWithTransactionId) {
        const acc = await db.accounts.get(params.accountId);
        if (acc) {
          const delta = acc.type === 'credit_card' ? params.draft.total : -params.draft.total;
          await db.accounts.update(params.accountId, {
            balance: Number((acc.balance + delta).toFixed(2)),
          });
        }
      }

      // Teach product categories for future scans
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
  uf?: string;
  cnpj?: string;
  url?: string;
} {
  const clean = rawQr.trim();
  const keyMatch = clean.match(/(\d{44})/);
  const accessKey = keyMatch?.[1];
  let cnpj: string | undefined;
  if (accessKey) {
    const rawCnpj = accessKey.slice(6, 20);
    cnpj = `${rawCnpj.slice(0, 2)}.${rawCnpj.slice(2, 5)}.${rawCnpj.slice(5, 8)}/${rawCnpj.slice(8, 12)}-${rawCnpj.slice(12, 14)}`;
  }
  return {
    accessKey,
    cnpj,
    url: clean.startsWith('http') ? clean : undefined,
  };
}

export const DEMO_RECEIPT_PRESETS: { label: string; draft: ParsedReceiptDraft }[] = [
  {
    label: 'NF Pão de Açúcar — R$ 187,40 (Faz Match com Notificação Pendente!)',
    draft: {
      storeName: 'Pão de Açúcar',
      cnpj: '47.508.411/0042-18',
      purchaseDate: daysAgoISO(1),
      purchaseTime: '19:13',
      paymentMethod: 'Cartão Crédito Nubank',
      subtotal: 192.4,
      discount: 5.0,
      total: 187.4,
      accessKey: '35261247508411004218650040000918271001928374',
      extractionEngine: 'demo_ocr',
      items: [
        {
          rawName: 'CAFE PILAO TRAD 500G',
          normalizedName: 'Café Pilão Tradicional 500g',
          brand: 'Pilão',
          quantity: 1,
          unit: 'UN',
          unitPrice: 26.5,
          discount: 0,
          totalPrice: 26.5,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'AZEITE GALLO EXT VIRG 500ML',
          normalizedName: 'Azeite Gallo Extra Virgem 500ml',
          brand: 'Gallo',
          quantity: 1,
          unit: 'UN',
          unitPrice: 48.9,
          discount: 5.0,
          totalPrice: 43.9,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'QUEIJO MUSSARELA FAT KG',
          normalizedName: 'Queijo Mussarela Fatiado',
          quantity: 0.5,
          unit: 'KG',
          unitPrice: 58.0,
          discount: 0,
          totalPrice: 29.0,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'DETERGENTE YPE NEUTRO 500ML',
          normalizedName: 'Detergente Ypê Neutro 500ml',
          brand: 'Ypê',
          quantity: 4,
          unit: 'UN',
          unitPrice: 3.25,
          discount: 0,
          totalPrice: 13.0,
          category: 'Casa & Limpeza',
        },
        {
          rawName: 'AMACIANTE DOWNY BRISA 1.5L',
          normalizedName: 'Amaciante Downy 1.5L',
          brand: 'Downy',
          quantity: 1,
          unit: 'UN',
          unitPrice: 31.5,
          discount: 0,
          totalPrice: 31.5,
          category: 'Casa & Limpeza',
        },
        {
          rawName: 'PETISCO PEDIGREE DENTASTIX',
          normalizedName: 'Petisco Pedigree Dentastix',
          brand: 'Pedigree',
          quantity: 1,
          unit: 'PCT',
          unitPrice: 24.5,
          discount: 0,
          totalPrice: 24.5,
          category: 'Pet',
        },
        {
          rawName: 'DIPIRONA 1G 10 COMP',
          normalizedName: 'Dipirona 1g 10 Comprimidos',
          quantity: 1,
          unit: 'UN',
          unitPrice: 19.0,
          discount: 0,
          totalPrice: 19.0,
          category: 'Saúde & Farmácia',
        },
      ],
    },
  },
  {
    label: 'NF Supermercado Sonda — R$ 143,70 (Combina c/ Simulador Nubank)',
    draft: {
      storeName: 'Supermercado Sonda',
      cnpj: '01.937.635/0015-20',
      purchaseDate: todayISO(),
      purchaseTime: new Date().toTimeString().slice(0, 5),
      paymentMethod: 'Cartão Crédito',
      subtotal: 143.7,
      discount: 0,
      total: 143.7,
      extractionEngine: 'demo_ocr',
      items: [
        {
          rawName: 'LEITE UHT INT ITALAC 1L',
          normalizedName: 'Leite Integral Italac 1L',
          brand: 'Italac',
          quantity: 6,
          unit: 'UN',
          unitPrice: 5.2,
          discount: 0,
          totalPrice: 31.2,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'ARROZ TIPO 1 CAMIL 5KG',
          normalizedName: 'Arroz Branco Camil 5kg',
          brand: 'Camil',
          quantity: 1,
          unit: 'PCT',
          unitPrice: 30.9,
          discount: 0,
          totalPrice: 30.9,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'PEITO FRANGO SADIA KG',
          normalizedName: 'Peito de Frango Sadia',
          brand: 'Sadia',
          quantity: 2,
          unit: 'KG',
          unitPrice: 21.9,
          discount: 0,
          totalPrice: 43.8,
          category: 'Alimentação & Mercado',
        },
        {
          rawName: 'SABAO LIQ OMO 3L',
          normalizedName: 'Sabão Líquido Omo 3L',
          brand: 'Omo',
          quantity: 1,
          unit: 'UN',
          unitPrice: 37.8,
          discount: 0,
          totalPrice: 37.8,
          category: 'Casa & Limpeza',
        },
      ],
    },
  },
];
