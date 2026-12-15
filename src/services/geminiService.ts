import { GoogleGenAI } from '@google/genai';
import { db, getSettings, incrementAiCall } from '../db/database';
import {
  convertCurrency,
  formatMoney,
  normalizeCurrencyCode,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from './currencyService';
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ParsedReceiptDraft,
} from '../types/finance';
import { todayISO } from '../utils/format';
import { computePersonalInflation } from './analyticsService';

export const DEFAULT_EXTRACTION_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_ANALYSIS_MODEL = 'gemini-4-neon';

export const GEMINI_MODELS = [
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite (Mais rápido e econômico — ideal p/ OCR e notificações)',
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash (Multimodal rápido de alta precisão)',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Gemini 4 ágil e equilibrado)',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon (Inteligência frontier + resposta rápida)',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon (Raciocínio máximo — análises financeiras profundas)',
  },
  {
    id: 'gemini-3.6-flash',
    label: 'Gemini 3.6 Flash (Estável)',
  },
];

export function migrateLegacyModelId(model: string | undefined, role: 'extraction' | 'analysis'): string {
  const m = (model || '').trim();
  if (!m || m.startsWith('gemini-2.0') || m.startsWith('gemini-2.5') || m === 'gemini-4-argon') {
    if (m === 'gemini-4-argon') return 'gemini-4-carbon';
    return role === 'extraction' ? DEFAULT_EXTRACTION_MODEL : DEFAULT_ANALYSIS_MODEL;
  }
  return m;
}

export async function fetchAvailableGeminiModels(
  apiKey: string,
): Promise<{ id: string; label: string }[]> {
  if (!apiKey.trim()) {
    throw new Error('Informe sua API Key primeiro.');
  }
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey.trim())}`,
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Erro HTTP ${res.status}: ${errText.slice(0, 160)}`);
  }
  const data = (await res.json()) as {
    models?: {
      name?: string;
      displayName?: string;
      supportedGenerationMethods?: string[];
    }[];
  };
  const list = (data.models ?? [])
    .filter(
      (m) =>
        m.name &&
        m.name.includes('gemini') &&
        !m.name.includes('embedding') &&
        !m.name.includes('tts') &&
        !m.name.includes('image') &&
        (m.supportedGenerationMethods ?? []).includes('generateContent'),
    )
    .map((m) => {
      const id = (m.name ?? '').replace(/^models\//, '');
      return {
        id,
        label: m.displayName ? `${m.displayName} (${id})` : id,
      };
    });

  // Sort newest Gemini 4 -> Gemini 3 -> others
  list.sort((a, b) => b.id.localeCompare(a.id));
  return list;
}

const CURRENCY_CODES_LIST = SUPPORTED_CURRENCIES.map((c) => c.code).join('" | "');

function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    return trimmed.slice(start, end + 1);
  }
  return trimmed;
}

function sanitizeCategory(raw: string | undefined): ExpenseCategory {
  if (!raw) return 'Outros';
  const match = EXPENSE_CATEGORIES.find(
    (c) => c.toLowerCase() === raw.trim().toLowerCase(),
  );
  if (match) return match;
  const lower = raw.toLowerCase();
  if (lower.includes('aliment') || lower.includes('mercado') || lower.includes('horti')) {
    return 'Alimentação & Mercado';
  }
  if (lower.includes('restaur') || lower.includes('delivery') || lower.includes('ifood')) {
    return 'Restaurantes & Delivery';
  }
  if (lower.includes('limp') || lower.includes('casa') || lower.includes('higiene')) {
    return 'Casa & Limpeza';
  }
  if (lower.includes('transp') || lower.includes('combust') || lower.includes('uber')) {
    return 'Transporte & Combustível';
  }
  if (lower.includes('saud') || lower.includes('farm') || lower.includes('medic')) {
    return 'Saúde & Farmácia';
  }
  if (lower.includes('assinat') || lower.includes('stream') || lower.includes('servi')) {
    return 'Assinaturas & Serviços';
  }
  if (lower.includes('pet') || lower.includes('racao') || lower.includes('ração')) {
    return 'Pet';
  }
  if (lower.includes('educ') || lower.includes('curso') || lower.includes('livro')) {
    return 'Educação';
  }
  if (lower.includes('morad') || lower.includes('alug') || lower.includes('energ')) {
    return 'Moradia & Contas';
  }
  if (lower.includes('lazer') || lower.includes('compr')) {
    return 'Lazer & Compras';
  }
  return 'Outros';
}

