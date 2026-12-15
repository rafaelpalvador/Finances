import { db, getSettings } from '../db/database';
import { computeInstallmentParcelAmount } from './analyticsService';
import {
  convertCurrency,
  type CurrencyCode,
} from './currencyService';
import type {
  ExpenseCategory,
  RawNotification,
  Transaction,
  TransactionType,
} from '../types/finance';
import { normalizeText, todayISO, uid } from '../utils/format';
import { parseNotificationWithGemini } from './geminiService';

export interface IncomingNotificationPayload {
  eventId?: string;
  packageName: string;
  appName: string;
  title: string;
  text: string;
  receivedAt?: string;
}

const MARKETING_PATTERNS = [
  /empr[eé]stimo\s+(pr[eé]-?aprovado|dispon[ií]vel)/i,
  /limite\s+(pr[eé]-?aprovado|dispon[ií]vel|aumentado)/i,
  /simule\s+agora/i,
  /cashback\s+dispon[ií]vel/i,
  /oferta\s+especial/i,
  /aproveite\s+a\s+promo[cç][aã]o/i,
  /fatura\s+fechada/i,
  /fatura\s+vence\s+em/i,
  /invista\s+agora/i,
  /concorra\s+a/i,
  /po[zż]yczk/i,
  /kredyt\s+got[oó]wk/i,
  /promocj[ae]/i,
  /special\s+offer/i,
  /upgrade\s+to\s+metal/i,
];

const EXPENSE_HINTS = [
  /compra\s+(aprovada|no\s+cr[eé]dito|no\s+d[eé]bito|realizada|efetuada)/i,
  /voc[eê]\s+gastou/i,
  /pix\s+(enviado|realizado|transferido)/i,
  /pagamento\s+(aprovado|realizado|efetuado|mb\s*way)/i,
  /mb\s*way/i,
  /d[eé]bito\s+em\s+conta/i,
  // English (Revolut, Wise, N26, Google Wallet)
  /you\s+spent/i,
  /paid\s+at/i,
  /card\s+payment/i,
  /payment\s+to/i,
  /purchase\s+at/i,
  // Polish (PKO BP IKO, mBank, ING, BLIK, Santander PL)
  /zap[lł]acono/i,
  /p[lł]atno[sś][cć]\s*(kart[aą]|blik|zbli[zż]eniowa)?/i,
  /transakcja\s*(kart[aą]|blik)?/i,
  /obci[aą][zż]enie/i,
  /przelew\s+wychodz[aą]cy/i,
];

const INCOME_HINTS = [
  /pix\s+recebido/i,
  /voc[eê]\s+recebeu/i,
  /transfer[eê]ncia\s+recebida/i,
  /dep[oó]sito\s+recebido/i,
  /sal[aá]rio/i,
  /you\s+received/i,
  /added\s+to\s+your/i,
  /przelew\s+przychodz[aą]cy/i,
  /wp[lł]yw\s+na\s+konto/i,
  /otrzymano/i,
];

const REFUND_HINTS = [
  /estorno/i,
  /estornad[oa]/i,
  /reembolso/i,
  /compra\s+cancelada/i,
  /refund/i,
  /zwrot/i,
];

