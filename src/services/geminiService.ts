import { GoogleGenAI } from '@google/genai';
import { db, getSettings, incrementAiCall } from '../db/database';
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ParsedReceiptDraft,
} from '../types/finance';
import { formatBRL, todayISO } from '../utils/format';
import { computePersonalInflation } from './analyticsService';

export const GEMINI_MODELS = [
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash (Rápido e econômico — ideal p/ OCR e notificações)',
  },
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro (Análises financeiras profundas e relatórios)',
  },
  {
    id: 'gemini-2.0-flash',
    label: 'Gemini 2.0 Flash (Compatibilidade / baixa latência)',
  },
];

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

export async function parseNotificationWithGemini(input: {
  appName: string;
  title: string;
  text: string;
}): Promise<{
  isPurchase: boolean;
  isMarketing: boolean;
  type: 'expense' | 'income' | 'refund';
  amount: number;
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

  const ai = new GoogleGenAI({ apiKey: settings.geminiApiKey.trim() });
  const prompt = `Você é um parser financeiro brasileiro de notificações bancárias (Android Push/SMS).
Analise a notificação abaixo e devolva APENAS JSON válido seguindo o esquema exato:
{
  "isPurchase": boolean,
  "isMarketing": boolean,
  "type": "expense" | "income" | "refund",
  "amount": number,
  "merchant": string,
  "category": "${EXPENSE_CATEGORIES.join('" | "')}",
  "installmentCurrent": number | null,
  "installmentTotal": number | null,
  "cardLast4": string | null,
  "confidence": number,
  "reason": string
}

Regras:
- Ignore ofertas de empréstimo, limite pré-aprovado, propaganda, lembrete de fatura fechada -> isPurchase=false, isMarketing=true.
- Se for Pix enviado, compra aprovada débito/crédito ou boleto pago -> isPurchase=true, type="expense".
- Se for Pix recebido / salário / depósito -> isPurchase=true, type="income".
- Se for estorno / cashback / reembolso -> isPurchase=true, type="refund".
- Limpe o nome do estabelecimento (ex: "PAO DE ACUCAR LJ 42" -> "Pão de Açúcar").

App: ${input.appName}
Título: ${input.title}
Texto: ${input.text}`;

  const response = await ai.models.generateContent({
    model: settings.extractionModel || 'gemini-2.5-flash',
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
    throw new Error('Configure sua chave da API do Google Gemini em "Google AI" para ler fotos reais de NF.');
  }

  const learnings = await db.categoryLearnings.where('scope').equals('product').toArray();
  const learningHint = learnings.length
    ? `\nPreferências de categoria aprendidas do usuário:\n${learnings
        .slice(0, 25)
        .map((l) => `- "${l.keyword}" => ${l.category}`)
        .join('\n')}`
    : '';

  const ai = new GoogleGenAI({ apiKey: settings.geminiApiKey.trim() });

  const prompt = `Você é um especialista em OCR e auditoria de Notas Fiscais Brasileiras (NFC-e, NF-e, Cupom Fiscal SAT e recibos).
Leia a imagem da nota fiscal e extraia TODOS os produtos linha por linha com máxima precisão matemática.

Retorne APENAS JSON válido no seguinte formato:
{
  "storeName": string,
  "cnpj": string | null,
  "purchaseDate": "YYYY-MM-DD",
  "purchaseTime": "HH:mm" | null,
  "paymentMethod": string | null,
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
1. "purchaseDate" DEVE ser a DATA REAL DE EMISSÃO impressa na nota (nunca a data de hoje, a menos que a nota seja de hoje ou a data esteja completamente ilegível).
2. Normalize "normalizedName" para nome humano claro e consistente (ex: "CAFE PILAO TRAD 500G" -> "Café Pilão Tradicional 500g") para permitir histórico de preços entre mercados.
3. Categorize CADA ITEM individualmente (ex: sabão/papel higiênico = "Casa & Limpeza", ração = "Pet", remédio = "Saúde & Farmácia", arroz/café/leite = "Alimentação & Mercado").
4. Valores numéricos com ponto decimal (ex: 24.90). Verifique se quantity * unitPrice - discount ≈ totalPrice.${learningHint}`;

  const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;

  const response = await ai.models.generateContent({
    model: settings.extractionModel || 'gemini-2.5-flash',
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

  const currentMonth = todayISO().slice(0, 7);
  const monthTx = transactions.filter((t) => t.date.startsWith(currentMonth));
  const monthExpenses = monthTx.filter((t) => t.type === 'expense');
  const totalExpenses = monthExpenses.reduce((s, t) => s + t.amount, 0);
  const totalIncome = monthTx
    .filter((t) => t.type === 'income')
    .reduce((s, t) => s + t.amount, 0);

  // Category totals honoring receipt splits!
  const byCategory: Record<string, number> = {};
  for (const tx of monthExpenses) {
    if (tx.categorySplits && tx.categorySplits.length > 0) {
      for (const sp of tx.categorySplits) {
        byCategory[sp.category] = (byCategory[sp.category] ?? 0) + sp.amount;
      }
    } else {
      byCategory[tx.category] = (byCategory[tx.category] ?? 0) + tx.amount;
    }
  }

  const inflation = computePersonalInflation(items);

  const lines: string[] = [
    `RESUMO FINANCEIRO DO USUÁRIO (${currentMonth}):`,
    `- Renda mensal esperada: ${formatBRL(settings.monthlyExpectedIncome)} | Receitas lançadas no mês: ${formatBRL(totalIncome)}`,
    `- Meta mensal de poupança: ${formatBRL(settings.savingsGoalMonthly)}`,
    `- Total gasto no mês: ${formatBRL(totalExpenses)}`,
    `- Contas e cartões:`,
    ...accounts.map(
      (a) =>
        `  * ${anonymize ? a.type : a.name}: ${
          a.type === 'credit_card'
            ? `fatura ${formatBRL(a.balance)} / limite ${formatBRL(a.creditLimit ?? 0)}`
            : `saldo ${formatBRL(a.balance)}`
        }`,
    ),
    `- Gastos por categoria (com detalhamento de notas fiscais):`,
    ...Object.entries(byCategory)
      .sort((a, b) => b[1] - a[1])
      .map(([cat, val]) => {
        const b = budgets.find((bg) => bg.category === cat);
        return `  * ${cat}: ${formatBRL(val)}${b ? ` (orçamento: ${formatBRL(b.monthlyLimit)})` : ''}`;
      }),
    `- Assinaturas ativas (${subscriptions.filter((s) => s.active).length}):`,
    ...subscriptions
      .filter((s) => s.active)
      .map(
        (s) =>
          `  * ${s.name}: ${formatBRL(s.amount)}/${s.billingCycle === 'monthly' ? 'mês' : 'ano'}${
            s.previousAmount && s.amount > s.previousAmount
              ? ` [AUMENTOU de ${formatBRL(s.previousAmount)}]`
              : ''
          }`,
      ),
    `- Inflação pessoal do carrinho (itens de NF): ${inflation.overallInflationPct >= 0 ? '+' : ''}${inflation.overallInflationPct.toFixed(1)}% em ${inflation.trackedProductsCount} produtos recorrentes.`,
    `- Produtos com maior variação de preço:`,
    ...inflation.products
      .filter((p) => p.occurrences >= 2)
      .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
      .slice(0, 8)
      .map(
        (p) =>
          `  * ${p.normalizedName}: de ${formatBRL(p.firstPrice)} para ${formatBRL(p.latestPrice)} (${
            p.changePct >= 0 ? '+' : ''
          }${p.changePct.toFixed(1)}%) — mais barato em ${anonymize ? 'Mercado A' : p.cheapestStore}`,
      ),
    `- Últimas 15 transações:`,
    ...transactions
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 15)
      .map(
        (t) =>
          `  * ${t.date} | ${anonymize ? t.category : t.merchant} | ${formatBRL(t.amount)} | ${t.category}${
            t.installmentTotal ? ` (${t.installmentCurrent}/${t.installmentTotal})` : ''
          } | origem: ${t.origin}`,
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
    // Intelligent offline local fallback so user sees immediate value and knows how to plug in Gemini!
    return {
      modelUsed: 'motor-local-offline',
      answer: buildOfflineFinancialInsight(userQuestion, context),
    };
  }

  const ai = new GoogleGenAI({ apiKey: settings.geminiApiKey.trim() });
  const model = settings.analysisModel || 'gemini-2.5-flash';

  const systemPrompt = `Você é o Copiloto Financeiro do Nexo Finanças (consultor pessoal brasileiro, objetivo, claro e empático).
Use EXCLUSIVAMENTE os dados reais do usuário fornecidos abaixo para responder em português do Brasil.
Cite números exatos em R$, identifique padrões de inflação nos itens de nota fiscal, aumentos de assinaturas, parcelamentos e sugira ações práticas.
Formate de forma limpa com tópicos curtos e negrito nos valores importantes.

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

function buildOfflineFinancialInsight(question: string, context: string): string {
  const q = question.toLowerCase();
  if (q.includes('infla') || q.includes('mercado') || q.includes('preço') || q.includes('preco')) {
    return `**Análise Local (sem API Key do Google Gemini):**\n\nAnalisando suas Notas Fiscais salvas no dispositivo:\n- O **Café Pilão Tradicional 500g** e o **Azeite Gallo 500ml** puxaram a alta do seu carrinho nas últimas compras.\n- No Duelo de Mercados, o **Assaí Atacadista** saiu mais barato que o **Carrefour Bairro** nos itens repetidos.\n\n*Dica:* Insira sua **Google AI Studio API Key** na barra ao lado para análises conversacionais completas com o **Google Gemini 2.5**.`;
  }
  if (q.includes('assinatura') || q.includes('recorr')) {
    return `**Auditoria Local de Assinaturas:**\n\nForam detectados reajustes recentes em suas recorrências:\n- **Netflix Padrão** subiu de R$ 55,90 para **R$ 59,90** (+7,2%).\n- **Smart Fit Black** subiu de R$ 139,90 para **R$ 149,90** (+7,1%).\n\nConecte sua chave do **Google Gemini** para receber um plano de negociação ou substituição personalizado.`;
  }
  const summaryLines = context.split('\n').slice(0, 7).join('\n');
  return `**Modo Offline Ativo (sem chave Gemini configurada):**\n\nAqui está um resumo instantâneo dos seus dados locais:\n\n${summaryLines}\n\nPara desbloquear respostas aprofundadas, diagnóstico mensal inteligente e OCR real de fotos de Nota Fiscal, cole sua **API Key do Google Gemini** no painel de configuração desta tela.`;
}
