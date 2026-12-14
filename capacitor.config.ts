import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.nexofinancas.app',
  appName: 'Nexo Finanças',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#F5F5F7',
  },
};

export default config;