export function inferCategoryLocally(
  merchant: string,
  learnings: { keyword: string; category: ExpenseCategory }[],
): ExpenseCategory {
  const norm = normalizeText(merchant);

  for (const l of learnings) {
    if (norm.includes(l.keyword) || l.keyword.includes(norm)) {
      return l.category;
    }
  }

  // Markets across Europe (PT, PL, EU) & Brazil
  if (
    /(mercado|supermercado|pingo doce|continente|lidl|aldi|auchan|mercadona|intermarche|minipreco|biedronka|zabka|dino|kaufland|carrefour|netto|stokrotka|lewiatan|tesco|sainsbury|assai|atacad|pao de acucar|extra|sonda|hortifruti|padaria|piekarnia)/.test(
      norm,
    )
  ) {
    return 'Alimentação & Mercado';
  }
  if (
    /(ifood|uber eats|glovo|bolt food|wolt|pyszne|rappi|restaurante|restauracja|burger|pizza|kebab|starbucks|costa coffee|cafe|cafeteria|sushi|bar |mcdonald|kfc)/.test(
      norm,
    )
  ) {
    return 'Restaurantes & Delivery';
  }
  if (
    /(posto|galp|repsol|bp |orlen|circle k|shell|ipiranga|uber|bolt|freenow|ryanair|wizz|tap air|lot polish|easyjet|cp comboios|metro|pkp|intercity|jakdojade|estacionamento|via verde)/.test(
      norm,
    )
  ) {
    return 'Transporte & Combustível';
  }
  if (
    /(farmacia|apteka|rossmann|wells|hebe|drogasil|droga raia|hospital|clinica|luxmed|medicover|multisport|smartfit|fitness|academia|gym)/.test(
      norm,
    )
  ) {
    return 'Saúde & Farmácia';
  }
  if (
    /(netflix|spotify|disney|prime video|hbo|max|youtube|google one|icloud|apple\.com|chatgpt|openai|adobe|microsoft|meo|nos |vodafone|play |orange|plus )/.test(
      norm,
    )
  ) {
    return 'Assinaturas & Serviços';
  }
  if (/(petz|cobasi|zooplus|maxi zoo|veterinari|racao)/.test(norm)) {
    return 'Pet';
  }
  if (
    /(amazon|allegro|zalando|zara|hm |h&m|ikea|leroy|castorama|decathlon|fnac|worten|media markt|rtv euro|empik|mercado livre|shopee|cinema|ingresso)/.test(
      norm,
    )
  ) {
    return 'Lazer & Compras';
  }
  if (/(alura|udemy|coursera|escola|faculdade|livraria|bertrand|empik)/.test(norm)) {
    return 'Educação';
  }
  if (/(edp|endesa|iberdrola|enel|tauron|pge |pgnig|aluguel|renda|czynsz|condominio|vivo|claro)/.test(norm)) {
    return 'Moradia & Contas';
  }

  return 'Outros';
}

