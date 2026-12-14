import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Layout, type NavTab } from './components/Layout';
import { db, getSettings, switchPrimaryCurrency, updateSettings } from './db/database';
import { ensureSeeded } from './db/seed';
import { fetchLiveEcbRates, type CurrencyCode } from './services/currencyService';
import { startNativeNotificationListener } from './services/notificationBridge';
import {
  listenForSharedGalleryImages,
  type SharedImagePayload,
} from './services/shareBridge';
import { syncNativeSystemTheme } from './services/systemThemeBridge';
import { DashboardPage } from './pages/DashboardPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ReceiptsPage } from './pages/ReceiptsPage';
import { InflationPage } from './pages/InflationPage';
import { CardsAndTransactionsPage } from './pages/CardsAndTransactionsPage';
import { GoogleAiPage } from './pages/GoogleAiPage';
import { SettingsPage } from './pages/SettingsPage';
import { todayISO } from './utils/format';

export function App() {
  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [toast, setToast] = useState<string | null>(null);
  const [sharedImage, setSharedImage] = useState<SharedImagePayload | null>(null);

  const settings = useLiveQuery(() => db.settings.get('default'));
  const pendingReviewCount =
    useLiveQuery(
      () => db.transactions.where('status').equals('pending_review').count(),
      [],
    ) ?? 0;

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    let cleanupListener: (() => void) | undefined;
    let cleanupShare: (() => void) | undefined;

    void (async () => {
      await ensureSeeded(false);
      setReady(true);

      // Gentle background ECB exchange-rate refresh once per day
      try {
        const s = await getSettings();
        if (s.ratesUpdatedAt !== todayISO()) {
          const live = await fetchLiveEcbRates();
          await updateSettings({
            exchangeRatesToEur: live.rates,
            ratesUpdatedAt: live.date,
          });
        }
      } catch {
        // Offline or network restricted — bundled reference rates remain active
      }

      cleanupListener = await startNativeNotificationListener((count) => {
        notify(`${count} nova(s) notificação(ões) bancária(s) capturada(s) automaticamente.`);
      });

      cleanupShare = await listenForSharedGalleryImages((file) => {
        setSharedImage(file);
        setActiveTab('receipts');
        const isPdf = file.mimeType?.toLowerCase().includes('pdf');
        notify(
          isPdf
            ? `PDF "${file.fileName || 'fatura.pdf'}" recebido! Abrindo leitura...`
            : 'Foto recebida da Galeria! Abrindo leitura da fatura...',
        );
      });
    })();

    return () => {
      if (cleanupListener) cleanupListener();
      if (cleanupShare) cleanupShare();
    };
  }, [notify]);

  const theme = settings?.theme ?? 'light';
  const primaryCurrency: CurrencyCode = settings?.primaryCurrency ?? 'EUR';

  useEffect(() => {
    const isDark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#000000' : '#F5F5F7');
    }
    void syncNativeSystemTheme(isDark);
  }, [theme]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeTab]);

  async function toggleTheme() {
    await updateSettings({ theme: theme === 'light' ? 'dark' : 'light' });
  }

  async function handleChangeCurrency(currency: CurrencyCode) {
    await switchPrimaryCurrency(currency);
    notify(`Moeda principal alterada para ${currency}. Metas e totais convertidos.`);
  }

  if (!ready) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          color: 'var(--ink-secondary)',
        }}
      >
        Inicializando base local do Nexo Finanças...
      </div>
    );
  }

  return (
    <>
      <Layout
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        pendingReviewCount={pendingReviewCount}
        geminiConnected={Boolean(settings?.geminiApiKey?.trim())}
        primaryCurrency={primaryCurrency}
        onChangeCurrency={(c) => void handleChangeCurrency(c)}
        theme={theme}
        onToggleTheme={() => void toggleTheme()}
      >
        {activeTab === 'dashboard' && (
          <DashboardPage
            onNavigate={setActiveTab}
            onNotify={notify}
            onChangeCurrency={(c) => void handleChangeCurrency(c)}
          />
        )}
        {activeTab === 'notifications' && <NotificationsPage onNotify={notify} />}
        {activeTab === 'receipts' && (
          <ReceiptsPage
            onNotify={notify}
            onOpenAiConfig={() => setActiveTab('ai')}
            incomingSharedImage={sharedImage}
            onConsumeSharedImage={() => setSharedImage(null)}
          />
        )}
        {activeTab === 'inflation' && <InflationPage />}
        {activeTab === 'cards' && <CardsAndTransactionsPage onNotify={notify} />}
        {activeTab === 'ai' && <GoogleAiPage onNotify={notify} />}
        {activeTab === 'settings' && <SettingsPage onNotify={notify} />}
      </Layout>

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </>
  );
}

export default App;
