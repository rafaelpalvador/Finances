import type { CurrencyCode } from '../services/currencyService';

export type { CurrencyCode };

export type AccountType = 'checking' | 'credit_card' | 'wallet' | 'investment';

export type TransactionType = 'expense' | 'income' | 'refund';

export type TransactionOrigin = 'manual' | 'notification' | 'receipt' | 'merged';

export type TransactionStatus = 'pending_review' | 'confirmed';

export type ExpenseCategory =
  | 'Alimentação & Mercado'
  | 'Restaurantes & Delivery'
  | 'Casa & Limpeza'
  | 'Transporte & Combustível'
  | 'Saúde & Farmácia'
  | 'Assinaturas & Serviços'
  | 'Lazer & Compras'
  | 'Pet'
  | 'Educação'
  | 'Moradia & Contas'
  | 'Salário & Receitas'
  | 'Outros';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Alimentação & Mercado',
  'Restaurantes & Delivery',
  'Casa & Limpeza',
  'Transporte & Combustível',
  'Saúde & Farmácia',
  'Assinaturas & Serviços',
  'Lazer & Compras',
  'Pet',
  'Educação',
  'Moradia & Contas',
  'Outros',
];

export const ALL_CATEGORIES: ExpenseCategory[] = [
  ...EXPENSE_CATEGORIES,
  'Salário & Receitas',
];

export const CATEGORY_COLORS: Record<ExpenseCategory, string> = {
  'Alimentação & Mercado': '#0F6A4B',
  'Restaurantes & Delivery': '#C84B31',
  'Casa & Limpeza': '#2B6CB0',
  'Transporte & Combustível': '#B87A14',
  'Saúde & Farmácia': '#0E7C7B',
  'Assinaturas & Serviços': '#5B6770',
  'Lazer & Compras': '#9C4221',
  'Pet': '#3F7D58',
  'Educação': '#2C5282',
  'Moradia & Contas': '#4A5568',
  'Salário & Receitas': '#15803D',
  'Outros': '#7A7F87',
};

export interface Account {
  id: string;
  name: string;
  institution: string;
  type: AccountType;
  currency: CurrencyCode;
  balance: number; // in account's native currency
  creditLimit?: number;
  closingDay?: number;
  dueDay?: number;
  last4?: string;
  color: string;
}

export interface CategorySplit {
  category: ExpenseCategory;
  amount: number; // in transaction's currency
  itemCount: number;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  amount: number; // in transaction's original currency
  currency: CurrencyCode;
  merchant: string;
  description?: string;
  date: string; // YYYY-MM-DD (actual purchase date)
  time?: string; // HH:mm
  category: ExpenseCategory;
  accountId: string;
  status: TransactionStatus;
  origin: TransactionOrigin;
  receiptId?: string;
  rawNotificationId?: string;
  installmentCurrent?: number;
  installmentTotal?: number;
  installmentTotalAmount?: number; // full purchase value when split into installments (amount holds the monthly parcel)
  categorySplits?: CategorySplit[];
  isRecurring?: boolean;
  tags?: string[];
  notes?: string;
  createdAt: string;
}

export interface ReceiptItem {
  id: string;
  receiptId: string;
  rawName: string;
  normalizedName: string;
  brand?: string;
  quantity: number;
  unit: 'UN' | 'KG' | 'L' | 'G' | 'ML' | 'PCT';
  unitPrice: number;
  discount: number;
  totalPrice: number;
  currency: CurrencyCode;
  category: ExpenseCategory;
  storeName: string;
  purchaseDate: string; // YYYY-MM-DD
}

export interface Receipt {
  id: string;
  storeName: string;
  cnpj?: string; // NIF (PT), NIP (PL), CNPJ (BR), VAT ID
  purchaseDate: string; // YYYY-MM-DD (actual receipt date)
  purchaseTime?: string;
  paymentMethod?: string;
  currency: CurrencyCode;
  subtotal: number;
  discount: number;
  total: number;
  qrCodeUrl?: string;
  accessKey?: string;
  imageDataUrl?: string;
  transactionId?: string;
  extractionEngine: 'gemini_vision' | 'qr_nfce' | 'demo_ocr' | 'manual';
  itemCount: number;
  createdAt: string;
}

export interface NotificationRule {
  id: string;
  appName: string;
  packageName: string;
  region?: 'EU' | 'PT' | 'PL' | 'BR';
  enabled: boolean;
  defaultAccountId: string;
  defaultCurrency?: CurrencyCode;
  autoApproveThreshold: number; // 0 to 1
}

export interface RawNotification {
  id: string;
  nativeEventId?: string;
  packageName: string;
  appName: string;
  title: string;
  text: string;
  receivedAt: string;
  status: 'parsed' | 'ignored_marketing' | 'duplicate' | 'needs_ai' | 'error';
  parserUsed: 'local_regex' | 'gemini_ai' | 'none';
  parsedAmount?: number;
  parsedCurrency?: CurrencyCode;
  parsedMerchant?: string;
  transactionId?: string;
  confidence?: number;
  reason?: string;
}

export interface CategoryLearning {
  id: string;
  keyword: string;
  scope: 'merchant' | 'product';
  category: ExpenseCategory;
  updatedAt: string;
}

export interface SubscriptionItem {
  id: string;
  name: string;
  merchantPattern: string;
  amount: number;
  currency: CurrencyCode;
  previousAmount?: number;
  billingCycle: 'monthly' | 'yearly';
  nextBillingDate: string; // YYYY-MM-DD
  accountId: string;
  category: ExpenseCategory;
  active: boolean;
}

export interface BudgetGoal {
  id: string;
  category: ExpenseCategory;
  monthlyLimit: number; // in primaryCurrency
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  modelUsed?: string;
}

export interface AppSettings {
  id: 'default';
  primaryCurrency: CurrencyCode;
  exchangeRatesToEur: Record<CurrencyCode, number>;
  ratesUpdatedAt?: string;
  geminiApiKey: string;
  extractionModel: string;
  analysisModel: string;
  anonymizePrompts: boolean;
  monthlyExpectedIncome: number; // in primaryCurrency
  savingsGoalMonthly: number; // in primaryCurrency
  autoApproveNotifications: boolean;
  theme: 'light' | 'dark';
  aiCallsCount: {
    ocr: number;
    notifications: number;
    chat: number;
  };
  seededDemo: boolean;
}

export interface ParsedReceiptDraft {
  storeName: string;
  cnpj?: string;
  purchaseDate: string;
  purchaseTime?: string;
  paymentMethod?: string;
  currency: CurrencyCode;
  subtotal: number;
  discount: number;
  total: number;
  qrCodeUrl?: string;
  accessKey?: string;
  extractionEngine: 'gemini_vision' | 'qr_nfce' | 'demo_ocr' | 'manual';
  items: Omit<ReceiptItem, 'id' | 'receiptId' | 'storeName' | 'purchaseDate' | 'currency'>[];
}