function parseNumberString(raw: string): number | null {
  const clean = raw.replace(/\s+/g, '');
  if (!clean) return null;

  // Handle European/BR "1.234,56" vs US/EN "1,234.56" vs simple "38.60" or "89,50"
  const lastComma = clean.lastIndexOf(',');
  const lastDot = clean.lastIndexOf('.');
  let normalized = clean;

  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      // 1.234,56 -> 1234.56
      normalized = clean.replace(/\./g, '').replace(',', '.');
    } else {
      // 1,234.56 -> 1234.56
      normalized = clean.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    const decimals = clean.length - lastComma - 1;
    normalized = decimals === 2 ? clean.replace(',', '.') : clean.replace(/,/g, '');
  }

  const num = Number(normalized);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function extractAmountAndCurrency(
  text: string,
  fallbackCurrency: CurrencyCode,
): { amount: number | null; currency: CurrencyCode; currencyExplicit: boolean } {
  const patterns: { regex: RegExp; currency: CurrencyCode }[] = [
    // BRL: R$ 143,70 | 143,70 BRL
    { regex: /R\$\s*([\d.,]+)/i, currency: 'BRL' },
    { regex: /([\d.,]+)\s*BRL\b/i, currency: 'BRL' },
    { regex: /\bBRL\s*([\d.,]+)/i, currency: 'BRL' },
    // EUR: €38.60 | € 38,60 | 38,60 € | 38.60 EUR | EUR 38.60
    { regex: /€\s*([\d.,]+)/i, currency: 'EUR' },
    { regex: /([\d.,]+)\s*€/i, currency: 'EUR' },
    { regex: /([\d.,]+)\s*EUR\b/i, currency: 'EUR' },
    { regex: /\bEUR\s*([\d.,]+)/i, currency: 'EUR' },
    // PLN: 89,50 zł | 89.50 PLN | PLN 89.50 (Unicode-safe boundary for ł)
    { regex: /([\d.,]+)\s*z[lł](?![\p{L}])/iu, currency: 'PLN' },
    { regex: /([\d.,]+)\s*PLN\b/i, currency: 'PLN' },
    { regex: /\bPLN\s*([\d.,]+)/i, currency: 'PLN' },
    // GBP: £18.50 | 18.50 GBP
    { regex: /£\s*([\d.,]+)/i, currency: 'GBP' },
    { regex: /([\d.,]+)\s*GBP\b/i, currency: 'GBP' },
    { regex: /\bGBP\s*([\d.,]+)/i, currency: 'GBP' },
    // CHF
    { regex: /\bCHF\s*([\d.,]+)/i, currency: 'CHF' },
    { regex: /([\d.,]+)\s*CHF\b/i, currency: 'CHF' },
    // CZK (Unicode-safe boundary for č)
    { regex: /([\d.,]+)\s*(?:K[cč]|CZK)(?![\p{L}])/iu, currency: 'CZK' },
    // HUF
    { regex: /([\d.,]+)\s*(?:Ft|HUF)\b/i, currency: 'HUF' },
    // SEK / DKK / NOK
    { regex: /([\d.,]+)\s*SEK\b/i, currency: 'SEK' },
    { regex: /([\d.,]+)\s*DKK\b/i, currency: 'DKK' },
    { regex: /([\d.,]+)\s*NOK\b/i, currency: 'NOK' },
    // USD / CAD / JPY
    { regex: /\bCAD\s*([\d.,]+)/i, currency: 'CAD' },
    { regex: /([\d.,]+)\s*CAD\b/i, currency: 'CAD' },
    { regex: /¥\s*([\d.,]+)/i, currency: 'JPY' },
    { regex: /\bUSD\s*([\d.,]+)/i, currency: 'USD' },
    { regex: /([\d.,]+)\s*USD\b/i, currency: 'USD' },
    { regex: /(?<!R)\$\s*([\d.,]+)/i, currency: 'USD' },
  ];

  for (const p of patterns) {
    const m = text.match(p.regex);
    if (m?.[1]) {
      const amount = parseNumberString(m[1]);
      if (amount) {
        return { amount, currency: p.currency, currencyExplicit: true };
      }
    }
  }

  // Fallback bare number after "valor" / "kwota"
  const generic = text.match(/(?:valor|kwota|amount)\s*(?:de)?\s*([\d.,]+)/i);
  if (generic?.[1]) {
    const amount = parseNumberString(generic[1]);
    if (amount) return { amount, currency: fallbackCurrency, currencyExplicit: false };
  }

  return { amount: null, currency: fallbackCurrency, currencyExplicit: false };
}

function extractInstallments(text: string): {
  current?: number;
  total?: number;
  amountIsPerInstallment?: boolean;
} {
  const slash = text.match(/(?:parcela\s+)?(\d{1,2})\s*\/\s*(\d{1,2})/i);
  if (slash) {
    const cur = Number(slash[1]);
    const tot = Number(slash[2]);
    if (cur >= 1 && tot > 1 && tot <= 48 && cur <= tot) {
      const explicitParcelWord = /parcela\s+\d{1,2}\s*\/\s*\d{1,2}/i.test(text);
      return { current: cur, total: tot, amountIsPerInstallment: explicitParcelWord };
    }
  }
  const times = text.match(/em\s+(\d{1,2})\s*x/i);
  if (times) {
    const tot = Number(times[1]);
    if (tot > 1 && tot <= 48) {
      // Bank push notifications like "Compra de R$ 119,90 ... em 6x" report the TOTAL purchase amount
      return { current: 1, total: tot, amountIsPerInstallment: false };
    }
  }
  return {};
}

