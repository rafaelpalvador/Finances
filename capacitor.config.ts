import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.nexofinancas.app',
  appName: 'Nexo Finanças',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#F7F7F5',
  },
  plugins: {
    Camera: {
      presentationStyle: 'fullscreen',
    },
  },
};

export default config;
