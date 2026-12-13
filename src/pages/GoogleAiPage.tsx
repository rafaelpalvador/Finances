import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Send,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { db, updateSettings } from '../db/database';
import {
  askGeminiCopilot,
  GEMINI_MODELS,
  testGeminiConnection,
} from '../services/geminiService';
import { uid } from '../utils/format';

interface GoogleAiPageProps {
  onNotify: (msg: string) => void;
}

const QUICK_PROMPTS = [
  'Faça um diagnóstico financeiro do meu mês e diga onde posso economizar R$ 500.',
  'Quais produtos das minhas Notas Fiscais mais subiram de preço e em qual mercado devo comprar?',
  'Audite minhas assinaturas recorrentes e aponte reajustes ou gastos desnecessários.',
  'Sugira um orçamento mensal realista por categoria com base nos meus dados atuais.',
];

export function GoogleAiPage({ onNotify }: GoogleAiPageProps) {
  const settings = useLiveQuery(() => db.settings.get('default'));
  const messages = useLiveQuery(() => db.aiMessages.orderBy('createdAt').toArray(), []) ?? [];

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [extractionModel, setExtractionModel] = useState('gemini-2.5-flash');
  const [analysisModel, setAnalysisModel] = useState('gemini-2.5-flash');
  const [anonymize, setAnonymize] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setApiKeyInput(settings.geminiApiKey);
    setExtractionModel(settings.extractionModel || 'gemini-2.5-flash');
    setAnalysisModel(settings.analysisModel || 'gemini-2.5-flash');
    setAnonymize(Boolean(settings.anonymizePrompts));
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
          <h1 className="page-title">Central Google AI (Gemini)</h1>
          <p className="page-subtitle">
            Conecte sua própria chave do Google AI Studio para OCR de Notas Fiscais, fallback de
            notificações e consultoria financeira personalizada — 100% direto do seu aparelho.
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
                Pergunte qualquer coisa sobre suas despesas, faturas, assinaturas e itens das Notas
                Fiscais.
              </p>
            </div>
            {messages.length > 0 && (
              <button type="button" className="btn btn-subtle btn-sm" onClick={() => void clearChat()}>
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
              placeholder="Ex: Quanto gastei em supermercado e qual item subiu mais?"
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
              Gerar chave gratuita ou paga no Google AI Studio
              <ExternalLink size={12} />
            </a>

            <label className="field" style={{ marginTop: 8 }}>
              <span className="field-label">Modelo para Extração (Foto de NF + Notificações)</span>
              <select
                className="select"
                value={extractionModel}
                onChange={(e) => setExtractionModel(e.target.value)}
              >
                {GEMINI_MODELS.map((m) => (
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
                {GEMINI_MODELS.map((m) => (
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
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>Anonimizar nomes no chat</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    Oculta nomes de bancos e lojas ao enviar contexto para IA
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
                }}
              >
                <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{testResult.message}</span>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <button
                id="btn-save-gemini-key"
                type="submit"
                className="btn btn-primary"
                style={{ flex: 1 }}
              >
                Salvar Configuração
              </button>
              <button
                id="btn-test-gemini"
                type="button"
                className="btn btn-secondary"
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
                <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Leituras NF-e</div>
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
