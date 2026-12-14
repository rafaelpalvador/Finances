import jsQR from 'jsqr';
import type { CurrencyCode } from './currencyService';
import type { ExpenseCategory, ParsedReceiptDraft } from '../types/finance';
import { todayISO } from '../utils/format';

export interface ParsedQrResult {
  format: 'pt_at' | 'br_sat' | 'br_nfce' | 'br_pix' | 'sepa_epc' | 'generic_fiscal';
  label: string;
  storeName: string;
  taxId?: string;
  currency?: CurrencyCode;
  purchaseDate: string;
  purchaseTime?: string;
  total: number;
  taxAmount?: number;
  documentNumber?: string;
  atcud?: string;
  accessKey?: string;
  qrCodeUrl?: string;
  category: ExpenseCategory;
  note?: string;
}

const KNOWN_PT_NIFS: Record<string, { name: string; category: ExpenseCategory }> = {
  '500100144': { name: 'Continente / Modelo', category: 'Alimentação & Mercado' },
  '502011475': { name: 'Continente (Modelo Continente)', category: 'Alimentação & Mercado' },
  '500829993': { name: 'Pingo Doce', category: 'Alimentação & Mercado' },
  '503340855': { name: 'Lidl Portugal', category: 'Alimentação & Mercado' },
  '513965578': { name: 'Mercadona Portugal', category: 'Alimentação & Mercado' },
  '500063124': { name: 'Auchan Portugal', category: 'Alimentação & Mercado' },
  '507358017': { name: 'Aldi Portugal', category: 'Alimentação & Mercado' },
  '502618130': { name: 'Minipreço / Dia', category: 'Alimentação & Mercado' },
  '502578459': { name: 'Intermarché', category: 'Alimentação & Mercado' },
  '503630330': { name: 'Worten', category: 'Lazer & Compras' },
  '503952230': { name: 'FNAC Portugal', category: 'Lazer & Compras' },
  '505416654': { name: 'IKEA Portugal', category: 'Casa & Limpeza' },
  '506848558': { name: 'Leroy Merlin', category: 'Casa & Limpeza' },
  '503504564': { name: 'EDP Comercial', category: 'Moradia & Contas' },
  '500697370': { name: 'Galp Energia', category: 'Transporte & Combustível' },
  '502134909': { name: 'Repsol Portugal', category: 'Transporte & Combustível' },
  '500037067': { name: 'BP Portugal', category: 'Transporte & Combustível' },
  '508097990': { name: 'Prio Energy', category: 'Transporte & Combustível' },
  '504453513': { name: 'NOS Comunicações', category: 'Assinaturas & Serviços' },
  '504615947': { name: 'MEO (Altice)', category: 'Assinaturas & Serviços' },
  '502544180': { name: 'Vodafone Portugal', category: 'Assinaturas & Serviços' },
  '504554769': { name: 'Decathlon Portugal', category: 'Lazer & Compras' },
};

const COUNTRY_TO_CURRENCY: Record<string, CurrencyCode> = {
  PT: 'EUR',
  ES: 'EUR',
  FR: 'EUR',
  DE: 'EUR',
  IT: 'EUR',
  NL: 'EUR',
  BE: 'EUR',
  IE: 'EUR',
  AT: 'EUR',
  FI: 'EUR',
  GR: 'EUR',
  LU: 'EUR',
  SK: 'EUR',
  SI: 'EUR',
  EE: 'EUR',
  LV: 'EUR',
  LT: 'EUR',
  MT: 'EUR',
  CY: 'EUR',
  HR: 'EUR',
  PL: 'PLN',
  BR: 'BRL',
  GB: 'GBP',
  UK: 'GBP',
  CH: 'CHF',
  CZ: 'CZK',
  HU: 'HUF',
  SE: 'SEK',
  DK: 'DKK',
  NO: 'NOK',
  US: 'USD',
  CA: 'CAD',
  JP: 'JPY',
};

const IBGE_UF: Record<string, string> = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL',
  '28': 'SE', '29': 'BA', '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP', '41': 'PR',
  '42': 'SC', '43': 'RS', '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF',
};

function parseAmountNumber(raw?: string): number {
  if (!raw) return 0;
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return 0;
  // Handle European/Brazilian comma decimal vs dot decimal
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '')
      : cleaned.replace(',', '.');
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? Number(n.toFixed(2)) : 0;
}

