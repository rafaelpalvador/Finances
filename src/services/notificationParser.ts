import { db, getSettings } from '../db/database';
import type {
  ExpenseCategory,
  RawNotification,
  Transaction,
  TransactionType,
} from '../types/finance';
import { normalizeText, todayISO, uid } from '../utils/format';
import { parseNotificationWithGemini } from './geminiService';

export interface IncomingNotificationPayload {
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
];

const EXPENSE_HINTS = [
  /compra\s+(aprovada|no\s+cr[eé]dito|no\s+d[eé]bito|realizada|efetuada)/i,
  /voc[eê]\s+gastou/i,
  /pix\s+(enviado|realizado|transferido)/i,
  /transfer[eê]ncia\s+enviada/i,
  /pagamento\s+(aprovado|realizado|efetuado)/i,
  /d[eé]bito\s+em\s+conta/i,
];

const INCOME_HINTS = [
  /pix\s+recebido/i,
  /voc[eê]\s+recebeu/i,
  /transfer[eê]ncia\s+recebida/i,
  /dep[oó]sito\s+recebido/i,
  /sal[aá]rio/i,
];

const REFUND_HINTS = [/estorno/i, /estornad[oa]/i, /reembolso/i, /compra\s+cancelada/i];

export function inferCategoryLocally(
  merchant: string,
  learnings: { keyword: string; category: ExpenseCategory }[],
): ExpenseCategory {
  const norm = normalizeText(merchant);

  // 1. Check user-learned rules first!
  for (const l of learnings) {
    if (norm.includes(l.keyword) || l.keyword.includes(norm)) {
      return l.category;
    }
  }

  // 2. Brazilian merchant heuristics
  if (/(mercado|supermercado|assai|atacad|carrefour|pao de acucar|extra|dia |sonda|hortifruti|acougue|padaria|oba|zaffari|angeloni|big|mateus)/.test(norm)) {
    return 'Alimentação & Mercado';
  }
  if (/(ifood|rappi|uber eats|restaurante|burger|pizza|outback|mcdonald|starbucks|cafe|lanchonete|sushi|bar |churrascaria)/.test(norm)) {
    return 'Restaurantes & Delivery';
  }
  if (/(posto|shell|ipiranga|petrobras|br mania|uber|99app|99 pop|estacionamento|sem parar|veloe|pedagio|azul|latam|gol )/.test(norm)) {
    return 'Transporte & Combustível';
  }
  if (/(drogasil|droga raia|pague menos|pacheco|panvel|farmacia|drogaria|hospital|clinica|lab |fleury|smartfit|smart fit|academia|wellhub)/.test(norm)) {
    return 'Saúde & Farmácia';
  }
  if (/(netflix|spotify|disney|prime video|globoplay|hbo|max|youtube|google one|icloud|apple\.com|chatgpt|openai|adobe|microsoft)/.test(norm)) {
    return 'Assinaturas & Serviços';
  }
  if (/(petz|cobasi|petlove|veterinari|racao)/.test(norm)) {
    return 'Pet';
  }
  if (/(amazon|mercado livre|mercadolivre|shopee|magalu|magazine|shein|renner|riachuelo|zara|centauro|decathlon|cinema|ingresso)/.test(norm)) {
    return 'Lazer & Compras';
  }
  if (/(alura|udemy|coursera|escola|faculdade|livraria|saraiva|amazon kindle)/.test(norm)) {
    return 'Educação';
  }
  if (/(enel|sabesp|comgas|copel|cemig|vivo|claro|tim |oi |aluguel|condominio|iptu|leroy|telhanorte)/.test(norm)) {
    return 'Moradia & Contas';
  }

  return 'Outros';
}

