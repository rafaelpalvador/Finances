import { Capacitor, registerPlugin } from '@capacitor/core';

export interface NativeQrScanResult {
  rawValue?: string;
  cancelled?: boolean;
  fallbackToWeb?: boolean;
  error?: string;
}

interface QrScannerPluginInterface {
  scanQr(): Promise<NativeQrScanResult>;
}

const QrScanner = registerPlugin<QrScannerPluginInterface>('QrScanner');

export async function scanQrNative(): Promise<NativeQrScanResult> {
  if (!Capacitor.isNativePlatform()) {
    return { fallbackToWeb: true };
  }
  try {
    return await QrScanner.scanQr();
  } catch (err) {
    return {
      fallbackToWeb: true,
      error: err instanceof Error ? err.message : 'Falha no scanner nativo',
    };
  }
}