function extractCardLast4(text: string): string | undefined {
  const m = text.match(/(?:final|ending\s+in|ko[nń]c[oó]wka)\s*(\d{4})/i) ?? text.match(/\*{2,4}\s*(\d{4})/);
  return m?.[1];
}

function cleanMerchantName(raw: string): string {
  const cleaned = raw
    .replace(/\s+(no|com|pelo|via|with|using|kart[aą])\s+(cart[aã]o|cr[eé]dito|d[eé]bito|pix|card|blik).*$/i, '')
    .replace(/\s+valor\s+.*$/i, '')
    .replace(/\s+em\s+\d+x.*$/i, '')
    .replace(/[.,;:\-]+$/, '')
    .trim();

  if (!cleaned) return 'Compra detectada';
  if (cleaned === cleaned.toUpperCase() && cleaned.length > 3) {
    return cleaned
      .toLowerCase()
      .replace(/(^|\s)\S/g, (l) => l.toUpperCase());
  }
  return cleaned;
}

function extractMerchantLocally(title: string, text: string): string | null {
  // English Revolut/Wise/Google Wallet: "spent €38.60 at Continente Modelo" / "paid ... to X"
  const mAt = text.match(/\b(?:at|to|from)\s+([^.\n]+?)(?:\s+with\s+|\s+using\s+|\s+on\s+card|\.$|$)/i);
  if (mAt?.[1] && !/^(your|card|account)/i.test(mAt[1].trim())) {
    return cleanMerchantName(mAt[1]);
  }

  // Polish: "Zapłacono 89,50 zł w ŻABKA KRAKÓW" / "Płatność ... w BIEDRONKA"
  const mPl = text.match(/\bw\s+([^.\n]+?)(?:\s+kart[aą]|\s+blik|\.$|$)/i);
  if (mPl?.[1]) return cleanMerchantName(mPl[1]);

  // Portuguese: "em ESTABELECIMENTO"
  const mEm = text.match(
    /(?:aprovada|gastou|compra|pagamento|realizada)[\s\S]{0,35}?\bem\s+([^.\n]+?)(?:\s+no\s+cart|\s+com\s+seu|\s+em\s+\d+x|\s+valor|\.$|$)/i,
  );
  if (mEm?.[1]) return cleanMerchantName(mEm[1]);

  // Colon pattern (Itaú / MB WAY): "CARTAO FINAL 9034: ESTABELECIMENTO VALOR"
  const mColon = text.match(/:\s*([^:\n]+?)\s+(?:valor\s+)?(?:R\$|€|£|\$|EUR|PLN|BRL)/i);
  if (mColon?.[1]) return cleanMerchantName(mColon[1]);

  // "para NOME"
  const mPara = text.match(/para\s+([^.\n]+?)(?:\s+no\s+valor|\s+de\s+(?:R\$|€)|\.$|$)/i);
  if (mPara?.[1]) return cleanMerchantName(mPara[1]);

  // "estabelecimento X"
  const mEst = `${title} — ${text}`.match(/estabelecimento\s+([^.\n]+)/i);
  if (mEst?.[1]) return cleanMerchantName(mEst[1]);

  return null;
}