function formatCnpj(raw14: string): string {
  const d = raw14.replace(/\D/g, '');
  if (d.length !== 14) return raw14;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`;
}

function parseYyyyMmDd(raw?: string): string | undefined {
  if (!raw) return undefined;
  const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return undefined;
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function parseEmvTlv(payload: string): Map<string, string> {
  const map = new Map<string, string>();
  let i = 0;
  while (i + 4 <= payload.length) {
    const tag = payload.slice(i, i + 2);
    const len = Number(payload.slice(i + 2, i + 4));
    if (!Number.isInteger(len) || len < 0 || i + 4 + len > payload.length) break;
    const val = payload.slice(i + 4, i + 4 + len);
    map.set(tag, val);
    i += 4 + len;
  }
  return map;
}

/**
 * Parses fiscal & payment QR codes from Portugal (AT / e-Fatura), Brazil (SAT-CF-e, NFC-e, PIX EMV),
 * Europe (SEPA EPC QR), and generic fiscal URLs/text.
 */
export function parseFiscalQrCode(
  rawQr: string,
  fallbackCurrency: CurrencyCode = 'EUR',
): ParsedQrResult | null {
  const clean = rawQr.trim();
  if (!clean) return null;

  // 1. Portugal AT QR Code (Portaria 195/2020): A:500829993*B:...*F:20261214*N:7.22*O:38.60*...
  if (/(?:^|\*)A:\d{8,12}\*/i.test(clean) || (clean.includes('A:') && clean.includes('*O:'))) {
    const fields = new Map<string, string>();
    for (const part of clean.split('*')) {
      const idx = part.indexOf(':');
      if (idx > 0) {
        const key = part.slice(0, idx).trim().toUpperCase();
        const val = part.slice(idx + 1).trim();
        fields.set(key, val);
      }
    }

    const nif = fields.get('A')?.replace(/\D/g, '') ?? '';
    const countryRaw = (fields.get('I1') ?? fields.get('C') ?? 'PT').slice(0, 2).toUpperCase();
    const currency: CurrencyCode = COUNTRY_TO_CURRENCY[countryRaw] ?? 'EUR';
    const docType = fields.get('D') ?? 'FS';
    const docNum = fields.get('G');
    const atcud = fields.get('H');
    const purchaseDate = parseYyyyMmDd(fields.get('F')) ?? todayISO();
    const total = parseAmountNumber(fields.get('O'));
    const taxAmount = parseAmountNumber(fields.get('N'));
    const known = KNOWN_PT_NIFS[nif];

    const storeName = known?.name ?? (nif ? `Fatura AT · NIF PT${nif}` : 'Fatura AT (Portugal)');
    const noteParts: string[] = [];
    if (docType) noteParts.push(`Tipo ${docType}`);
    if (docNum) noteParts.push(docNum);
    if (atcud) noteParts.push(`ATCUD ${atcud}`);
    if (taxAmount > 0) noteParts.push(`IVA ${taxAmount.toFixed(2)} ${currency}`);

    return {
      format: 'pt_at',
      label: 'QR Code AT (Portugal / e-Fatura)',
      storeName,
      taxId: nif ? `PT${nif}` : undefined,
      currency,
      purchaseDate,
      total,
      taxAmount: taxAmount || undefined,
      documentNumber: docNum,
      atcud,
      accessKey: atcud ?? docNum ?? clean.slice(0, 44),
      category: known?.category ?? 'Alimentação & Mercado',
      note: noteParts.join(' · '),
    };
  }

  // 2. Brazil SAT-CF-e SP: 44digits|YYYYMMDDHHMMSS|valorTotal|cpfCnpj|signature
  const satMatch = clean.match(/(\d{44})\|(\d{14})\|([\d.,]+)\|/);
  if (satMatch) {
    const accessKey = satMatch[1];
    const dt = satMatch[2];
    const total = parseAmountNumber(satMatch[3]);
    const cnpj = formatCnpj(accessKey.slice(6, 20));
    const purchaseDate = parseYyyyMmDd(dt.slice(0, 8)) ?? todayISO();
    const purchaseTime = `${dt.slice(8, 10)}:${dt.slice(10, 12)}`;
    return {
      format: 'br_sat',
      label: 'QR Code SAT-CF-e (SP / Brasil)',
      storeName: `Cupom SAT · CNPJ ${cnpj}`,
      taxId: cnpj,
      currency: 'BRL',
      purchaseDate,
      purchaseTime,
      total,
      accessKey,
      category: 'Alimentação & Mercado',
      note: 'Valor e data extraídos diretamente do QR Code SAT.',
    };
  }

  // 3. Brazil PIX EMV QR Code (000201...)
  if (clean.startsWith('000201')) {
    const tlv = parseEmvTlv(clean);
    const merchant = tlv.get('59')?.trim() || 'Pagamento PIX';
    const city = tlv.get('60')?.trim();
    const total = parseAmountNumber(tlv.get('54'));
    const curCode = tlv.get('53');
    const currency: CurrencyCode = curCode === '978' ? 'EUR' : curCode === '985' ? 'PLN' : 'BRL';
    return {
      format: 'br_pix',
      label: 'QR Code PIX (EMV)',
      storeName: city ? `${merchant} (${city})` : merchant,
      currency,
      purchaseDate: todayISO(),
      total,
      accessKey: clean.slice(0, 44),
      category: 'Outros',
      note: total > 0 ? 'Valor e recebedor extraídos do QR PIX.' : 'QR PIX sem valor fixo — informe o valor pago.',
    };
  }

  // 4. European SEPA EPC QR Code (BCD\n002\n...)
  if (/^BCD\r?\n00[12]\r?\n/i.test(clean)) {
    const lines = clean.split(/\r?\n/);
    const beneficiary = lines[5]?.trim() || 'Pagamento SEPA';
    const amountLine = lines[7]?.trim() || '';
    const amountMatch = amountLine.match(/^([A-Z]{3})([\d.,]+)$/);
    const currency = (amountMatch?.[1] as CurrencyCode | undefined) ?? 'EUR';
    const total = parseAmountNumber(amountMatch?.[2]);
    const ref = lines[9]?.trim() || lines[10]?.trim();
    return {
      format: 'sepa_epc',
      label: 'QR Code SEPA (Europa)',
      storeName: beneficiary,
      currency,
      purchaseDate: todayISO(),
      total,
      accessKey: ref || beneficiary,
      category: 'Moradia & Contas',
      note: ref ? `Referência SEPA: ${ref}` : 'Dados extraídos do QR Code SEPA.',
    };
  }

  // 5. Brazil NFC-e / NF-e URL or 44-digit access key (spaces allowed)
  const digitsOnlyKey = clean.replace(/[\s.-]/g, '').match(/(\d{44})/)?.[1];
  const urlKeyMatch = clean.match(/[?&](?:p|chNFe)=([0-9]{44})/i)?.[1];
  const accessKey = urlKeyMatch ?? digitsOnlyKey;
  if (accessKey) {
    const ufCode = accessKey.slice(0, 2);
    const uf = IBGE_UF[ufCode] ?? 'BR';
    const cnpj = formatCnpj(accessKey.slice(6, 20));
    const nNf = String(Number(accessKey.slice(25, 34)));
    // Optional v1 NFC-e query params (vNF=45.90, dhEmi=...)
    const vnfMatch = clean.match(/[?&]vNF=([\d.,]+)/i);
    const total = parseAmountNumber(vnfMatch?.[1]);
    return {
      format: 'br_nfce',
      label: `QR Code NFC-e (${uf} / Brasil)`,
      storeName: `NFC-e #${nNf} (${uf}) · ${cnpj}`,
      taxId: cnpj,
      currency: 'BRL',
      purchaseDate: todayISO(),
      total,
      documentNumber: nNf,
      accessKey,
      qrCodeUrl: clean.startsWith('http') ? clean : undefined,
      category: 'Alimentação & Mercado',
      note:
        total > 0
          ? `Chave NFC-e ${uf} + valor lidos do QR.`
          : `Chave NFC-e (${uf}) e CNPJ lidos! QR Codes NFC-e v2 não trazem o valor embutido — digite o total abaixo ou envie a foto da nota.`,
    };
  }

  // 6. Generic URL / European / Polish e-Paragon QR fallback (never silently fail on scanned QR!)
  const amountGuess =
    clean.match(/(?:total|amount|valor|kwota|sum|o)[=:\s]+([\d]+[.,]\d{2})/i)?.[1] ??
    clean.match(/(?:€|EUR|PLN|zł|R\$|BRL|GBP|£|\$)\s*([\d]+[.,]\d{2})/i)?.[1] ??
    clean.match(/([\d]+[.,]\d{2})\s*(?:€|EUR|PLN|zł|R\$|BRL|GBP|£)/i)?.[1];
  const total = parseAmountNumber(amountGuess);
  const detectedCurrency: CurrencyCode =
    /zł|PLN|\.pl\b|nip/i.test(clean)
      ? 'PLN'
      : /R\$|BRL|\.br\b/i.test(clean)
        ? 'BRL'
        : /€|EUR|\.pt\b|\.es\b|\.de\b|\.fr\b/i.test(clean)
          ? 'EUR'
          : fallbackCurrency;

  let hostLabel = 'Recibo via QR Code';
  if (/^https?:\/\//i.test(clean)) {
    try {
      const u = new URL(clean);
      hostLabel = `Fatura QR (${u.hostname.replace(/^www\./, '')})`;
    } catch {
      // keep default
    }
  } else if (clean.length <= 60) {
    hostLabel = clean;
  }

  return {
    format: 'generic_fiscal',
    label: 'QR Code lido',
    storeName: hostLabel,
    currency: detectedCurrency,
    purchaseDate: todayISO(),
    total,
    accessKey: clean.slice(0, 64),
    qrCodeUrl: /^https?:\/\//i.test(clean) ? clean : undefined,
    category: 'Alimentação & Mercado',
    note:
      total > 0
        ? 'QR Code lido com valor estimado — confira os dados abaixo.'
        : 'QR Code lido! Complete o estabelecimento e valor abaixo (ou use a foto com Gemini para extrair todos os itens).',
  };
}

