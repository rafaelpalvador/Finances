export type CurrencyCode =
  | 'EUR'
  | 'PLN'
  | 'BRL'
  | 'USD'
  | 'GBP'
  | 'CHF'
  | 'CZK'
  | 'HUF'
  | 'SEK'
  | 'DKK'
  | 'NOK'
  | 'CAD'
  | 'JPY';

export interface CurrencyMeta {
  code: CurrencyCode;
  name: string;
  symbol: string;
  symbolAfter?: boolean;
  flag: string;
  decimals: number;
}

export const SUPPORTED_CURRENCIES: CurrencyMeta[] = [
  { code: 'EUR', name: 'Euro (Portugal / UE)', symbol: '€', flag: '🇪🇺', decimals: 2 },
  { code: 'PLN', name: 'Złoty Polonês (Polônia)', symbol: 'zł', symbolAfter: true, flag: '🇵🇱', decimals: 2 },
  { code: 'BRL', name: 'Real Brasileiro (Brasil)', symbol: 'R$', flag: '🇧🇷', decimals: 2 },
  { code: 'GBP', name: 'Libra Esterlina (Reino Unido)', symbol: '£', flag: '🇬🇧', decimals: 2 },
  { code: 'USD', name: 'Dólar Americano (EUA)', symbol: '$', flag: '🇺🇸', decimals: 2 },
  { code: 'CHF', name: 'Franco Suíço (Suíça)', symbol: 'CHF', flag: '🇨🇭', decimals: 2 },
  { code: 'CZK', name: 'Coroa Tcheca (Rep. Tcheca)', symbol: 'Kč', symbolAfter: true, flag: '🇨🇿', decimals: 2 },
  { code: 'HUF', name: 'Forint Húngaro (Hungria)', symbol: 'Ft', symbolAfter: true, flag: '🇭🇺', decimals: 0 },
  { code: 'SEK', name: 'Coroa Sueca (Suécia)', symbol: 'kr', symbolAfter: true, flag: '🇸🇪', decimals: 2 },
  { code: 'DKK', name: 'Coroa Dinamarquesa (Dinamarca)', symbol: 'kr', symbolAfter: true, flag: '🇩🇰', decimals: 2 },
  { code: 'NOK', name: 'Coroa Norueguesa (Noruega)', symbol: 'kr', symbolAfter: true, flag: '🇳🇴', decimals: 2 },
  { code: 'CAD', name: 'Dólar Canadense (Canadá)', symbol: 'C$', flag: '🇨🇦', decimals: 2 },
  { code: 'JPY', name: 'Iene Japonês (Japão)', symbol: '¥', flag: '🇯🇵', decimals: 0 },
];

export const QUICK_CURRENCIES: CurrencyCode[] = ['EUR', 'PLN', 'BRL', 'GBP', 'USD'];

export const CURRENCY_MAP: Record<CurrencyCode, CurrencyMeta> = SUPPORTED_CURRENCIES.reduce(
  (acc, cur) => {
    acc[cur.code] = cur;
    return acc;
  },
  {} as Record<CurrencyCode, CurrencyMeta>,
);

/**
 * Taxas de referência offline com base 1 EUR = X moeda.
 */
export const DEFAULT_EUR_RATES: Record<CurrencyCode, number> = {
  EUR: 1,
  PLN: 4.26,
  BRL: 6.18,
  USD: 1.06,
  GBP: 0.83,
  CHF: 0.94,
  CZK: 25.15,
  HUF: 408.0,
  SEK: 11.45,
  DKK: 7.46,
  NOK: 11.75,
  CAD: 1.5,
  JPY: 163.0,
};

export function isSupportedCurrency(code: string | undefined): code is CurrencyCode {
  if (!code) return false;
  return Object.prototype.hasOwnProperty.call(CURRENCY_MAP, code.toUpperCase());
}