export async function testGeminiConnection(
  apiKey: string,
  model: string,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  if (!apiKey.trim()) {
    return { ok: false, latencyMs: 0, message: 'Informe sua API Key do Google AI Studio.' };
  }
  const started = performance.now();
  try {
    const ai = new GoogleGenAI({ apiKey: apiKey.trim() });
    const response = await ai.models.generateContent({
      model,
      contents: 'Responda apenas com a palavra: CONECTADO',
    });
    const latencyMs = Math.round(performance.now() - started);
    const text = (response.text ?? '').trim();
    return {
      ok: true,
      latencyMs,
      message: `Conexão ativa com ${model} (${latencyMs}ms). Resposta: "${text || 'OK'}"`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const msg = err instanceof Error ? err.message : 'Erro desconhecido ao conectar com Gemini.';
    return { ok: false, latencyMs, message: msg };
  }
}

/**
 * Masks sensitive identifiers (card last-4 digits, CPF/CNPJ/NIF/IBAN, bank app name)
 * before sending notification text to Gemini when anonymizePrompts is enabled.
 */
export function anonymizeNotificationForAi(input: {
  appName: string;
  title: string;
  text: string;
}): { appName: string; title: string; text: string } {
  const maskSensitive = (s: string) =>
    s
      .replace(/(final|ending\s+in|ko[nń]c[oó]wka)\s*\d{4}/gi, '$1 XXXX')
      .replace(/\*{2,4}\s*\d{4}/g, '**** XXXX')
      .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, '[IBAN]')
      .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[DOC]')
      .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[CNPJ]');

  return {
    appName: 'Banco',
    title: maskSensitive(input.title),
    text: maskSensitive(input.text),
  };
}

export async function parseNotificationWithGemini(input: {
  appName: string;
  title: string;
  text: string;
}): Promise<{
  isPurchase: boolean;
  isMarketing: boolean;
  type: 'expense' | 'income' | 'refund';
  amount: number;
  currency: CurrencyCode;
  merchant: string;
  category: ExpenseCategory;
  installmentCurrent?: number;
  installmentTotal?: number;
  cardLast4?: string;
  confidence: number;
  reason?: string;
}> {
  const settings = await getSettings();
  if (!settings.geminiApiKey.trim()) {
    throw new Error('Chave da API do Google Gemini não configurada.');
  }

  const safeInput = settings.anonymizePrompts ? anonymizeNotificationForAi(input) : input;

  const ai = new GoogleGenAI({ apiKey: settings.geminiApiKey.trim() });
  const prompt = `Você é um parser financeiro internacional de notificações bancárias (Europa: Portugal, Polônia, UE, Reino Unido; Brasil; EUA).
Analise a notificação abaixo (pode estar em português, polonês, inglês, espanhol, alemão, etc.) e devolva APENAS JSON válido:
{
  "isPurchase": boolean,
  "isMarketing": boolean,
  "type": "expense" | "income" | "refund",
  "amount": number,
  "currency": "${CURRENCY_CODES_LIST}",
  "merchant": string,
  "category": "${EXPENSE_CATEGORIES.join('" | "')}",
  "installmentCurrent": number | null,
  "installmentTotal": number | null,
  "cardLast4": string | null,
  "confidence": number,
  "reason": string
}

Regras:
- Identifique a moeda exata (€/EUR, zł/PLN, R$/BRL, £/GBP, $/USD, CHF, CZK, HUF, SEK, DKK, NOK, CAD, JPY). Se não aparecer explicitamente, use "${settings.primaryCurrency}".
- Ignore ofertas de empréstimo, promoções, upgrades e lembretes de fatura -> isPurchase=false, isMarketing=true.
- Limpe o nome do estabelecimento.

App: ${safeInput.appName}
Título: ${safeInput.title}
Texto: ${safeInput.text}`;

  const response = await ai.models.generateContent({
    model: migrateLegacyModelId(settings.extractionModel, 'extraction'),
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      temperature: 0.1,
    },
  });

  await incrementAiCall('notifications');
  const parsed = JSON.parse(extractJsonString(response.text ?? '{}'));
  return {
    isPurchase: Boolean(parsed.isPurchase),
    isMarketing: Boolean(parsed.isMarketing),
    type: parsed.type === 'income' || parsed.type === 'refund' ? parsed.type : 'expense',
    amount: Number(parsed.amount) || 0,
    currency: normalizeCurrencyCode(String(parsed.currency || ''), settings.primaryCurrency),
    merchant: String(parsed.merchant || 'Estabelecimento').trim(),
    category: sanitizeCategory(parsed.category),
    installmentCurrent: parsed.installmentCurrent ? Number(parsed.installmentCurrent) : undefined,
    installmentTotal: parsed.installmentTotal ? Number(parsed.installmentTotal) : undefined,
    cardLast4: parsed.cardLast4 ? String(parsed.cardLast4) : undefined,
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0.8)),
    reason: parsed.reason ? String(parsed.reason) : undefined,
  };
}

