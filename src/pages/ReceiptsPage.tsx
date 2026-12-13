import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Link2,
  Plus,
  QrCode,
  ReceiptText,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { db } from '../db/database';
import { extractReceiptWithGemini } from '../services/geminiService';
import {
  computeSplitsFromItems,
  DEMO_RECEIPT_PRESETS,
  findReconciliationMatches,
  parseNfceQrCodeString,
  saveReceiptWithItems,
  type ReconciliationCandidate,
} from '../services/receiptService';
import {
  CATEGORY_COLORS,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ParsedReceiptDraft,
} from '../types/finance';
import { formatBRL, formatDateBR, todayISO } from '../utils/format';

interface ReceiptsPageProps {
  onNotify: (msg: string) => void;
  onOpenAiConfig: () => void;
}

export function ReceiptsPage({ onNotify, onOpenAiConfig }: ReceiptsPageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const accounts = useLiveQuery(() => db.accounts.toArray(), []) ?? [];
  const receipts =
    useLiveQuery(() => db.receipts.orderBy('purchaseDate').reverse().toArray(), []) ?? [];
  const allItems = useLiveQuery(() => db.receiptItems.toArray(), []) ?? [];
  const settings = useLiveQuery(() => db.settings.get('default'));

  const [dragging, setDragging] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | undefined>();
  const [draft, setDraft] = useState<ParsedReceiptDraft | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState('acc_nubank_cc');
  const [matches, setMatches] = useState<ReconciliationCandidate[]>([]);
  const [reconcileTxId, setReconcileTxId] = useState<string | undefined>();
  const [qrInput, setQrInput] = useState('');
  const [expandedReceiptId, setExpandedReceiptId] = useState<string | null>(null);

  const hasGeminiKey = Boolean(settings?.geminiApiKey?.trim());

  useEffect(() => {
    if (!draft) {
      setMatches([]);
      setReconcileTxId(undefined);
      return;
    }
    void findReconciliationMatches({
      storeName: draft.storeName,
      total: draft.total,
      purchaseDate: draft.purchaseDate,
    }).then((found) => {
      setMatches(found);
      setReconcileTxId(found[0]?.score >= 0.7 ? found[0].transaction.id : undefined);
    });
  }, [draft?.storeName, draft?.total, draft?.purchaseDate]);

  async function processImageFile(file: File) {
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      setPreviewImage(dataUrl);

      if (!hasGeminiKey) {
        onNotify(
          'Foto carregada! Configure sua API Key do Google Gemini em "Google AI" para extração automática real, ou use um modelo de demonstração abaixo.',
        );
        // Open editable manual/assisted draft attached to the uploaded photo
        setDraft({
          storeName: 'Estabelecimento (preencher ou extrair com Gemini)',
          purchaseDate: todayISO(),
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
        const extracted = await extractReceiptWithGemini(dataUrl, file.type || 'image/jpeg');
        setDraft(extracted);
        onNotify(
          `Google Gemini extraiu ${extracted.items.length} produto(s) de ${extracted.storeName}!`,
        );
      } catch (err) {
        onNotify(
          `Falha ao ler nota com Gemini: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
        );
      } finally {
        setExtracting(false);
      }
    };
    reader.readAsDataURL(file);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void processImageFile(file);
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      void processImageFile(file);
    }
  }

  function handleLoadPreset(presetDraft: ParsedReceiptDraft) {
    setPreviewImage(undefined);
    setDraft(structuredClone(presetDraft));
    onNotify(`Nota de teste "${presetDraft.storeName}" carregada para revisão.`);
  }

  function handleQrParse() {
    if (!qrInput.trim()) return;
    const parsed = parseNfceQrCodeString(qrInput);
    if (!parsed.accessKey) {
      onNotify('Não encontramos uma chave de acesso NFC-e de 44 dígitos no texto colado.');
      return;
    }
    setDraft({
      storeName: 'Cupom NFC-e (QR Code)',
      cnpj: parsed.cnpj,
      purchaseDate: todayISO(),
      subtotal: 0,
      discount: 0,
      total: 0,
      accessKey: parsed.accessKey,
      qrCodeUrl: parsed.url,
      extractionEngine: 'qr_nfce',
      items: [
        {
          rawName: 'Item 1 da NFC-e',
          normalizedName: 'Item 1 da NFC-e',
          quantity: 1,
          unit: 'UN',
          unitPrice: 0,
          discount: 0,
          totalPrice: 0,
          category: 'Alimentação & Mercado',
        },
      ],
    });
    setQrInput('');
    onNotify(`Chave NFC-e ${parsed.accessKey.slice(0, 12)}... identificada!`);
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
      imageDataUrl: previewImage,
      accountId: selectedAccountId,
      reconcileWithTransactionId: reconcileTxId,
    });

    setDraft(null);
    setPreviewImage(undefined);
    setMatches([]);
    setReconcileTxId(undefined);

    onNotify(
      reconcileTxId
        ? `NF-e de ${result.receipt.storeName} vinculada à notificação sem duplicar o gasto!`
        : `NF-e de ${result.receipt.storeName} salva com ${result.receipt.itemCount} produto(s)!`,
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
          <h1 className="page-title">Scanner de Notas Fiscais (NF-e / Cupom)</h1>
          <p className="page-subtitle">
            Envie a foto da nota para o Google Gemini copiar cada produto, dividir categorias e
            vincular automaticamente às notificações de compra.
          </p>
        </div>
        <div className="header-actions">
          {!hasGeminiKey && (
            <button type="button" className="btn btn-secondary" onClick={onOpenAiConfig}>
              <Sparkles size={15} />
              Inserir Chave Google Gemini
            </button>
          )}
          <button
            id="btn-upload-nf-photo"
            type="button"
            className="btn btn-primary"
            onClick={() => fileInputRef.current?.click()}
          >
            <Camera size={16} />
            Tirar / Subir Foto da NF
          </button>
        </div>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      {/* Upload + QR + Quick Demo Presets */}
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
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
              }}
            >
              <Upload size={28} color="var(--brand)" />
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {extracting
                  ? 'Google Gemini analisando cada linha da Nota Fiscal...'
                  : 'Arraste a foto da Nota Fiscal ou clique para fotografar'}
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', maxWidth: 440 }}>
                {hasGeminiKey
                  ? 'Gemini Vision ativo: extrai nome dos produtos, quantidade, unidade (UN/KG), preço unitário, descontos e data real de emissão.'
                  : 'Aceita JPG, PNG ou foto direta da câmera. Com a chave do Google Gemini configurada, todos os produtos são copiados automaticamente.'}
              </p>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label className="field" style={{ flex: 1, minWidth: 220 }}>
                <span className="field-label">Ou cole o link / chave de acesso QR Code da NFC-e</span>
                <input
                  className="input mono"
                  placeholder="https://www.nfce.fazenda... ou 44 dígitos"
                  value={qrInput}
                  onChange={(e) => setQrInput(e.target.value)}
                />
              </label>
              <button type="button" className="btn btn-secondary" onClick={handleQrParse}>
                <QrCode size={15} />
                Ler Chave NFC-e
              </button>
            </div>
          </div>

          <div className="surface stack-sm">
            <div>
              <h2 className="surface-title">Testar Reconciliação & Split Agora</h2>
              <p className="surface-caption">
                Carregue uma NF-e de exemplo para ver o match automático com a notificação bancária
                e o detalhamento produto a produto.
              </p>
            </div>

            {DEMO_RECEIPT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="surface-tight"
                onClick={() => handleLoadPreset(preset.draft)}
                style={{ textAlign: 'left', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="tag tag-brand">Demo Interativa</span>
                  <span className="mono" style={{ fontWeight: 700 }}>
                    {formatBRL(preset.draft.total)}
                  </span>
                </div>
                <strong style={{ fontSize: 13 }}>{preset.label}</strong>
                <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {preset.draft.items.length} itens · Alimentação, Limpeza, Pet e Saúde na mesma nota
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Interactive Receipt Editor + Reconciliation Banner */}
      {draft && (
        <section className="surface stack-md">
          <div className="surface-header">
            <div>
              <h2 className="surface-title">Revisão & Edição da Nota Fiscal</h2>
              <p className="surface-caption">
                Edite qualquer produto, quantidade, unidade ou categoria — suas correções ensinam o
                app para as próximas notas.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setDraft(null);
                  setPreviewImage(undefined);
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
                {reconcileTxId ? 'Vincular à Notificação & Salvar' : 'Salvar Nota & Lançar Gasto'}
              </button>
            </div>
          </div>

          {/* Automatic Reconciliation Match Card (SparkReceipt style!) */}
          {matches.length > 0 && (
            <div className="reconcile-banner">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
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
              <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                Encontramos uma transação existente compatível. Ao vincular, os{' '}
                <strong>{draft.items.length} produtos</strong> desta nota enriquecem a compra sem
                somar o valor duas vezes no seu orçamento:
              </p>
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
                          <span className="mono">{formatBRL(m.transaction.amount)}</span> em{' '}
                          {formatDateBR(m.transaction.date)}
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

          {/* Header metadata of the NF (explicit real purchase date!) */}
          <div className="grid-3">
            <label className="field">
              <span className="field-label">Estabelecimento</span>
              <input
                className="input"
                value={draft.storeName}
                onChange={(e) => setDraft({ ...draft, storeName: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">Data Real da Compra (do Cupom)</span>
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
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="field">
                <span className="field-label">Total da Nota</span>
                <div className="input mono" style={{ fontWeight: 700, background: 'var(--bg-subtle)' }}>
                  {formatBRL(draft.total)}
                </div>
              </div>
            )}
          </div>

          {previewImage && (
            <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              <img
                src={previewImage}
                alt="Prévia da Nota Fiscal enviada"
                style={{
                  width: 96,
                  height: 96,
                  objectFit: 'cover',
                  borderRadius: 10,
                  border: '1px solid var(--border-hairline)',
                }}
              />
              <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                <strong>Imagem da NF anexada localmente</strong>
                <div>Fica salva no IndexedDB do seu dispositivo para comprovante ou garantia.</div>
              </div>
            </div>
          )}

          {/* Category Split Preview */}
          {draftSplits.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                Split automático por categoria:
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
                  {sp.category}: {formatBRL(sp.amount)} ({sp.itemCount})
                </span>
              ))}
            </div>
          )}

          {/* Editable Line-Items Table */}
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Produto (Nome Limpo)</th>
                  <th style={{ width: 76 }}>Qtd</th>
                  <th style={{ width: 80 }}>Unid.</th>
                  <th style={{ width: 105 }}>Vlr Unit.</th>
                  <th style={{ width: 105 }}>Total</th>
                  <th style={{ width: 190 }}>Categoria</th>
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
                          updateDraftItem(idx, { unitPrice: Math.max(0, Number(e.target.value) || 0) })
                        }
                      />
                    </td>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {formatBRL(item.totalPrice)}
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

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className="btn btn-subtle btn-sm" onClick={addDraftItem}>
              <Plus size={14} />
              Adicionar Produto Manualmente
            </button>
            <div style={{ fontSize: 13.5 }}>
              Soma dos {draft.items.length} itens:{' '}
              <strong className="mono" style={{ fontSize: 16 }}>
                {formatBRL(itemsSum)}
              </strong>
            </div>
          </div>
        </section>
      )}

      {/* Saved Receipts Archive */}
      <section className="surface">
        <div className="surface-header">
          <div>
            <h2 className="surface-title">Notas Fiscais Arquivadas ({receipts.length})</h2>
            <p className="surface-caption">
              Clique em uma nota para inspecionar todos os produtos copiados e seus valores unitários.
            </p>
          </div>
        </div>

        <div className="row-list">
          {receipts.map((rec) => {
            const expanded = expandedReceiptId === rec.id;
            const recItems = allItems.filter((i) => i.receiptId === rec.id);
            return (
              <div key={rec.id} style={{ borderBottom: '1px solid var(--border-hairline)', padding: '12px 0' }}>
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
                      <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        {rec.storeName}
                        <span className="tag">{rec.itemCount} itens</span>
                        {rec.extractionEngine === 'gemini_vision' && (
                          <span className="tag tag-brand">Gemini Vision</span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                        Emissão: {formatDateBR(rec.purchaseDate)} {rec.purchaseTime ?? ''}
                        {rec.cnpj ? ` · CNPJ ${rec.cnpj}` : ''}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span className="mono" style={{ fontWeight: 700, fontSize: 14.5 }}>
                      {formatBRL(rec.total)}
                    </span>
                    {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </div>
                </div>

                {expanded && (
                  <div className="table-wrap" style={{ marginTop: 12, background: 'var(--bg-subtle)', borderRadius: 10, padding: 8 }}>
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
                            <td className="text-right mono">{formatBRL(it.unitPrice)}</td>
                            <td className="text-right mono" style={{ fontWeight: 600 }}>
                              {formatBRL(it.totalPrice)}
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
      </section>
    </div>
  );
}