export async function ingestNotification(
  payload: IncomingNotificationPayload,
): Promise<{ raw: RawNotification; transaction?: Transaction; alreadyProcessed?: boolean }> {
  const receivedAt = payload.receivedAt ?? new Date().toISOString();
  const fullText = `${payload.title} ${payload.text}`;

  // 1. Permanent O(log N) deduplication by native eventId (no 15-item window limit!)
  if (payload.eventId) {
    const existingByEventId = await db.rawNotifications
      .where('nativeEventId')
      .equals(payload.eventId)
      .first();
    if (existingByEventId) {
      return { raw: existingByEventId, alreadyProcessed: true };
    }
  }

  // 2. Fallback content-based 3-minute deduplication for manual simulator / legacy events
  const recentRaw = await db.rawNotifications
    .orderBy('receivedAt')
    .reverse()
    .limit(100)
    .toArray();

  const isDuplicate = recentRaw.some(
    (r) =>
      r.packageName === payload.packageName &&
      r.text === payload.text &&
      Math.abs(new Date(receivedAt).getTime() - new Date(r.receivedAt).getTime()) < 180000,
  );

  if (isDuplicate) {
    const dup: RawNotification = {
      id: uid('notif'),
      nativeEventId: payload.eventId,
      packageName: payload.packageName,
      appName: payload.appName,
      title: payload.title,
      text: payload.text,
      receivedAt,
      status: 'duplicate',
      parserUsed: 'local_regex',
      reason: 'Notificação duplicada ignorada (mesmo texto nos últimos 3 min)',
    };
    await db.rawNotifications.put(dup);
    return { raw: dup, alreadyProcessed: true };
  }

  if (MARKETING_PATTERNS.some((re) => re.test(fullText))) {
    const ignored: RawNotification = {
      id: uid('notif'),
      nativeEventId: payload.eventId,
      packageName: payload.packageName,
      appName: payload.appName,
      title: payload.title,
      text: payload.text,
      receivedAt,
      status: 'ignored_marketing',
      parserUsed: 'local_regex',
      reason: 'Filtro anti-spam: oferta/propaganda ou lembrete ignorado',
    };
    await db.rawNotifications.put(ignored);
    return { raw: ignored };
  }

  const [settings, rules, accounts, learnings] = await Promise.all([
    getSettings(),
    db.notificationRules.toArray(),
    db.accounts.toArray(),
    db.categoryLearnings.where('scope').equals('merchant').toArray(),
  ]);

  const matchedRule = rules.find((r) => r.packageName === payload.packageName);
  const fallbackCurrency: CurrencyCode =
    matchedRule?.defaultCurrency ?? settings.primaryCurrency ?? 'EUR';

  // Tier 1: Multi-country Regex Parser (PT / PL / EN / BR)
  const parsedMoney = extractAmountAndCurrency(fullText, fallbackCurrency);
  let amount = parsedMoney.amount;
  let currency: CurrencyCode = parsedMoney.currency;
  let merchant = extractMerchantLocally(payload.title, payload.text);
  let txType: TransactionType = 'expense';
  if (REFUND_HINTS.some((r) => r.test(fullText))) txType = 'refund';
  else if (INCOME_HINTS.some((r) => r.test(fullText))) txType = 'income';

  const hasTransactionHint =
    EXPENSE_HINTS.some((r) => r.test(fullText)) ||
    INCOME_HINTS.some((r) => r.test(fullText)) ||
    REFUND_HINTS.some((r) => r.test(fullText));

  let installments = extractInstallments(fullText);
  let cardLast4 = extractCardLast4(fullText);
  let category: ExpenseCategory =
    txType === 'income'
      ? 'Salário & Receitas'
      : inferCategoryLocally(merchant ?? payload.text, learnings);
  let parserUsed: 'local_regex' | 'gemini_ai' = 'local_regex';
  let confidence = amount && merchant && hasTransactionHint ? 0.94 : amount ? 0.65 : 0.25;
  let reason: string | undefined;

  // Tier 2: Google Gemini Fallback
  if ((!amount || !merchant || confidence < 0.8) && settings.geminiApiKey.trim()) {
    try {
      const aiResult = await parseNotificationWithGemini({
        appName: payload.appName,
        title: payload.title,
        text: payload.text,
      });

      if (aiResult.isMarketing || !aiResult.isPurchase || aiResult.amount <= 0) {
        const ignored: RawNotification = {
          id: uid('notif'),
          nativeEventId: payload.eventId,
          packageName: payload.packageName,
          appName: payload.appName,
          title: payload.title,
          text: payload.text,
          receivedAt,
          status: 'ignored_marketing',
          parserUsed: 'gemini_ai',
          confidence: aiResult.confidence,
          reason: aiResult.reason || 'Google Gemini identificou como notificação não-transacional',
        };
        await db.rawNotifications.put(ignored);
        return { raw: ignored };
      }

      amount = aiResult.amount;
      currency = aiResult.currency;
      merchant = aiResult.merchant;
      txType = aiResult.type;
      category = txType === 'income' ? 'Salário & Receitas' : aiResult.category;
      installments = {
        current: aiResult.installmentCurrent,
        total: aiResult.installmentTotal,
        amountIsPerInstallment: installments.amountIsPerInstallment ?? false,
      };
      cardLast4 = aiResult.cardLast4 ?? cardLast4;
      parserUsed = 'gemini_ai';
      confidence = aiResult.confidence;
      reason = 'Interpretado via Fallback Google Gemini';
    } catch (err) {
      reason = `Fallback Gemini indisponível: ${err instanceof Error ? err.message : 'erro'}`;
    }
  }

  if (!amount) {
    const failed: RawNotification = {
      id: uid('notif'),
      nativeEventId: payload.eventId,
      packageName: payload.packageName,
      appName: payload.appName,
      title: payload.title,
      text: payload.text,
      receivedAt,
      status: 'needs_ai',
      parserUsed: 'none',
      confidence: 0,
      reason:
        reason ??
        'Não foi possível identificar o valor/moeda. Configure a API Key do Google Gemini para interpretar notificações fora do padrão.',
    };
    await db.rawNotifications.put(failed);
    return { raw: failed };
  }

  // Separate full purchase amount from monthly parcel amount on installment purchases
  let txAmount = Number(amount.toFixed(2));
  let installmentTotalAmount: number | undefined;
  if (installments.total && installments.total > 1) {
    const curParcel = installments.current ?? 1;
    if (installments.amountIsPerInstallment) {
      txAmount = Number(amount.toFixed(2));
      installmentTotalAmount = Number((txAmount * installments.total).toFixed(2));
    } else {
      installmentTotalAmount = Number(amount.toFixed(2));
      txAmount = computeInstallmentParcelAmount(installmentTotalAmount, installments.total, curParcel);
    }
  }

  // Pick best matching account: cardLast4 -> rule default -> account in same currency -> first account
  let accountId = accounts[0]?.id ?? 'acc_revolut_eur';
  if (cardLast4) {
    const byLast4 = accounts.find((a) => a.last4 === cardLast4);
    if (byLast4) accountId = byLast4.id;
  } else if (matchedRule && accounts.some((a) => a.id === matchedRule.defaultAccountId)) {
    accountId = matchedRule.defaultAccountId;
  } else {
    const byCurrency = accounts.find((a) => a.currency === currency);
    if (byCurrency) accountId = byCurrency.id;
  }

  const nowDate = receivedAt.slice(0, 10) || todayISO();
  const nowTime = new Date(receivedAt).toTimeString().slice(0, 5);
  const rawId = uid('notif');
  const txId = uid('tx');

  const tx: Transaction = {
    id: txId,
    type: txType,
    amount: txAmount,
    currency,
    merchant: merchant || `${payload.appName} — Compra`,
    description:
      installmentTotalAmount && installments.total
        ? `Parcela ${installments.current ?? 1}/${installments.total} (total ${installmentTotalAmount.toFixed(2)} ${currency}) · ${payload.appName}`
        : `Capturado de ${payload.appName}: "${payload.text.slice(0, 90)}"`,
    date: nowDate,
    time: nowTime,
    category,
    accountId,
    status: settings.autoApproveNotifications && confidence >= 0.9 ? 'confirmed' : 'pending_review',
    origin: 'notification',
    rawNotificationId: rawId,
    installmentCurrent: installments.current,
    installmentTotal: installments.total,
    installmentTotalAmount,
    createdAt: receivedAt,
  };

  const raw: RawNotification = {
    id: rawId,
    nativeEventId: payload.eventId,
    packageName: payload.packageName,
    appName: payload.appName,
    title: payload.title,
    text: payload.text,
    receivedAt,
    status: 'parsed',
    parserUsed,
    parsedAmount: txAmount,
    parsedCurrency: currency,
    parsedMerchant: tx.merchant,
    transactionId: txId,
    confidence,
    reason,
  };

  await db.transaction('rw', [db.rawNotifications, db.transactions, db.accounts], async () => {
    await db.rawNotifications.put(raw);
    await db.transactions.put(tx);
    const acc = await db.accounts.get(accountId);
    if (acc) {
      // Convert this month's actual charge (parcel amount on installments) into account's native currency
      const amountInAccCurrency = convertCurrency(
        txAmount,
        currency,
        acc.currency ?? settings.primaryCurrency,
        settings.exchangeRatesToEur,
      );
      if (acc.type === 'credit_card') {
        const delta = txType === 'expense' ? amountInAccCurrency : -amountInAccCurrency;
        await db.accounts.update(accountId, { balance: Number((acc.balance + delta).toFixed(2)) });
      } else {
        const delta = txType === 'expense' ? -amountInAccCurrency : amountInAccCurrency;
        await db.accounts.update(accountId, { balance: Number((acc.balance + delta).toFixed(2)) });
      }
    }
  });

  return { raw, transaction: tx };
}