export async function extractReceiptWithGemini(
  imageBase64: string,
  mimeType: string,
): Promise<ParsedReceiptDraft> {
  const settings = await getSettings();
  if (!settings.geminiApiKey.trim()) {
    throw new Error(
      'Configure sua chave da API do Google Gemini em "Google AI" para ler fotos reais de faturas/notas.',
    );
  }

  const learnings = await db.categoryLearnings.where('scope').equals('product').toArray();
  const learningHint = learnings.length
    ? `\nPreferências de categoria aprendidas do usuário:\n${learnings
        .slice(0, 25)
        .map((l) => `- "${l.keyword}" => ${l.category}`)
        .join('\n')}`
    : '';

  const ai = new GoogleGenAI({ apiKey: settings.geminiApiKey.trim() });

  const isPdf = mimeType.toLowerCase().includes('pdf');
  const prompt = `Você é um especialista em OCR e auditoria de Faturas, Recibos e Documentos PDF Internacionais:
- Portugal (Fatura / Fatura Simplificada PDF ou foto / NIF / EUR €)
- Polônia (Paragon Fiskalny / Faktura VAT PDF ou foto / NIP / PLN zł)
- Outros países europeus (EUR, GBP, CHF, CZK, HUF, SEK, DKK, NOK)
- Brasil (NFC-e / DANFE / NFS-e PDF ou foto / CNPJ / BRL R$) e EUA/Canadá.

Leia ${isPdf ? 'todas as páginas deste documento PDF' : 'a imagem desta nota/fatura'} e extraia TODOS os produtos/serviços linha por linha com máxima precisão matemática.

Retorne APENAS JSON válido no seguinte formato:
{
  "storeName": string,
  "cnpj": string | null,
  "purchaseDate": "YYYY-MM-DD",
  "purchaseTime": "HH:mm" | null,
  "paymentMethod": string | null,
  "currency": "${CURRENCY_CODES_LIST}",
  "subtotal": number,
  "discount": number,
  "total": number,
  "accessKey": string | null,
  "items": [
    {
      "rawName": string,
      "normalizedName": string,
      "brand": string | null,
      "quantity": number,
      "unit": "UN" | "KG" | "L" | "G" | "ML" | "PCT",
      "unitPrice": number,
      "discount": number,
      "totalPrice": number,
      "category": "${EXPENSE_CATEGORIES.join('" | "')}"
    }
  ]
}

Regras obrigatórias:
1. Identifique corretamente a moeda do cupom ("currency": EUR para Portugal/UE, PLN para Polônia/zł, BRL para Brasil/R$, GBP para UK, etc.).
2. "cnpj" aceita NIF (Portugal), NIP (Polônia), VAT ID (UE) ou CNPJ (Brasil).
3. "purchaseDate" DEVE ser a DATA REAL DE EMISSÃO impressa na nota (não a data do scan).
4. Normalize "normalizedName" em português claro e consistente (ex: "MLEKO UHT 1L" -> "Leite 1L", "CAFE DELTA 250G" -> "Café Torrado 250g") para permitir comparar preços entre países/mercados.
5. Categorize CADA ITEM individualmente.${learningHint}`;

  const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;

  const response = await ai.models.generateContent({
    model: migrateLegacyModelId(settings.extractionModel, 'extraction'),
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: mimeType || 'image/jpeg',
              data: cleanBase64,
            },
          },
        ],
      },
    ],
    config: {
      responseMimeType: 'application/json',
      temperature: 0.1,
    },
  });

  await incrementAiCall('ocr');
  const parsed = JSON.parse(extractJsonString(response.text ?? '{}'));
  const validUnits = new Set(['UN', 'KG', 'L', 'G', 'ML', 'PCT']);
  const detectedCurrency = normalizeCurrencyCode(
    String(parsed.currency || ''),
    settings.primaryCurrency,
  );

  const items = Array.isArray(parsed.items)
    ? parsed.items.map((it: Record<string, unknown>) => {
        const qty = Number(it.quantity) || 1;
        const unitPrice = Number(it.unitPrice) || 0;
        const discount = Number(it.discount) || 0;
        const totalPrice =
          Number(it.totalPrice) || Number((qty * unitPrice - discount).toFixed(2));
        const unitRaw = String(it.unit || 'UN').toUpperCase();
        return {
          rawName: String(it.rawName || it.normalizedName || 'Produto'),
          normalizedName: String(it.normalizedName || it.rawName || 'Produto'),
          brand: it.brand ? String(it.brand) : undefined,
          quantity: qty,
          unit: (validUnits.has(unitRaw) ? unitRaw : 'UN') as
            | 'UN'
            | 'KG'
            | 'L'
            | 'G'
            | 'ML'
            | 'PCT',
          unitPrice,
          discount,
          totalPrice,
          category: sanitizeCategory(String(it.category || '')),
        };
      })
    : [];

  const computedSubtotal = items.reduce(
    (acc: number, item: { totalPrice: number; discount: number }) =>
      acc + item.totalPrice + item.discount,
    0,
  );
  const discount = Number(parsed.discount) || 0;
  const subtotal = Number(parsed.subtotal) || Number(computedSubtotal.toFixed(2));
  const total =
    Number(parsed.total) ||
    Number(
      items.reduce((acc: number, item: { totalPrice: number }) => acc + item.totalPrice, 0).toFixed(2),
    );

  return {
    storeName: String(parsed.storeName || 'Estabelecimento não identificado'),
    cnpj: parsed.cnpj ? String(parsed.cnpj) : undefined,
    purchaseDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.purchaseDate || ''))
      ? String(parsed.purchaseDate)
      : todayISO(),
    purchaseTime: parsed.purchaseTime ? String(parsed.purchaseTime) : undefined,
    paymentMethod: parsed.paymentMethod ? String(parsed.paymentMethod) : undefined,
    currency: detectedCurrency,
    subtotal,
    discount,
    total,
    accessKey: parsed.accessKey ? String(parsed.accessKey) : undefined,
    extractionEngine: 'gemini_vision',
    items,
  };
}

