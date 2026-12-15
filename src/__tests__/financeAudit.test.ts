import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, DEFAULT_SETTINGS } from '../db/database';
import {
  computeInstallmentParcelAmount,
  computeInstallmentProjections,
  computeSafeToSpend,
} from '../services/analyticsService';
import { DEFAULT_EUR_RATES } from '../services/currencyService';
import { anonymizeNotificationForAi } from '../services/geminiService';
import { ingestNotification } from '../services/notificationParser';
import { parseFiscalQrCode } from '../services/qrFiscalParser';
import { saveReceiptWithItems } from '../services/receiptService';
import type { Account, Transaction } from '../types/finance';
import { sanitizeCsvCell, todayISO } from '../utils/format';

beforeEach(async () => {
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
    db.aiMessages.clear(),
    db.settings.clear(),
  ]);
  await db.settings.put({ ...DEFAULT_SETTINGS, primaryCurrency: 'EUR' });
});

describe('Compras parceladas — cálculo exato de parcelas e projeção', () => {
  it('divide R$ 119,90 em 6x como R$ 19,98/mês (última R$ 20,00) somando exatamente R$ 119,90', async () => {
    const card: Account = {
      id: 'acc_nubank_brl',
      name: 'Nubank (BR)',
      institution: 'Nubank',
      type: 'credit_card',
      currency: 'BRL',
      balance: 0,
      last4: '9034',
      color: '#820AD1',
    };
    await db.accounts.put(card);

    const res = await ingestNotification({
      eventId: 'evt-decathlon-6x',
      packageName: 'com.nu.production',
      appName: 'Nubank',
      title: 'Compra aprovada',
      text: 'Compra de R$ 119,90 aprovada em DECATHLON MORUMBI em 6x no cartão final 9034.',
      receivedAt: `${todayISO()}T14:00:00.000Z`,
    });

    expect(res.transaction).toBeDefined();
    expect(res.transaction!.amount).toBe(19.98);
    expect(res.transaction!.installmentCurrent).toBe(1);
    expect(res.transaction!.installmentTotal).toBe(6);
    expect(res.transaction!.installmentTotalAmount).toBe(119.9);

    // Card open bill should reflect ONLY the current month's parcel (19.98), not the full 119.90
    const updatedCard = await db.accounts.get('acc_nubank_brl');
    expect(updatedCard!.balance).toBe(19.98);

    // Projection over 6 months must total exactly R$ 119,90 (NOT R$ 719,40!)
    const projections = computeInstallmentProjections(
      [res.transaction!],
      [updatedCard!],
      'BRL',
      DEFAULT_EUR_RATES,
      6,
    );
    expect(projections).toHaveLength(6);
    expect(projections[0].total).toBe(19.98);
    expect(projections[5].total).toBe(20.0);
    const projectedSum = Number(projections.reduce((s, p) => s + p.total, 0).toFixed(2));
    expect(projectedSum).toBe(119.9);
  });

  it('computeInstallmentParcelAmount soma exatamente o valor total para qualquer divisão', () => {
    const total = 100.0;
    const sum3 = [1, 2, 3].reduce((s, i) => s + computeInstallmentParcelAmount(total, 3, i), 0);
    expect(Number(sum3.toFixed(2))).toBe(100.0);
  });
});

describe('Reconciliação de fatura ↔ notificação — ajuste atômico de saldo', () => {
  it('ajusta exatamente a diferença de €3 no saldo da conta quando fatura de €48 reconcilia notificação de €45', async () => {
    const acc: Account = {
      id: 'acc_revolut_eur',
      name: 'Revolut EUR',
      institution: 'Revolut',
      type: 'checking',
      currency: 'EUR',
      balance: 955.0, // already deducted €45 from €1000
      color: '#0F6A4B',
    };
    await db.accounts.put(acc);

    const existingTx: Transaction = {
      id: 'tx_notif_45',
      type: 'expense',
      amount: 45.0,
      currency: 'EUR',
      merchant: 'Pingo Doce',
      date: todayISO(),
      category: 'Alimentação & Mercado',
      accountId: 'acc_revolut_eur',
      status: 'pending_review',
      origin: 'notification',
      createdAt: new Date().toISOString(),
    };
    await db.transactions.put(existingTx);

    await saveReceiptWithItems({
      accountId: 'acc_revolut_eur',
      reconcileWithTransactionId: 'tx_notif_45',
      draft: {
        storeName: 'Pingo Doce Porto',
        purchaseDate: todayISO(),
        currency: 'EUR',
        subtotal: 48.0,
        discount: 0,
        total: 48.0,
        extractionEngine: 'gemini_vision',
        items: [
          {
            rawName: 'COMPRAS MERCADO',
            normalizedName: 'Compras Mercado',
            quantity: 1,
            unit: 'UN',
            unitPrice: 48.0,
            discount: 0,
            totalPrice: 48.0,
            category: 'Alimentação & Mercado',
          },
        ],
      },
    });

    const updatedTx = await db.transactions.get('tx_notif_45');
    expect(updatedTx!.amount).toBe(48.0);
    expect(updatedTx!.origin).toBe('merged');

    // Account balance must drop by the €3.00 difference (955 - 3 = 952)
    const updatedAcc = await db.accounts.get('acc_revolut_eur');
    expect(updatedAcc!.balance).toBe(952.0);
  });
});

