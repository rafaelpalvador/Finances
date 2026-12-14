import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // Self-destroying SW evicts any stale Workbox cache inside Capacitor Android WebView
      // when updating via Obtainium, ensuring new APK versions load immediately.
      selfDestroying: true,
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Nexo Finanças — Controle Inteligente com IA',
        short_name: 'Nexo Finanças',
        description:
          'Controle financeiro multi-moeda local-first com captura de notificações bancárias, leitura de faturas item a item e Copiloto Google Gemini.',
        theme_color: '#0A7A55',
        background_color: '#F5F5F7',
        display: 'standalone',
        lang: 'pt-BR',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
});
