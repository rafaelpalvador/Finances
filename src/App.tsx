import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Layout, type NavTab } from './components/Layout';
import { db, updateSettings } from './db/database';
import { ensureSeeded } from './db/seed';
import { startNativeNotificationListener } from './services/notificationBridge';
import { DashboardPage } from './pages/DashboardPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ReceiptsPage } from './pages/ReceiptsPage';
import { InflationPage } from './pages/InflationPage';
import { CardsAndTransactionsPage } from './pages/CardsAndTransactionsPage';
import { GoogleAiPage } from './pages/GoogleAiPage';
import { SettingsPage } from './pages/SettingsPage';

export function App() {
  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [toast, setToast] = useState<string | null>(null);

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

    void (async () => {
      await ensureSeeded(false);
      setReady(true);
      cleanupListener = await startNativeNotificationListener((count) => {
        notify(`${count} nova(s) notificação(ões) bancária(s) capturada(s) automaticamente.`);
      });
    })();

    return () => {
      if (cleanupListener) cleanupListener();
    };
  }, [notify]);

  const theme = settings?.theme ?? 'light';
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  async function toggleTheme() {
    await updateSettings({ theme: theme === 'light' ? 'dark' : 'light' });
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
        theme={theme}
        onToggleTheme={() => void toggleTheme()}
      >
        {activeTab === 'dashboard' && (
          <DashboardPage onNavigate={setActiveTab} onNotify={notify} />
        )}
        {activeTab === 'notifications' && <NotificationsPage onNotify={notify} />}
        {activeTab === 'receipts' && (
          <ReceiptsPage onNotify={notify} onOpenAiConfig={() => setActiveTab('ai')} />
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