export const SAMPLE_MULTI_NOTIFICATIONS: {
  label: string;
  tag: string;
  payload: IncomingNotificationPayload;
}[] = [
  {
    label: 'Revolut (Portugal — EUR) · Pingo Doce',
    tag: 'EUR €',
    payload: {
      packageName: 'com.revolut.revolut',
      appName: 'Revolut',
      title: 'Card payment',
      text: 'You spent €27.40 at Pingo Doce Porto.',
    },
  },
  {
    label: 'PKO BP IKO (Polônia — PLN) · Biedronka BLIK',
    tag: 'PLN zł',
    payload: {
      packageName: 'pl.pkobp.iko',
      appName: 'PKO BP IKO (Polônia)',
      title: 'Płatność BLIK',
      text: 'Zapłacono 112,40 zł w BIEDRONKA WARSZAWA.',
    },
  },
  {
    label: 'MB WAY (Portugal — EUR) · Restaurante',
    tag: 'PT · MB WAY',
    payload: {
      packageName: 'pt.sibs.android.mbway',
      appName: 'MB WAY (Portugal)',
      title: 'Pagamento MB WAY',
      text: 'Pagamento aprovado de 18,50 € em TIME OUT MARKET LISBOA.',
    },
  },
  {
    label: 'Wise (Viagem Londres — GBP) · Tesco',
    tag: 'GBP £',
    payload: {
      packageName: 'com.transferwise.android',
      appName: 'Wise',
      title: 'Card payment',
      text: 'You spent £14.80 at Tesco Express London.',
    },
  },
  {
    label: 'Nubank (Brasil — BRL) · Parcelado 6x',
    tag: 'BRL R$',
    payload: {
      packageName: 'com.nu.production',
      appName: 'Nubank (BR)',
      title: 'Compra aprovada',
      text: 'Compra de R$ 119,90 aprovada em DECATHLON MORUMBI em 6x no cartão final 9034.',
    },
  },
  {
    label: 'Filtro Anti-Spam (Empréstimo / Promo)',
    tag: 'Spam',
    payload: {
      packageName: 'com.revolut.revolut',
      appName: 'Revolut',
      title: 'Special offer!',
      text: 'Upgrade to Metal today and get €50 cashback.',
    },
  },
];