export function buildDraftFromQrResult(parsed: ParsedQrResult, fallbackCurrency: CurrencyCode): ParsedReceiptDraft {
  const currency = parsed.currency ?? fallbackCurrency;
  const itemLabel = parsed.documentNumber
    ? `Total Fatura ${parsed.documentNumber}`
    : parsed.format === 'pt_at'
      ? 'Total Fatura AT'
      : parsed.format === 'br_pix'
        ? 'Pagamento PIX'
        : parsed.format === 'sepa_epc'
          ? 'Pagamento SEPA'
          : 'Total da Compra (QR Code)';

  return {
    storeName: parsed.storeName,
    cnpj: parsed.taxId,
    purchaseDate: parsed.purchaseDate,
    purchaseTime: parsed.purchaseTime,
    currency,
    subtotal: parsed.total,
    discount: 0,
    total: parsed.total,
    accessKey: parsed.accessKey,
    qrCodeUrl: parsed.qrCodeUrl,
    extractionEngine: 'qr_nfce',
    items: [
      {
        rawName: itemLabel,
        normalizedName: itemLabel,
        quantity: 1,
        unit: 'UN',
        unitPrice: parsed.total,
        discount: 0,
        totalPrice: parsed.total,
        category: parsed.category,
      },
    ],
  };
}

