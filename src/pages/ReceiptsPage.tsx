import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  Image as ImageIcon,
  Link2,
  Plus,
  QrCode,
  ReceiptText,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { db } from '../db/database';
import {
  convertCurrency,
  DEFAULT_EUR_RATES,
  formatMoney,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from '../services/currencyService';
import { extractReceiptWithGemini } from '../services/geminiService';
import {
  computeSplitsFromItems,
  DEMO_RECEIPT_PRESETS,
  findReconciliationMatches,
  saveReceiptWithItems,
  type ReconciliationCandidate,
} from '../services/receiptService';
import {
  buildDraftFromQrResult,
  decodeQrFromImageDataUrl,
  parseFiscalQrCode,
} from '../services/qrFiscalParser';
import { scanQrNative } from '../services/qrScannerBridge';
import { QrScannerModal } from '../components/QrScannerModal';
import {
  isAndroidApp,
  pickImageFromNativeGallery,
  pickPdfFromNativeFiles,
  type SharedImagePayload,
} from '../services/shareBridge';
import {
  CATEGORY_COLORS,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ParsedReceiptDraft,
} from '../types/finance';
import { formatDateBR, todayISO } from '../utils/format';

interface ReceiptsPageProps {
  onNotify: (msg: string) => void;
  onOpenAiConfig: () => void;
  incomingSharedImage?: SharedImagePayload | null;
  onConsumeSharedImage?: () => void;
}

export function ReceiptsPage({
  onNotify,
  onOpenAiConfig,
  incomingSharedImage,
  onConsumeSharedImage,
}: ReceiptsPageProps) {
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const accounts = useLiveQuery(() => db.accounts.toArray(), []) ?? [];
  const receipts =
    useLiveQuery(() => db.receipts.orderBy('purchaseDate').reverse().toArray(), []) ?? [];
  const allItems = useLiveQuery(() => db.receiptItems.toArray(), []) ?? [];
  const settings = useLiveQuery(() => db.settings.get('default'));

  const primaryCurrency: CurrencyCode = settings?.primaryCurrency ?? 'EUR';
  const eurRates = settings?.exchangeRatesToEur ?? DEFAULT_EUR_RATES;

  const [dragging, setDragging] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [previewFile, setPreviewFile] = useState<{
    dataUrl: string;
    mimeType: string;
    fileName?: string;
  } | null>(null);
  const [draft, setDraft] = useState<ParsedReceiptDraft | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState('acc_revolut_eur');
  const [matches, setMatches] = useState<ReconciliationCandidate[]>([]);
  const [reconcileTxId, setReconcileTxId] = useState<string | undefined>();
  const [qrInput, setQrInput] = useState('');
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [qrNote, setQrNote] = useState<string | null>(null);
  const [expandedReceiptId, setExpandedReceiptId] = useState<string | null>(null);

  const hasGeminiKey = Boolean(settings?.geminiApiKey?.trim());

  useEffect(() => {
    if (accounts.length > 0 && !accounts.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId(accounts[0].id);
    }
  }, [accounts, selectedAccountId]);

  useEffect(() => {
    if (!draft) {
      setMatches([]);
      setReconcileTxId(undefined);
      return;
    }
    const matchingCurrencyAcc = accounts.find((a) => a.currency === draft.currency);
    if (matchingCurrencyAcc) {
      setSelectedAccountId(matchingCurrencyAcc.id);
    }
    void findReconciliationMatches({
      storeName: draft.storeName,
      total: draft.total,
      purchaseDate: draft.purchaseDate,
      currency: draft.currency,
    }).then((found) => {
      setMatches(found);
      setReconcileTxId(found[0]?.score >= 0.7 ? found[0].transaction.id : undefined);
    });
  }, [draft?.storeName, draft?.total, draft?.purchaseDate, draft?.currency]);

  function applyQrString(rawText: string, sourceLabel?: string) {
    const parsed = parseFiscalQrCode(rawText, primaryCurrency);
    if (!parsed) {
      onNotify('QR Code vazio ou inválido. Tente novamente.');
      return;
    }
    const nextDraft = buildDraftFromQrResult(parsed, primaryCurrency);
    setDraft(nextDraft);
    setQrNote(parsed.note ?? null);
    setQrInput('');
    setQrScannerOpen(false);
    const totalText =
      parsed.total > 0 ? ` — ${formatMoney(parsed.total, nextDraft.currency)}` : '';
    onNotify(`${sourceLabel ? `${sourceLabel}: ` : ''}${parsed.label}${totalText}!`);
  }

  async function processDocumentDataUrl(dataUrl: string, mimeType: string, fileName?: string) {
    const isPdf = mimeType.toLowerCase().includes('pdf');
    setPreviewFile({ dataUrl, mimeType, fileName });
    setQrNote(null);

    if (!hasGeminiKey) {
      // Offline bonus: if the uploaded photo contains a readable fiscal QR code (e.g. Portugal AT / SAT / PIX), decode it automatically!
      if (!isPdf) {
        try {
          const qrInPhoto = await decodeQrFromImageDataUrl(dataUrl);
          if (qrInPhoto) {
            applyQrString(qrInPhoto, 'QR Code detectado na foto');
            return;
          }
        } catch {
          // Ignore QR scan failure and fall back to manual draft
        }
      }

      onNotify(
        isPdf
          ? 'PDF carregado! Configure sua API Key do Google Gemini em "Google AI" para extração automática de PDFs, ou preencha os itens abaixo.'
          : 'Foto carregada! Configure sua API Key do Google Gemini em "Google AI" para extração item a item, ou preencha os dados abaixo.',
      );
      setDraft({
        storeName: fileName
          ? fileName.replace(/\.(pdf|jpe?g|png|webp)$/i, '')
          : 'Estabelecimento (preencher ou extrair com Gemini)',
        purchaseDate: todayISO(),
        currency: primaryCurrency,
        subtotal: 0,
        discount: 0,
        total: 0,
        extractionEngine: 'manual',
        items: [
          {
            rawName: 'Produto 1',
            normalizedName: 'Produto 1',
            quantity: 1,
            unit: 'UN',
            unitPrice: 0,
            discount: 0,
            totalPrice: 0,
            category: 'Alimentação & Mercado',
          },
        ],
      });
      return;
    }

    setExtracting(true);
    try {
      const extracted = await extractReceiptWithGemini(dataUrl, mimeType || 'image/jpeg');
      setDraft(extracted);
      onNotify(
        `Google Gemini extraiu ${extracted.items.length} item(ns) de ${extracted.storeName} (${extracted.currency})!`,
      );
    } catch (err) {
      onNotify(
        `Falha ao ler ${isPdf ? 'PDF' : 'imagem'} com Gemini: ${
          err instanceof Error ? err.message : 'erro desconhecido'
        }`,
      );
    } finally {
      setExtracting(false);
    }
  }

  // Handle photo or PDF shared directly from Android Gallery / Gmail / WhatsApp -> Nexo Finanças
  useEffect(() => {
    if (!incomingSharedImage?.dataUrl) return;
    const payload = incomingSharedImage;
    onConsumeSharedImage?.();
    void processDocumentDataUrl(
      payload.dataUrl,
      payload.mimeType || 'image/jpeg',
      payload.fileName,
    );
  }, [incomingSharedImage]);

  async function processUploadedFile(file: File) {
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (isPdf && file.size > 15 * 1024 * 1024) {
      onNotify('O arquivo PDF excede o limite de 15 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl) {
        const resolvedMime = isPdf ? 'application/pdf' : file.type || 'image/jpeg';
        void processDocumentDataUrl(dataUrl, resolvedMime, file.name);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handlePickFromGallery() {
    if (isAndroidApp()) {
      const result = await pickImageFromNativeGallery();
      if (result.cancelled) return;
      if (result.image?.dataUrl) {
        await processDocumentDataUrl(
          result.image.dataUrl,
          result.image.mimeType || 'image/jpeg',
          result.image.fileName,
        );
        return;
      }
      if (result.error) {
        onNotify(`Usando seletor padrão (${result.error})`);
      }
    }
    galleryInputRef.current?.click();
  }

  async function handlePickPdfFile() {
    if (isAndroidApp()) {
      const result = await pickPdfFromNativeFiles();
      if (result.cancelled) return;
      if (result.file?.dataUrl) {
        await processDocumentDataUrl(
          result.file.dataUrl,
          'application/pdf',
          result.file.fileName || 'fatura.pdf',
        );
        return;
      }
      if (result.error) {
        onNotify(`Usando seletor padrão (${result.error})`);
      }
    }
    pdfInputRef.current?.click();
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void processUploadedFile(file);
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (
      file &&
      (file.type.startsWith('image/') ||
        file.type === 'application/pdf' ||
        file.name.toLowerCase().endsWith('.pdf'))
    ) {
      void processUploadedFile(file);
    }
  }

  function handleLoadPreset(presetDraft: ParsedReceiptDraft) {
    setPreviewFile(null);
    setDraft(structuredClone(presetDraft));
    onNotify(`Fatura de teste "${presetDraft.storeName}" (${presetDraft.currency}) carregada.`);
  }

  async function handleOpenQrScanner() {
    if (isAndroidApp()) {
      const res = await scanQrNative();
      if (res.cancelled) return;
      if (res.rawValue) {
        applyQrString(res.rawValue, 'QR Code escaneado');
        return;
      }
      // Native Play Services scanner unavailable/still downloading -> seamlessly open fixed live/photo modal
    }
    setQrScannerOpen(true);
  }

  function handleQrParse() {
    if (!qrInput.trim()) {
      void handleOpenQrScanner();
      return;
    }
    applyQrString(qrInput);
  }

  function updateDraftItem(
    index: number,
    patch: Partial<ParsedReceiptDraft['items'][number]>,
  ) {
    if (!draft) return;
    const nextItems = draft.items.map((item, i) => {
      if (i !== index) return item;
      const merged = { ...item, ...patch };
      if (
        patch.quantity !== undefined ||
        patch.unitPrice !== undefined ||
        patch.discount !== undefined
      ) {
        merged.totalPrice = Number(
          Math.max(0, merged.quantity * merged.unitPrice - merged.discount).toFixed(2),
        );
      }
      return merged;
    });
    const newTotal = Number(nextItems.reduce((s, x) => s + x.totalPrice, 0).toFixed(2));
    setDraft({
      ...draft,
      items: nextItems,
      subtotal: Number((newTotal + draft.discount).toFixed(2)),
      total: newTotal,
    });
  }

  function addDraftItem() {
    if (!draft) return;
    setDraft({
      ...draft,
      items: [
        ...draft.items,
        {
          rawName: '',
          normalizedName: 'Novo produto',
          quantity: 1,
          unit: 'UN',
          unitPrice: 0,
          discount: 0,
          totalPrice: 0,
          category: 'Alimentação & Mercado',
        },
      ],
    });
  }

  function removeDraftItem(index: number) {
    if (!draft) return;
    const nextItems = draft.items.filter((_, i) => i !== index);
    const newTotal = Number(nextItems.reduce((s, x) => s + x.totalPrice, 0).toFixed(2));
    setDraft({ ...draft, items: nextItems, total: newTotal });
  }

  async function handleSaveReceipt() {
    if (!draft) return;
    if (!draft.storeName.trim() || draft.items.length === 0) {
      onNotify('Informe o estabelecimento e pelo menos 1 produto.');
      return;
    }

    const result = await saveReceiptWithItems({
      draft,
      imageDataUrl: previewFile?.dataUrl,
      accountId: selectedAccountId,
      reconcileWithTransactionId: reconcileTxId,
    });

    setDraft(null);
    setPreviewFile(null);
    setMatches([]);
    setReconcileTxId(undefined);

    onNotify(
      reconcileTxId
        ? `Fatura de ${result.receipt.storeName} (${result.receipt.currency}) vinculada sem duplicar!`
        : `Fatura de ${result.receipt.storeName} (${result.receipt.currency}) salva com ${result.receipt.itemCount} produto(s)!`,
    );
  }

  const draftSplits = draft ? computeSplitsFromItems(draft.items) : [];
  const itemsSum = draft
    ? Number(draft.items.reduce((s, it) => s + it.totalPrice, 0).toFixed(2))
    : 0;

  return (
    <div className="stack-md">
      <header className="page-header">
        <div>
          <h1 className="page-title">Scanner de Faturas, Fotos & PDFs</h1>
          <p className="page-subtitle">
            Envie foto da Galeria, arquivo PDF (fatura/Faktura VAT/DANFE), tire foto na hora ou
            compartilhe direto para o Nexo Finanças.
          </p>
        </div>
        <div className="header-actions">
          {!hasGeminiKey && (
            <button type="button" className="btn btn-secondary" onClick={onOpenAiConfig}>
              <Sparkles size={15} />
              Chave Google Gemini
            </button>
          )}
          <button
            id="btn-scan-qr-live"
            type="button"
            className="btn btn-primary"
            onClick={() => void handleOpenQrScanner()}
          >
            <QrCode size={16} />
            Escanear QR Code
          </button>
          <button
            id="btn-pick-gallery-photo"
            type="button"
            className="btn btn-secondary"
            onClick={() => void handlePickFromGallery()}
          >
            <ImageIcon size={16} />
            Escolher da Galeria
          </button>
          <button
            id="btn-pick-pdf-file"
            type="button"
            className="btn btn-secondary"
            onClick={() => void handlePickPdfFile()}
          >
            <FileText size={16} />
            Enviar PDF
          </button>
          <button
            id="btn-upload-nf-photo"
            type="button"
            className="btn btn-subtle"
            onClick={() => cameraInputRef.current?.click()}
          >
            <Camera size={16} />
            Tirar Foto
          </button>
        </div>
      </header>

      {/* Gallery Picker Input (NO capture attribute!) */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />
      {/* PDF Picker Input */}
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />
      {/* Camera Direct Input */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      {!draft && (
        <section className="grid-asymmetric">
          <div className="surface stack-md">
            <div
              className={`upload-zone ${dragging ? 'dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              onClick={() => void handlePickFromGallery()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') void handlePickFromGallery();
              }}
            >
              <Upload size={28} color="var(--brand)" />
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {extracting
                  ? 'Google Gemini lendo documento e extraindo itens...'
                  : 'Toque para escolher foto da Galeria ou arraste Foto / PDF aqui'}
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', maxWidth: 460 }}>
                {hasGeminiKey
                  ? 'Suporta fotos (JPG/PNG), faturas em PDF (multipágina) e leitura de QR Code (Portugal AT, Brasil NFC-e/SAT/PIX e SEPA).'
                  : 'Aceita QR Code ao vivo (funciona 100% offline!), fotos da Galeria e faturas PDF. Configure o Google Gemini para extração item a item.'}
              </p>
              <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleOpenQrScanner();
                  }}
                >
                  <QrCode size={14} />
                  Câmera QR
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handlePickFromGallery();
                  }}
                >
                  <ImageIcon size={14} />
                  Galeria
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handlePickPdfFile();
                  }}
                >
                  <FileText size={14} />
                  Selecionar PDF
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label className="field" style={{ flex: '1 1 220px' }}>
                <span className="field-label">
                  QR Code AT (Portugal), NFC-e/SAT/PIX (Brasil) ou SEPA (Europa)
                </span>
                <input
                  id="input-qr-manual"
                  className="input mono"
                  placeholder="Cole o texto/link do QR ou toque em Escanear QR"
                  value={qrInput}
                  onChange={(e) => setQrInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleQrParse();
                    }
                  }}
                />
              </label>
              <button
                id="btn-parse-qr-fiscal"
                type="button"
                className="btn btn-secondary"
                onClick={handleQrParse}
              >
                <QrCode size={15} />
                {qrInput.trim() ? 'Ler QR Colado' : 'Abrir Câmera QR'}
              </button>
            </div>
          </div>

          <div className="surface stack-sm">
            <div>
              <h2 className="surface-title">Testar Reconciliação Multi-Moeda</h2>
              <p className="surface-caption">
                Teste uma fatura em Euro (Portugal) ou um Paragon em Złoty (Polônia) com match
                automático.
              </p>
            </div>

            {DEMO_RECEIPT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="surface-tight"
                onClick={() => handleLoadPreset(preset.draft)}
                style={{
                  textAlign: 'left',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="tag tag-brand">{preset.draft.currency}</span>
                  <span className="mono" style={{ fontWeight: 700 }}>
                    {formatMoney(preset.draft.total, preset.draft.currency)}
                  </span>
                </div>
                <strong style={{ fontSize: 13 }}>{preset.label}</strong>
                <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {preset.draft.items.length} itens · Alimentação, Limpeza e Pet na mesma fatura
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {draft && (
        <section className="surface stack-md">
          <div className="surface-header">
            <div>
              <h2 className="surface-title">Revisão & Edição da Fatura / Recibo</h2>
              <p className="surface-caption">
                Esta fatura entra como <strong>despesa</strong> (desconta da conta selecionada ou
                soma na fatura do cartão). Ajuste moeda, loja ou itens antes de salvar.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setDraft(null);
                  setPreviewFile(null);
                  setQrNote(null);
                }}
              >
                Cancelar
              </button>
              <button
                id="btn-save-receipt"
                type="button"
                className="btn btn-primary"
                onClick={() => void handleSaveReceipt()}
              >
                <Check size={16} />
                {reconcileTxId ? 'Vincular à Notificação & Salvar' : 'Salvar Fatura & Lançar'}
              </button>
            </div>
          </div>

          {qrNote && (
            <div
              className="surface-tight"
              style={{
                background: 'var(--info-soft)',
                color: 'var(--info)',
                fontSize: 12.5,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <QrCode size={16} style={{ flexShrink: 0 }} />
              <span>{qrNote}</span>
            </div>
          )}

          {matches.length > 0 && (
            <div className="reconcile-banner">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Link2 size={18} color="var(--brand)" />
                  <strong style={{ fontSize: 14, color: 'var(--brand-ink)' }}>
                    Reconciliação Automática Detectada (Evita Duplicidade!)
                  </strong>
                </div>
                <span className="tag tag-brand">
                  Confiança {Math.round(matches[0].score * 100)}%
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {matches.map((m) => {
                  const selected = reconcileTxId === m.transaction.id;
                  return (
                    <label
                      key={m.transaction.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'var(--bg-surface)',
                        border: selected
                          ? '1.5px solid var(--brand)'
                          : '1px solid var(--border-hairline)',
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <input
                          type="radio"
                          name="reconcileChoice"
                          checked={selected}
                          onChange={() => setReconcileTxId(m.transaction.id)}
                        />
                        <span>
                          <strong style={{ fontSize: 13 }}>{m.transaction.merchant}</strong> ·{' '}
                          <span className="mono">
                            {formatMoney(
                              m.transaction.amount,
                              m.transaction.currency ?? primaryCurrency,
                            )}
                          </span>{' '}
                          em {formatDateBR(m.transaction.date)}
                          <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                            {m.reasons.join(' · ')}
                          </div>
                        </span>
                      </span>
                    </label>
                  );
                })}
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="reconcileChoice"
                    checked={!reconcileTxId}
                    onChange={() => setReconcileTxId(undefined)}
                  />
                  <span>Não vincular — criar uma nova transação separada</span>
                </label>
              </div>
            </div>
          )}

          <div className="grid-kpi" style={{ marginBottom: 0 }}>
            <label className="field">
              <span className="field-label">Estabelecimento</span>
              <input
                className="input"
                value={draft.storeName}
                onChange={(e) => setDraft({ ...draft, storeName: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">Moeda do Recibo</span>
              <select
                className="select"
                value={draft.currency}
                onChange={(e) =>
                  setDraft({ ...draft, currency: e.target.value as CurrencyCode })
                }
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.flag} {c.code} ({c.symbol})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Data Real da Compra</span>
              <input
                type="date"
                className="input"
                value={draft.purchaseDate}
                onChange={(e) => setDraft({ ...draft, purchaseDate: e.target.value })}
              />
            </label>
            {!reconcileTxId ? (
              <label className="field">
                <span className="field-label">Conta / Cartão</span>
                <select
                  className="select"
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId(e.target.value)}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="field">
                <span className="field-label">Total da Fatura</span>
                <div className="input mono" style={{ fontWeight: 700, background: 'var(--bg-subtle)' }}>
                  {formatMoney(draft.total, draft.currency)}
                </div>
              </div>
            )}
          </div>

          {previewFile && (
            <div
              className="surface-tight"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                background: 'var(--bg-subtle)',
              }}
            >
              {previewFile.mimeType.toLowerCase().includes('pdf') ? (
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: 10,
                    background: 'var(--expense-soft)',
                    color: 'var(--expense)',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  <FileText size={22} />
                </div>
              ) : (
                <img
                  src={previewFile.dataUrl}
                  alt="Prévia da fatura anexada"
                  style={{
                    width: 56,
                    height: 56,
                    objectFit: 'cover',
                    borderRadius: 8,
                    border: '1px solid var(--border-hairline)',
                    flexShrink: 0,
                  }}
                />
              )}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>
                    {previewFile.fileName ||
                      (previewFile.mimeType.includes('pdf') ? 'fatura.pdf' : 'foto-fatura.jpg')}
                  </span>
                  <span className="tag tag-brand">
                    {previewFile.mimeType.includes('pdf') ? 'PDF' : 'Imagem'}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Anexado localmente no dispositivo para comprovante ou garantia.
                </div>
              </div>
            </div>
          )}

          {draftSplits.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                Split automático:
              </span>
              {draftSplits.map((sp) => (
                <span
                  key={sp.category}
                  className="tag"
                  style={{
                    borderLeft: `3px solid ${CATEGORY_COLORS[sp.category] ?? '#0F6A4B'}`,
                    borderRadius: 4,
                  }}
                >
                  {sp.category}: {formatMoney(sp.amount, draft.currency)} ({sp.itemCount})
                </span>
              ))}
            </div>
          )}

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Produto (Nome Limpo)</th>
                  <th style={{ width: 92 }}>Qtd</th>
                  <th style={{ width: 82 }}>Unid.</th>
                  <th style={{ width: 112 }}>Vlr Unit. ({draft.currency})</th>
                  <th style={{ width: 112 }}>Total</th>
                  <th style={{ width: 220 }}>Categoria</th>
                  <th style={{ width: 42 }} />
                </tr>
              </thead>
              <tbody>
                {draft.items.map((item, idx) => (
                  <tr key={idx}>
                    <td>
                      <input
                        className="input"
                        style={{ padding: '6px 9px', fontSize: 13 }}
                        value={item.normalizedName}
                        onChange={(e) => updateDraftItem(idx, { normalizedName: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        className="input mono"
                        style={{ padding: '6px 8px', fontSize: 12.5 }}
                        value={item.quantity}
                        onChange={(e) =>
                          updateDraftItem(idx, { quantity: Math.max(0, Number(e.target.value) || 0) })
                        }
                      />
                    </td>
                    <td>
                      <select
                        className="select"
                        style={{ padding: '6px 6px', fontSize: 12 }}
                        value={item.unit}
                        onChange={(e) =>
                          updateDraftItem(idx, {
                            unit: e.target.value as ParsedReceiptDraft['items'][number]['unit'],
                          })
                        }
                      >
                        <option value="UN">UN</option>
                        <option value="KG">KG</option>
                        <option value="L">L</option>
                        <option value="PCT">PCT</option>
                        <option value="G">G</option>
                        <option value="ML">ML</option>
                      </select>
                    </td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        className="input mono"
                        style={{ padding: '6px 8px', fontSize: 12.5 }}
                        value={item.unitPrice}
                        onChange={(e) =>
                          updateDraftItem(idx, {
                            unitPrice: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                      />
                    </td>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {formatMoney(item.totalPrice, draft.currency)}
                    </td>
                    <td>
                      <select
                        className="select"
                        style={{ padding: '6px 8px', fontSize: 12 }}
                        value={item.category}
                        onChange={(e) =>
                          updateDraftItem(idx, { category: e.target.value as ExpenseCategory })
                        }
                      >
                        {EXPENSE_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-icon"
                        onClick={() => removeDraftItem(idx)}
                        title="Remover item"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <button type="button" className="btn btn-subtle btn-sm" onClick={addDraftItem}>
              <Plus size={14} />
              Adicionar Produto Manualmente
            </button>
            <div style={{ fontSize: 13.5 }}>
              Soma dos {draft.items.length} itens:{' '}
              <strong className="mono" style={{ fontSize: 16 }}>
                {formatMoney(itemsSum, draft.currency)}
              </strong>
              {draft.currency !== primaryCurrency && (
                <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)', marginLeft: 8 }}>
                  (≈{' '}
                  {formatMoney(
                    convertCurrency(itemsSum, draft.currency, primaryCurrency, eurRates),
                    primaryCurrency,
                  )}
                  )
                </span>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Saved Receipts Archive */}
      <section className="surface">
        <div className="surface-header">
          <div>
            <h2 className="surface-title">Faturas & Recibos Arquivados ({receipts.length})</h2>
            <p className="surface-caption">
              Toque em qualquer fatura para ver os produtos na moeda original e o equivalente em{' '}
              {primaryCurrency}.
            </p>
          </div>
        </div>

        {receipts.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--ink-muted)', padding: '12px 0' }}>
            Nenhuma fatura arquivada ainda.
          </p>
        ) : (
          <div className="row-list">
            {receipts.map((rec) => {
              const expanded = expandedReceiptId === rec.id;
              const recCur = rec.currency ?? primaryCurrency;
              const recItems = allItems.filter((i) => i.receiptId === rec.id);
              const convertedTotal = convertCurrency(rec.total, recCur, primaryCurrency, eurRates);
              return (
                <div
                  key={rec.id}
                  style={{ borderBottom: '1px solid var(--border-hairline)', padding: '12px 0' }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      cursor: 'pointer',
                    }}
                    onClick={() => setExpandedReceiptId(expanded ? null : rec.id)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 9,
                          background: 'var(--brand-soft)',
                          color: 'var(--brand)',
                          display: 'grid',
                          placeItems: 'center',
                        }}
                      >
                        <ReceiptText size={18} />
                      </div>
                      <div>
                        <div
                          style={{
                            fontWeight: 700,
                            fontSize: 14,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          {rec.storeName}
                          <span className="tag tag-info">{recCur}</span>
                          <span className="tag">{rec.itemCount} itens</span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          Emissão: {formatDateBR(rec.purchaseDate)} {rec.purchaseTime ?? ''}
                          {rec.cnpj ? ` · NIF/NIP/CNPJ ${rec.cnpj}` : ''}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ textAlign: 'right' }}>
                        <div className="mono" style={{ fontWeight: 700, fontSize: 14.5 }}>
                          {formatMoney(rec.total, recCur)}
                        </div>
                        {recCur !== primaryCurrency && (
                          <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                            ≈ {formatMoney(convertedTotal, primaryCurrency)}
                          </div>
                        )}
                      </div>
                      {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </div>
                  </div>

                  {expanded && (
                    <div
                      className="table-wrap"
                      style={{
                        marginTop: 12,
                        background: 'var(--bg-subtle)',
                        borderRadius: 10,
                        padding: 8,
                      }}
                    >
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Produto</th>
                            <th>Categoria</th>
                            <th className="text-right">Qtd</th>
                            <th className="text-right">Unitário</th>
                            <th className="text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recItems.map((it) => (
                            <tr key={it.id}>
                              <td>
                                <div style={{ fontWeight: 600 }}>{it.normalizedName}</div>
                                <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                  {it.rawName}
                                </div>
                              </td>
                              <td>
                                <span className="tag">{it.category}</span>
                              </td>
                              <td className="text-right mono">
                                {it.quantity} {it.unit}
                              </td>
                              <td className="text-right mono">{formatMoney(it.unitPrice, recCur)}</td>
                              <td className="text-right mono" style={{ fontWeight: 600 }}>
                                {formatMoney(it.totalPrice, recCur)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <QrScannerModal
        open={qrScannerOpen}
        onClose={() => setQrScannerOpen(false)}
        onDetected={(raw) => applyQrString(raw, 'QR Code escaneado')}
      />
    </div>
  );
}