describe('Deduplicação permanente de notificações via nativeEventId', () => {
  it('ignora reenvio do mesmo eventId mesmo após >20 outras notificações terem chegado', async () => {
    await db.accounts.put({
      id: 'acc_revolut_eur',
      name: 'Revolut EUR',
      institution: 'Revolut',
      type: 'checking',
      currency: 'EUR',
      balance: 1000,
      color: '#0F6A4B',
    });

    const first = await ingestNotification({
      eventId: 'uuid-first-event',
      packageName: 'com.revolut.revolut',
      appName: 'Revolut',
      title: 'Card payment',
      text: 'You spent €10.00 at Lidl Lisboa.',
      receivedAt: '2026-12-10T10:00:00.000Z',
    });
    expect(first.alreadyProcessed).toBeFalsy();

    // Flood with 25 other unique notifications (> old 15-item window!)
    for (let i = 0; i < 25; i++) {
      await ingestNotification({
        eventId: `uuid-filler-${i}`,
        packageName: 'com.revolut.revolut',
        appName: 'Revolut',
        title: 'Card payment',
        text: `You spent €${(i + 1).toFixed(2)} at Cafe ${i}.`,
        receivedAt: new Date(Date.parse('2026-12-10T11:00:00.000Z') + i * 60000).toISOString(),
      });
    }

    const txCountBefore = await db.transactions.count();
    const balanceBefore = (await db.accounts.get('acc_revolut_eur'))!.balance;

    // Replay the very first eventId (now outside top-15!)
    const replay = await ingestNotification({
      eventId: 'uuid-first-event',
      packageName: 'com.revolut.revolut',
      appName: 'Revolut',
      title: 'Card payment',
      text: 'You spent €10.00 at Lidl Lisboa.',
      receivedAt: '2026-12-10T10:00:00.000Z',
    });

    expect(replay.alreadyProcessed).toBe(true);
    expect(await db.transactions.count()).toBe(txCountBefore);
    expect((await db.accounts.get('acc_revolut_eur'))!.balance).toBe(balanceBefore);
  });
});

describe('Safe-to-Spend — receitas pendentes não inflam saldo disponível', () => {
  it('ignora receitas pending_review mas continua reservando despesas pendentes', () => {
    const today = todayISO();
    const summary = computeSafeToSpend({
      transactions: [
        {
          id: 'inc_pending',
          type: 'income',
          amount: 2000,
          currency: 'EUR',
          merchant: 'Salário pendente',
          date: today,
          category: 'Salário & Receitas',
          accountId: 'acc_1',
          status: 'pending_review',
          origin: 'notification',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'exp_pending',
          type: 'expense',
          amount: 100,
          currency: 'EUR',
          merchant: 'Pingo Doce',
          date: today,
          category: 'Alimentação & Mercado',
          accountId: 'acc_1',
          status: 'pending_review',
          origin: 'notification',
          createdAt: new Date().toISOString(),
        },
      ],
      subscriptions: [],
      expectedIncome: 1000,
      savingsGoal: 200,
      primaryCurrency: 'EUR',
      eurRates: DEFAULT_EUR_RATES,
    });

    // Should use expectedIncome (1000), NOT pending income (2000)
    expect(summary.monthIncome).toBe(1000);
    // Spendable = 1000 - 200 - 100 = 700
    expect(summary.safeToSpendMonth).toBe(700);
  });
});

describe('Segurança — CSV Formula Injection e Anonimização Gemini', () => {
  it('neutraliza fórmulas maliciosas em células CSV', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe('"\'+SUM(A1:A2)"');
    expect(sanitizeCsvCell('-10+20')).toBe('"\'-10+20"');
    expect(sanitizeCsvCell('@HYPERLINK("http://evil")')).toBe('"\'@HYPERLINK(""http://evil"")"');
    expect(sanitizeCsvCell('Pingo Doce')).toBe('"Pingo Doce"');
  });

  it('mascara final do cartão, banco e CPF/IBAN na anonimização de notificações', () => {
    const masked = anonymizeNotificationForAi({
      appName: 'Nubank',
      title: 'Compra cartão **** 9034',
      text: 'Compra de R$ 119,90 no cartão final 9034 CPF 123.456.789-00 IBAN PT50000201231234567890154',
    });
    expect(masked.appName).toBe('Banco');
    expect(masked.title).not.toContain('9034');
    expect(masked.text).not.toContain('9034');
    expect(masked.text).not.toContain('123.456.789-00');
    expect(masked.text).not.toContain('PT50000201231234567890154');
  });
});

describe('Leitor de QR Code Fiscal — Portugal AT, Brasil SAT e PIX', () => {
  it('extrai loja, NIF, data, IVA, ATCUD e total exato de QR AT de Portugal', () => {
    const parsed = parseFiscalQrCode(
      'A:500829993*B:999999990*C:PT*D:FS*E:N*F:20261214*G:FS 2026/9021*H:JFD82K-9021*I1:PT*N:7.22*O:38.60*Q:ABCD*R:1234',
      'EUR',
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.format).toBe('pt_at');
    expect(parsed!.storeName).toBe('Pingo Doce');
    expect(parsed!.taxId).toBe('PT500829993');
    expect(parsed!.purchaseDate).toBe('2026-12-14');
    expect(parsed!.currency).toBe('EUR');
    expect(parsed!.total).toBe(38.6);
    expect(parsed!.taxAmount).toBe(7.22);
    expect(parsed!.atcud).toBe('JFD82K-9021');
  });
});