function parseBRLAmount(text: string): number | null {
  const match = text.match(/R\$\s*([\d.]+,\d{2})/i) ?? text.match(/valor\s*(?:de)?\s*([\d.]+,\d{2})/i);
  if (!match || !match[1]) return null;
  const numeric = Number(match[1].replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function extractInstallments(text: string): { current?: number; total?: number } {
  const slash = text.match(/(\d{1,2})\s*\/\s*(\d{1,2})/);
  if (slash) {
    const cur = Number(slash[1]);
    const tot = Number(slash[2]);
    if (cur >= 1 && tot > 1 && tot <= 48 && cur <= tot) {
      return { current: cur, total: tot };
    }
  }
  const times = text.match(/em\s+(\d{1,2})\s*x/i);
  if (times) {
    const tot = Number(times[1]);
    if (tot > 1 && tot <= 48) {
      return { current: 1, total: tot };
    }
  }
  return {};
}

function extractCardLast4(text: string): string | undefined {
  const m = text.match(/final\s*(\d{4})/i) ?? text.match(/\*{2,4}\s*(\d{4})/);
  return m?.[1];
}

function cleanMerchantName(raw: string): string {
  const cleaned = raw
    .replace(/\s+(no|com|pelo|via)\s+(cart[aã]o|cr[eé]dito|d[eé]bito|pix).*$/i, '')
    .replace(/\s+valor\s+R\$.*$/i, '')
    .replace(/\s+em\s+\d+x.*$/i, '')
    .replace(/[.,;:\-]+$/, '')
    .trim();

  if (!cleaned) return 'Compra detectada';
  // Convert ALL CAPS merchant strings nicely
  if (cleaned === cleaned.toUpperCase() && cleaned.length > 3) {
    return cleaned
      .toLowerCase()
      .replace(/(^|\s)\S/g, (l) => l.toUpperCase());
  }
  return cleaned;
}

function extractMerchantLocally(title: string, text: string): string | null {
  const full = `${title} — ${text}`;

  // Pattern 1: "em ESTABELECIMENTO" or "no estabelecimento X"
  const mEm = text.match(/(?:aprovada|gastou|compra|pagamento|realizada)[\s\S]{0,35}?\bem\s+([^.\n]+?)(?:\s+no\s+cart|\s+com\s+seu|\s+em\s+\d+x|\s+valor|\.$|$)/i);
  if (mEm?.[1]) return cleanMerchantName(mEm[1]);

  // Pattern 2: "CARTAO FINAL 9034: ESTABELECIMENTO VALOR R$" (Itaú style)
  const mColon = text.match(/:\s*([^:\n]+?)\s+(?:valor\s+)?R\$/i);
  if (mColon?.[1]) return cleanMerchantName(mColon[1]);

  // Pattern 3: "para NOME" (Pix enviado)
  const mPara = text.match(/para\s+([^.\n]+?)(?:\s+no\s+valor|\s+de\s+R\$|\.$|$)/i);
  if (mPara?.[1]) return cleanMerchantName(mPara[1]);

  // Pattern 4: "de NOME" (Pix recebido)
  const mDe = text.match(/receb\w+[\s\S]{0,20}?\bde\s+([^.\n]+?)(?:\s+no\s+valor|\.$|$)/i);
  if (mDe?.[1] && !mDe[1].startsWith('R$')) return cleanMerchantName(mDe[1]);

  // Pattern 5: "estabelecimento X"
  const mEst = full.match(/estabelecimento\s+([^.\n]+)/i);
  if (mEst?.[1]) return cleanMerchantName(mEst[1]);

  return null;
}

export async function ingestNotification(
  payload: IncomingNotificationPayload,
): Promise<{ raw: RawNotification; transaction?: Transaction }> {
  const receivedAt = payload.receivedAt ?? new Date().toISOString();
  const fullText = `${payload.title} ${payload.text}`;

  // Duplicate check within last 3 minutes with same text
  const recentRaw = await db.rawNotifications
    .orderBy('receivedAt')
    .reverse()
    .limit(15)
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
    return { raw: dup };
  }

  // Marketing / spam filter
  if (MARKETING_PATTERNS.some((re) => re.test(fullText))) {
    const ignored: RawNotification = {
      id: uid('notif'),
      packageName: payload.packageName,
      appName: payload.appName,
      title: payload.title,
      text: payload.text,
      receivedAt,
      status: 'ignored_marketing',
      parserUsed: 'local_regex',
      reason: 'Filtro anti-spam: oferta/propaganda ou lembrete de fatura ignorado',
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

  // Tier 1: Local BR Regex Parser
  let amount = parseBRLAmount(fullText);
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
  let confidence = amount && merchant && hasTransactionHint ? 0.94 : amount ? 0.62 : 0.25;
  let reason: string | undefined;

  // Tier 2: Google Gemini Fallback when bank changes template or regex confidence is low!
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
      merchant = aiResult.merchant;
      txType = aiResult.type;
      category = txType === 'income' ? 'Salário & Receitas' : aiResult.category;
      installments = {
        current: aiResult.installmentCurrent,
        total: aiResult.installmentTotal,
      };
      cardLast4 = aiResult.cardLast4 ?? cardLast4;
      parserUsed = 'gemini_ai';
      confidence = aiResult.confidence;
      reason = 'Interpretado via Fallback Google Gemini (formato fora do padrão regex)';
    } catch (err) {
      reason = `Fallback Gemini indisponível: ${err instanceof Error ? err.message : 'erro'}`;
    }
  }

  if (!amount) {
    const failed: RawNotification = {
      id: uid('notif'),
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
        'Não foi possível identificar o valor em R$. Configure a API Key do Google Gemini para interpretar notificações fora do padrão.',
    };
    await db.rawNotifications.put(failed);
    return { raw: failed };
  }

  // Pick account by cardLast4 -> notificationRule -> first credit card/checking
  let accountId = accounts[0]?.id ?? 'acc_nubank_cc';
  if (cardLast4) {
    const byLast4 = accounts.find((a) => a.last4 === cardLast4);
    if (byLast4) accountId = byLast4.id;
  } else {
    const rule = rules.find((r) => r.packageName === payload.packageName);
    if (rule) accountId = rule.defaultAccountId;
  }

  const nowDate = receivedAt.slice(0, 10) || todayISO();
  const nowTime = new Date(receivedAt).toTimeString().slice(0, 5);
  const rawId = uid('notif');
  const txId = uid('tx');

  const tx: Transaction = {
    id: txId,
    type: txType,
    amount,
    merchant: merchant || `${payload.appName} — Compra`,
    description: `Capturado de ${payload.appName}: "${payload.text.slice(0, 90)}"`,
    date: nowDate,
    time: nowTime,
    category,
    accountId,
    status: settings.autoApproveNotifications && confidence >= 0.9 ? 'confirmed' : 'pending_review',
    origin: 'notification',
    rawNotificationId: rawId,
    installmentCurrent: installments.current,
    installmentTotal: installments.total,
    createdAt: receivedAt,
  };

  const raw: RawNotification = {
    id: rawId,
    packageName: payload.packageName,
    appName: payload.appName,
    title: payload.title,
    text: payload.text,
    receivedAt,
    status: 'parsed',
    parserUsed,
    parsedAmount: amount,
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
      if (acc.type === 'credit_card') {
        const delta = txType === 'expense' ? amount : -amount;
        await db.accounts.update(accountId, { balance: Number((acc.balance + delta).toFixed(2)) });
      } else {
        const delta = txType === 'expense' ? -amount : amount;
        await db.accounts.update(accountId, { balance: Number((acc.balance + delta).toFixed(2)) });
      }
    }
  });

  return { raw, transaction: tx };
}