/**
 * Decodes a QR Code directly from an image Data URL using native BarcodeDetector (if available)
 * with automatic multi-scale jsQR fallback — works 100% offline on Android WebView & browsers.
 */
export async function decodeQrFromImageDataUrl(dataUrl: string): Promise<string | null> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Falha ao carregar imagem para leitura de QR.'));
    el.src = dataUrl;
  });

  // 1. Try native Chromium/Android BarcodeDetector first (very resilient to angles/lighting)
  const BarcodeDetectorCtor = (
    window as unknown as {
      BarcodeDetector?: new (opts?: { formats?: string[] }) => {
        detect: (source: CanvasImageSource) => Promise<{ rawValue?: string }[]>;
      };
    }
  ).BarcodeDetector;

  if (BarcodeDetectorCtor) {
    try {
      const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
      const results = await detector.detect(img);
      const found = results.find((r) => r.rawValue?.trim())?.rawValue?.trim();
      if (found) return found;
    } catch {
      // Fall through to jsQR
    }
  }

  // 2. Multi-scale jsQR canvas scan (handles high-res phone photos & screenshots cleanly)
  const maxSides = [1200, 1800, 720];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  for (const maxSide of maxSides) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    const code = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
    if (code?.data?.trim()) {
      return code.data.trim();
    }
  }

  return null;
}