export function normalizeCurrencyCode(
  raw: string | undefined,
  fallback: CurrencyCode = 'EUR',
): CurrencyCode {
  if (!raw) return fallback;
  const up = raw.trim().toUpperCase();
  if (isSupportedCurrency(up)) return up;
  if (up === '€' || up.includes('EURO')) return 'EUR';
  if (up === 'ZŁ' || up === 'ZL' || up.includes('ZLOTY')) return 'PLN';
  if (up === 'R$' || up.includes('REAL')) return 'BRL';
  if (up === '£' || up.includes('POUND') || up.includes('LIBRA')) return 'GBP';
  if (up === '$' || up === 'US$' || up.includes('DOLLAR')) return 'USD';
  if (up === 'KČ' || up === 'KC') return 'CZK';
  if (up === 'FT') return 'HUF';
  if (up === '¥' || up.includes('YEN')) return 'JPY';
  return fallback;
}

export function convertCurrency(
  amount: number,
  from: CurrencyCode | undefined,
  to: CurrencyCode,
  eurRates: Record<string, number> = DEFAULT_EUR_RATES,
): number {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const src = from ?? to;
  if (src === to) return safeAmount;

  const fromPerEur = eurRates[src] ?? DEFAULT_EUR_RATES[src] ?? 1;
  const toPerEur = eurRates[to] ?? DEFAULT_EUR_RATES[to] ?? 1;
  if (!fromPerEur || fromPerEur <= 0) return safeAmount;

  const inEur = safeAmount / fromPerEur;
  return inEur * toPerEur;
}

/**
 * Formatação consistente em português para todas as 13 moedas (sempre com separador de milhar
 * consistente em qualquer WebView Android: "€ 1.457,31", "14.484,00 zł", "R$ 1.250,00").
 */
export function formatMoney(
  value: number,
  currency: CurrencyCode = 'EUR',
): string {
  const meta = CURRENCY_MAP[currency] ?? CURRENCY_MAP.EUR;
  const safe = Number.isFinite(value) ? value : 0;
  const negative = safe < 0;
  const absFormatted = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals,
  }).format(Math.abs(safe));

  const sign = negative ? '-' : '';
  return meta.symbolAfter
    ? `${sign}${absFormatted} ${meta.symbol}`
    : `${sign}${meta.symbol} ${absFormatted}`;
}

function mergeRatesMap(rawRates: Record<string, number> | undefined): Record<CurrencyCode, number> {
  const merged: Record<CurrencyCode, number> = { ...DEFAULT_EUR_RATES, EUR: 1 };
  if (!rawRates) return merged;
  for (const cur of SUPPORTED_CURRENCIES) {
    if (cur.code === 'EUR') continue;
    const val = rawRates[cur.code];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      merged[cur.code] = Number(val.toFixed(4));
    }
  }
  return merged;
}

export async function fetchLiveEcbRates(): Promise<{
  rates: Record<CurrencyCode, number>;
  date: string;
}> {
  // Primary: ECB / Frankfurter
  try {
    const res = await fetch('https://api.frankfurter.dev/v1/latest?base=EUR');
    if (res.ok) {
      const data = (await res.json()) as { date?: string; rates?: Record<string, number> };
      if (data.rates) {
        return {
          rates: mergeRatesMap(data.rates),
          date: data.date ?? new Date().toISOString().slice(0, 10),
        };
      }
    }
  } catch {
    // Fall through to secondary provider
  }

  // Secondary fallback: Open Exchange Rate API (EUR base, no API key needed)
  const fallbackRes = await fetch('https://open.er-api.com/v6/latest/EUR');
  if (!fallbackRes.ok) {
    throw new Error(`Erro ao consultar câmbio (HTTP ${fallbackRes.status})`);
  }
  const fallbackData = (await fallbackRes.json()) as {
    rates?: Record<string, number>;
    time_last_update_utc?: string;
  };
  return {
    rates: mergeRatesMap(fallbackData.rates),
    date: new Date().toISOString().slice(0, 10),
  };
}
