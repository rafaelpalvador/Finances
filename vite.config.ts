import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Nexo Finanças — Controle Inteligente com IA',
        short_name: 'Nexo Finanças',
        description:
          'Controle financeiro local-first com captura de notificações bancárias, leitura de Nota Fiscal item a item e Copiloto Google Gemini.',
        theme_color: '#0F6A4B',
        background_color: '#F7F7F5',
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