export async function buildFinancialContextSummary(anonymize: boolean): Promise<string> {
  const [accounts, transactions, items, subscriptions, budgets, settings] = await Promise.all([
    db.accounts.toArray(),
    db.transactions.toArray(),
    db.receiptItems.toArray(),
    db.subscriptions.toArray(),
    db.budgets.toArray(),
    getSettings(),
  ]);

  const primary = settings.primaryCurrency;
  const rates = settings.exchangeRatesToEur;
  const currentMonth = todayISO().slice(0, 7);
  const monthTx = transactions.filter((t) => t.date.startsWith(currentMonth));
  const monthExpenses = monthTx.filter((t) => t.type === 'expense');

  const totalExpenses = monthExpenses.reduce(
    (s, t) => s + convertCurrency(t.amount, t.currency ?? primary, primary, rates),
    0,
  );
  const totalIncome = monthTx
    .filter((t) => t.type === 'income')
    .reduce(
      (s, t) => s + convertCurrency(t.amount, t.currency ?? primary, primary, rates),
      0,
    );

  const byCategory: Record<string, number> = {};
  for (const tx of monthExpenses) {
    const cur = tx.currency ?? primary;
    if (tx.categorySplits && tx.categorySplits.length > 0) {
      for (const sp of tx.categorySplits) {
        byCategory[sp.category] =
          (byCategory[sp.category] ?? 0) + convertCurrency(sp.amount, cur, primary, rates);
      }
    } else {
      byCategory[tx.category] =
        (byCategory[tx.category] ?? 0) + convertCurrency(tx.amount, cur, primary, rates);
    }
  }

  const inflation = computePersonalInflation(items, primary, rates);

  const lines: string[] = [
    `RESUMO FINANCEIRO MULTI-MOEDA DO USUÁRIO (${currentMonth} | Moeda Principal: ${primary}):`,
    `- Taxas de referência (1 EUR): PLN=${rates.PLN}, BRL=${rates.BRL}, GBP=${rates.GBP}, USD=${rates.USD}`,
    `- Renda mensal esperada: ${formatMoney(settings.monthlyExpectedIncome, primary)} | Receitas no mês: ${formatMoney(totalIncome, primary)}`,
    `- Meta mensal de poupança: ${formatMoney(settings.savingsGoalMonthly, primary)}`,
    `- Total gasto no mês (convertido p/ ${primary}): ${formatMoney(totalExpenses, primary)}`,
    `- Contas e cartões (em suas moedas nativas):`,
    ...accounts.map((a) => {
      const aCur = a.currency ?? primary;
      return `  * ${anonymize ? a.type : a.name} (${aCur}): ${
        a.type === 'credit_card'
          ? `fatura ${formatMoney(a.balance, aCur)}`
          : `saldo ${formatMoney(a.balance, aCur)}`
      }`;
    }),
    `- Gastos por categoria (em ${primary}):`,
    ...Object.entries(byCategory)
      .sort((a, b) => b[1] - a[1])
      .map(([cat, val]) => {
        const b = budgets.find((bg) => bg.category === cat);
        return `  * ${cat}: ${formatMoney(val, primary)}${
          b ? ` (orçamento: ${formatMoney(b.monthlyLimit, primary)})` : ''
        }`;
      }),
    `- Assinaturas ativas (${subscriptions.filter((s) => s.active).length}):`,
    ...subscriptions
      .filter((s) => s.active)
      .map(
        (s) =>
          `  * ${s.name}: ${formatMoney(s.amount, s.currency ?? primary)}/${
            s.billingCycle === 'monthly' ? 'mês' : 'ano'
          }`,
      ),
    `- Inflação pessoal do carrinho (base ${primary}): ${inflation.overallInflationPct >= 0 ? '+' : ''}${inflation.overallInflationPct.toFixed(1)}% em ${inflation.trackedProductsCount} produtos.`,
    `- Últimas 15 transações (valor original + moeda):`,
    ...transactions
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 15)
      .map(
        (t) =>
          `  * ${t.date} | ${anonymize ? t.category : t.merchant} | ${formatMoney(
            t.amount,
            t.currency ?? primary,
          )} (${t.currency ?? primary}) | ${t.category}`,
      ),
  ];

  return lines.join('\n');
}

