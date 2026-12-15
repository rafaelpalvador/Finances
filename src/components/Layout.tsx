import type { ReactNode } from 'react';
import {
  BellRing,
  CreditCard,
  LayoutDashboard,
  Moon,
  ReceiptText,
  Settings,
  Sparkles,
  Sun,
  TrendingUp,
} from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from '../services/currencyService';

export type NavTab =
  | 'dashboard'
  | 'notifications'
  | 'receipts'
  | 'inflation'
  | 'cards'
  | 'ai'
  | 'settings';

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  pendingReviewCount: number;
  geminiConnected: boolean;
  primaryCurrency: CurrencyCode;
  onChangeCurrency: (currency: CurrencyCode) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  children: ReactNode;
}

const NAV_ITEMS: { id: NavTab; label: string; shortLabel: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Visão Geral', shortLabel: 'Início', icon: LayoutDashboard },
  { id: 'notifications', label: 'Notificações', shortLabel: 'Alertas', icon: BellRing },
  { id: 'receipts', label: 'Notas Fiscais', shortLabel: 'Faturas', icon: ReceiptText },
  { id: 'inflation', label: 'Inflação & Preços', shortLabel: 'Preços', icon: TrendingUp },
  { id: 'cards', label: 'Cartões & Gastos', shortLabel: 'Cartões', icon: CreditCard },
  { id: 'ai', label: 'Google AI (Gemini)', shortLabel: 'Gemini', icon: Sparkles },
];

export function Layout({
  activeTab,
  onSelectTab,
  pendingReviewCount,
  geminiConnected,
  primaryCurrency,
  onChangeCurrency,
  theme,
  onToggleTheme,
  children,
}: LayoutProps) {
  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar" aria-label="Navegação principal">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            N
          </div>
          <div>
            <div className="brand-title">Nexo Finanças</div>
            <div className="brand-subtitle">Multi-moeda · v1.6.0</div>
          </div>
        </div>

        {/* Quick Primary Currency Switcher */}
        <div style={{ padding: '0 8px 12px' }}>
          <label className="field" style={{ gap: 4 }}>
            <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-muted)' }}>
              Moeda Principal
            </span>
            <select
              id="desktop-currency-select"
              className="select"
              style={{ padding: '6px 9px', fontSize: 12.5, fontWeight: 600 }}
              value={primaryCurrency}
              onChange={(e) => onChangeCurrency(e.target.value as CurrencyCode)}
              aria-label="Selecionar moeda principal"
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.code} ({c.symbol})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="nav-section-label">Gestão</div>
        <nav className="nav-list">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const badge =
              item.id === 'dashboard' && pendingReviewCount > 0 ? pendingReviewCount : undefined;
            return (
              <button
                key={item.id}
                id={`nav-${item.id}`}
                type="button"
                className={`nav-item ${isActive ? 'active' : ''}`}
                onClick={() => onSelectTab(item.id)}
              >
                <span className="nav-item-left">
                  <Icon size={17} strokeWidth={2} />
                  <span>{item.label}</span>
                </span>
                {badge !== undefined && <span className="nav-badge">{badge}</span>}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <button
            id="sidebar-ai-status"
            type="button"
            className="ai-status-chip"
            onClick={() => onSelectTab('ai')}
            title="Configurar chave da API do Google Gemini"
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className={`status-dot ${geminiConnected ? 'online' : 'offline'}`} />
              <span style={{ fontWeight: 600 }}>
                {geminiConnected ? 'Gemini Conectado' : 'Configurar Gemini'}
              </span>
            </span>
            <Sparkles size={14} />
          </button>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              id="nav-settings"
              type="button"
              className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`}
              style={{ flex: 1, padding: '8px 10px' }}
              onClick={() => onSelectTab('settings')}
            >
              <span className="nav-item-left">
                <Settings size={16} />
                <span>Ajustes</span>
              </span>
            </button>
            <button
              id="theme-toggle-desktop"
              type="button"
              className="btn-icon"
              onClick={onToggleTheme}
              title={theme === 'light' ? 'Ativar modo escuro' : 'Ativar modo claro'}
              aria-label="Alternar tema"
            >
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Bar with Quick Currency Switcher */}
      <header className="mobile-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <div className="brand-mark" style={{ width: 30, height: 30, fontSize: 15 }}>
            N
          </div>
          <div>
            <div className="brand-title" style={{ fontSize: 15 }}>
              Nexo Finanças
            </div>
            <div className="brand-subtitle">
              {geminiConnected ? 'Gemini · v1.6.0' : 'Multi-moeda · v1.6.0'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <select
            id="mobile-currency-select"
            className="select"
            style={{ width: 'auto', padding: '5px 8px', fontSize: 12, fontWeight: 700 }}
            value={primaryCurrency}
            onChange={(e) => onChangeCurrency(e.target.value as CurrencyCode)}
            aria-label="Moeda principal"
          >
            {SUPPORTED_CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.flag} {c.code}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-icon"
            onClick={onToggleTheme}
            aria-label="Alternar tema"
          >
            {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
          </button>
          <button
            type="button"
            className="btn-icon"
            onClick={() => onSelectTab('settings')}
            aria-label="Configurações"
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      {/* Active Page Content */}
      <main className="main-content">{children}</main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Navegação mobile">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-nav-btn ${isActive ? 'active' : ''}`}
              onClick={() => onSelectTab(item.id)}
            >
              <Icon size={19} strokeWidth={isActive ? 2.2 : 1.8} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
