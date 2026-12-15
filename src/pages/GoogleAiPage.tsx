import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Send,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { db, updateSettings } from '../db/database';
import {
  askGeminiCopilot,
  DEFAULT_ANALYSIS_MODEL,
  DEFAULT_EXTRACTION_MODEL,
  fetchAvailableGeminiModels,
  GEMINI_MODELS,
  migrateLegacyModelId,
  testGeminiConnection,
} from '../services/geminiService';
import { uid } from '../utils/format';

interface GoogleAiPageProps {
  onNotify: (msg: string) => void;
}

const QUICK_PROMPTS = [
  'Faça um diagnóstico financeiro do meu mês e diga onde posso economizar.',
  'Quais produtos das minhas faturas mais subiram de preço e em qual mercado devo comprar?',
  'Audite minhas assinaturas recorrentes e aponte reajustes ou gastos desnecessários.',
  'Sugira um orçamento mensal realista por categoria com base nos meus dados atuais.',
];

export function GoogleAiPage({ onNotify }: GoogleAiPageProps) {
  const settings = useLiveQuery(() => db.settings.get('default'));
  const messages = useLiveQuery(() => db.aiMessages.orderBy('createdAt').toArray(), []) ?? [];

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [extractionModel, setExtractionModel] = useState(DEFAULT_EXTRACTION_MODEL);
  const [analysisModel, setAnalysisModel] = useState(DEFAULT_ANALYSIS_MODEL);
  const [anonymize, setAnonymize] = useState(false);

  const [modelOptions, setModelOptions] = useState(GEMINI_MODELS);
  const [syncingModels, setSyncingModels] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setApiKeyInput(settings.geminiApiKey);
    const fixedExt = migrateLegacyModelId(settings.extractionModel, 'extraction');
    const fixedAna = migrateLegacyModelId(settings.analysisModel, 'analysis');
    setExtractionModel(fixedExt);
    setAnalysisModel(fixedAna);
    setAnonymize(Boolean(settings.anonymizePrompts));

    // Persist automatic migration from deprecated gemini-2.x models immediately
    if (fixedExt !== settings.extractionModel || fixedAna !== settings.analysisModel) {
      void updateSettings({
        extractionModel: fixedExt,
        analysisModel: fixedAna,
      });
    }
  }, [settings]);

  async function handleSaveAiConfig(e: React.FormEvent) {
    e.preventDefault();
    await updateSettings({
      geminiApiKey: apiKeyInput.trim(),
      extractionModel,
      analysisModel,
      anonymizePrompts: anonymize,
    });
    onNotify('Configurações do Google Gemini salvas localmente no dispositivo.');
  }

  async function handleSyncModelsFromGoogle() {
    if (!apiKeyInput.trim()) {
      onNotify('Cole sua API Key do Google AI Studio primeiro.');
      return;
    }
    setSyncingModels(true);
    try {
      const liveModels = await fetchAvailableGeminiModels(apiKeyInput);
      if (liveModels.length === 0) {
        onNotify('Nenhum modelo Gemini compatível retornado para esta chave.');
        return;
      }
      // Merge live models with curated list (deduplicated)
      const seen = new Set<string>();
      const merged: { id: string; label: string }[] = [];
      for (const m of [...liveModels, ...GEMINI_MODELS]) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          merged.push(m);
        }
      }
      setModelOptions(merged);
      onNotify(`${liveModels.length} modelo(s) atualizados direto da sua conta Google AI Studio!`);
    } catch (err) {
      onNotify(
        `Não foi possível listar modelos: ${err instanceof Error ? err.message : 'erro de rede'}`,
      );
    } finally {
      setSyncingModels(false);
    }
  }

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      await updateSettings({
        geminiApiKey: apiKeyInput.trim(),
        extractionModel,
        analysisModel,
      });
      const res = await testGeminiConnection(apiKeyInput, extractionModel);
      setTestResult({ ok: res.ok, message: res.message });
    } finally {
      setTesting(false);
    }
  }

  async function sendQuestion(promptText: string) {
    const clean = promptText.trim();
    if (!clean || asking) return;

    setAsking(true);
    setQuestion('');

    await db.aiMessages.put({
      id: uid('msg'),
      role: 'user',
      content: clean,
      createdAt: new Date().toISOString(),
    });

    try {
      const { answer, modelUsed } = await askGeminiCopilot(clean);
      await db.aiMessages.put({
        id: uid('msg'),
        role: 'assistant',
        content: answer,
        modelUsed,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      await db.aiMessages.put({
        id: uid('msg'),
        role: 'assistant',
        content: `Não foi possível consultar o Google Gemini: ${
          err instanceof Error ? err.message : 'erro inesperado'
        }. Verifique sua API Key e o modelo selecionado.`,
        createdAt: new Date().toISOString(),
      });
    } finally {
      setAsking(false);
    }
  }

  async function clearChat() {
    await db.aiMessages.clear();
    onNotify('Histórico do Copiloto limpo.');
  }

  const hasKey = Boolean(settings?.geminiApiKey?.trim());

  return (
    <div className="stack-md">
      <header className="page-header">
        <div>
          <h1 className="page-title">Central Google AI (Gemini 4 & 3)</h1>
          <p className="page-subtitle">
            Conecte sua chave do Google AI Studio com os modelos mais novos (Gemini 4 Carbon/Neon/Hydrogen
            e Gemini 3.8 / 3.5 Flash-Lite) — 100% direto do seu aparelho.
          </p>
        </div>
        <span className={`tag ${hasKey ? 'tag-brand' : 'tag-warning'}`}>
          <Sparkles size={13} />
          {hasKey ? `Conectado (${analysisModel})` : 'Aguardando API Key do Google'}
        </span>
      </header>

      <section className="grid-asymmetric">
        {/* Financial Copilot Chat */}
        <div className="surface stack-md">
          <div className="surface-header" style={{ marginBottom: 0 }}>
            <div>
              <h2 className="surface-title">Copiloto Financeiro (Monarch + Origin)</h2>
              <p className="surface-caption">
                Pergunte qualquer coisa sobre suas despesas, faturas, moedas, assinaturas e itens
                das faturas.
              </p>
            </div>
            {messages.length > 0 && (
              <button
                type="button"
                className="btn btn-subtle btn-sm"
                onClick={() => void clearChat()}
              >
                <Trash2 size={13} />
                Limpar chat
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ whiteSpace: 'normal', textAlign: 'left', fontWeight: 500 }}
                disabled={asking}
                onClick={() => void sendQuestion(q)}
              >
                {q}
              </button>
            ))}
          </div>

          <div className="chat-window">
            {messages.length === 0 ? (
              <div
                style={{
                  padding: '28px 16px',
                  textAlign: 'center',
                  color: 'var(--ink-muted)',
                  background: 'var(--bg-subtle)',
                  borderRadius: 12,
                }}
              >
                <Sparkles size={22} color="var(--brand)" style={{ marginBottom: 6 }} />
                <div style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
                  Seu consultor financeiro com acesso aos seus dados locais
                </div>
                <p style={{ fontSize: 12.5, marginTop: 4 }}>
                  Clique em uma pergunta sugerida acima ou digite abaixo para começar.
                </p>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={`chat-bubble ${m.role}`}>
                  <div>{m.content}</div>
                  {m.modelUsed && (
                    <div style={{ fontSize: 10.5, opacity: 0.7, marginTop: 6 }}>
                      Modelo: {m.modelUsed}
                    </div>
                  )}
                </div>
              ))
            )}
            {asking && (
              <div className="chat-bubble assistant">Analisando seus dados financeiros...</div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuestion(question);
            }}
            style={{ display: 'flex', gap: 8 }}
          >
            <input
              id="ai-chat-input"
              className="input"
              placeholder="Ex: Compare meus gastos em Portugal vs Polônia este mês"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={asking}
            />
            <button
              id="ai-chat-send"
              type="submit"
              className="btn btn-primary"
              disabled={asking || !question.trim()}
            >
              <Send size={15} />
              Enviar
            </button>
          </form>
        </div>

        {/* Dedicated Google Gemini Configuration Panel */}
        <div className="stack-md">
          <form onSubmit={handleSaveAiConfig} className="surface stack-sm">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <KeyRound size={18} color="var(--brand)" />
              <h2 className="surface-title">Espaço da API Key — Google Gemini</h2>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              Sua chave é armazenada <strong>apenas no IndexedDB do seu dispositivo</strong> e usada
              diretamente contra a API oficial do Google (zero servidor intermediário).
            </p>

            <label className="field" style={{ marginTop: 4 }}>
              <span className="field-label">Google AI Studio API Key</span>
              <input
                id="gemini-api-key-input"
                type="password"
                className="input mono"
                placeholder="AIzaSy..."
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                autoComplete="off"
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12,
                  color: 'var(--brand)',
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                Gerar chave no Google AI Studio
                <ExternalLink size={12} />
              </a>

              <button
                id="btn-sync-gemini-models"
                type="button"
                className="btn btn-subtle btn-sm"
                disabled={syncingModels || !apiKeyInput.trim()}
                onClick={() => void handleSyncModelsFromGoogle()}
              >
                <RefreshCw size={13} />
                {syncingModels ? 'Buscando...' : 'Atualizar modelos da conta'}
              </button>
            </div>

            <label className="field" style={{ marginTop: 8 }}>
              <span className="field-label">Modelo para Extração (Foto de Fatura + Notificações)</span>
              <select
                className="select"
                value={extractionModel}
                onChange={(e) => setExtractionModel(e.target.value)}
              >
                {modelOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Modelo para Análises & Copiloto</span>
              <select
                className="select"
                value={analysisModel}
                onChange={(e) => setAnalysisModel(e.target.value)}
              >
                {modelOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-subtle)',
                marginTop: 4,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Shield size={15} color="var(--brand)" />
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                    Anonimizar dados sensíveis (Chat & Notificações)
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    Oculta bancos, lojas, final do cartão e documentos antes de enviar ao Gemini
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={anonymize}
                className={`toggle ${anonymize ? 'on' : ''}`}
                onClick={() => setAnonymize((v) => !v)}
              >
                <span className="toggle-knob" />
              </button>
            </div>

            <div
              className="surface-tight"
              style={{
                background: 'var(--bg-subtle)',
                fontSize: 11.5,
                color: 'var(--ink-secondary)',
                lineHeight: 1.45,
              }}
            >
              <strong>Transparência & Privacidade:</strong> seus dados ficam 100% locais no aparelho
              (backup automático do Android desativado). Quando sua chave Gemini está configurada,
              são enviados diretamente à API do Google apenas: (1) fotos/PDFs que você escolher
              escanear, (2) perguntas do chat e (3) notificações que o parser local não conseguir
              interpretar (respeitando a opção de anonimização acima).
            </div>

            {testResult && (
              <div
                className="surface-tight"
                style={{
                  background: testResult.ok ? 'var(--brand-soft)' : 'var(--expense-soft)',
                  color: testResult.ok ? 'var(--brand-ink)' : 'var(--expense)',
                  fontSize: 12.5,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  wordBreak: 'break-word',
                }}
              >
                {testResult.ok ? (
                  <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                ) : (
                  <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                )}
                <span>{testResult.message}</span>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
              <button
                id="btn-save-gemini-key"
                type="submit"
                className="btn btn-primary"
                style={{ flex: '1 1 160px' }}
              >
                Salvar Configuração
              </button>
              <button
                id="btn-test-gemini"
                type="button"
                className="btn btn-secondary"
                style={{ flex: '1 1 140px' }}
                disabled={testing || !apiKeyInput.trim()}
                onClick={() => void handleTestConnection()}
              >
                {testing ? 'Testando...' : 'Testar Conexão'}
              </button>
            </div>
          </form>

          {/* Local AI Telemetry */}
          <div className="surface stack-sm">
            <h3 className="surface-title">Uso da IA neste Dispositivo</h3>
            <div className="grid-3" style={{ gap: 10 }}>
              <div className="surface-tight">
                <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Leituras Faturas</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 18 }}>
                  {settings?.aiCallsCount?.ocr ?? 0}
                </div>
              </div>
              <div className="surface-tight">
                <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Notificações</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 18 }}>
                  {settings?.aiCallsCount?.notifications ?? 0}
                </div>
              </div>
              <div className="surface-tight">
                <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Análises Chat</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 18 }}>
                  {settings?.aiCallsCount?.chat ?? 0}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