export async function askGeminiCopilot(userQuestion: string): Promise<{
  answer: string;
  modelUsed: string;
}> {
  const settings = await getSettings();
  const context = await buildFinancialContextSummary(settings.anonymizePrompts);

  if (!settings.geminiApiKey.trim()) {
    return {
      modelUsed: 'motor-local-offline',
      answer: `Modo Offline Ativo (sem chave Gemini configurada)\n\nResumo multi-moeda atual (base ${settings.primaryCurrency}):\n\n${context
        .split('\n')
        .slice(0, 8)
        .join('\n')}\n\nPara análises aprofundadas entre países/moedas (ex.: custo de vida Portugal vs Polônia) e leitura automática de fotos e PDFs de faturas, cole sua Google AI Studio API Key ao lado.`,
    };
  }

  const ai = new GoogleGenAI({ apiKey: settings.geminiApiKey.trim() });
  const model = migrateLegacyModelId(settings.analysisModel, 'analysis');

  const systemPrompt = `Você é o Copiloto Financeiro Multi-Moeda do Nexo Finanças (especializado em quem vive na Europa / viaja entre países como Portugal, Polônia e Brasil).
Responda em português usando os dados reais abaixo. Sempre deixe clara a moeda principal (${settings.primaryCurrency}) e destaque diferenças de preço/custo de vida entre países quando relevante.

${context}`;

  const response = await ai.models.generateContent({
    model,
    contents: `${systemPrompt}\n\nPERGUNTA DO USUÁRIO:\n${userQuestion}`,
    config: {
      temperature: 0.35,
    },
  });

  await incrementAiCall('chat');
  return {
    answer: (response.text ?? 'Não recebi resposta do modelo. Tente novamente.').trim(),
    modelUsed: model,
  };
}
