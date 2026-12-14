import { Capacitor, registerPlugin } from '@capacitor/core';

interface SystemThemePluginInterface {
  setTheme(options: { dark: boolean }): Promise<void>;
}

const SystemTheme = registerPlugin<SystemThemePluginInterface>('SystemTheme');

export async function syncNativeSystemTheme(isDark: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SystemTheme.setTheme({ dark: isDark });
  } catch {
    // Graceful no-op on older native builds
  }
}