export const SAMPLE_BR_NOTIFICATIONS: {
  label: string;
  tag: string;
  payload: IncomingNotificationPayload;
}[] = [
  {
    label: 'Nubank — Supermercado (Pronto p/ Match com NF)',
    tag: 'Crédito',
    payload: {
      packageName: 'com.nu.production',
      appName: 'Nubank',
      title: 'Compra aprovada',
      text: 'Compra de R$ 143,70 aprovada em SUPERMERCADO SONDA LOJA 15 no cartão final 4821.',
    },
  },
  {
    label: 'Itaú — Compra Parcelada em 6x',
    tag: 'Parcelado',
    payload: {
      packageName: 'com.itau',
      appName: 'Itaú / Itaú Cartões',
      title: 'Itaú Cartões',
      text: 'COMPRA APROVADA NO CARTAO FINAL 9034: DECATHLON MORUMBI VALOR R$ 119,90 em 6x',
    },
  },
  {
    label: 'Inter — Pix Enviado',
    tag: 'Pix',
    payload: {
      packageName: 'br.com.intermedium',
      appName: 'Banco Inter',
      title: 'Pix enviado',
      text: 'Pix enviado no valor de R$ 85,00 para PADARIA BELLA PAULISTA.',
    },
  },
  {
    label: 'Nubank — Estorno / Reembolso',
    tag: 'Estorno',
    payload: {
      packageName: 'com.nu.production',
      appName: 'Nubank',
      title: 'Estorno recebido',
      text: 'Você recebeu um estorno de R$ 42,50 em UBER TRIP no cartão final 4821.',
    },
  },
  {
    label: 'Nubank — Spam de Empréstimo (Deve Ignorar)',
    tag: 'Filtro Spam',
    payload: {
      packageName: 'com.nu.production',
      appName: 'Nubank',
      title: 'Empréstimo pré-aprovado',
      text: 'Você tem R$ 18.000,00 de empréstimo pré-aprovado! Simule agora no app.',
    },
  },
  {
    label: 'Formato Incomum (Testa Fallback Google Gemini)',
    tag: 'IA Fallback',
    payload: {
      packageName: 'com.c6bank.app',
      appName: 'C6 Bank',
      title: 'Movimentação Cartão Carbon',
      text: 'Passou no débito/crédito: Cafeteria Grão Especial - quarenta e sete reais e cinquenta centavos (47,50).',
    },
  },
];
