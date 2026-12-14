import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface SharedImagePayload {
  dataUrl: string;
  mimeType: string;
  fileName?: string;
  cancelled?: boolean;
}

interface ShareIntentPluginInterface {
  getPendingSharedImages(): Promise<{ images: SharedImagePayload[] }>;
  pickFromGallery(): Promise<SharedImagePayload>;
  pickPdfFile(): Promise<SharedImagePayload>;
  addListener(
    eventName: 'sharedImageReceived',
    listenerFunc: (payload: SharedImagePayload) => void,
  ): Promise<PluginListenerHandle>;
}

const ShareIntent = registerPlugin<ShareIntentPluginInterface>('ShareIntent');

export function isAndroidApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function pickImageFromNativeGallery(): Promise<{
  image: SharedImagePayload | null;
  cancelled?: boolean;
  error?: string;
}> {
  if (!isAndroidApp()) return { image: null };
  try {
    const res = await ShareIntent.pickFromGallery();
    if (res.cancelled) return { image: null, cancelled: true };
    if (!res.dataUrl) return { image: null, error: 'Nenhuma imagem recebida da galeria.' };
    return { image: res };
  } catch (err) {
    return {
      image: null,
      error: err instanceof Error ? err.message : 'Erro ao abrir galeria nativa.',
    };
  }
}

export async function pickPdfFromNativeFiles(): Promise<{
  file: SharedImagePayload | null;
  cancelled?: boolean;
  error?: string;
}> {
  if (!isAndroidApp()) return { file: null };
  try {
    const res = await ShareIntent.pickPdfFile();
    if (res.cancelled) return { file: null, cancelled: true };
    if (!res.dataUrl) return { file: null, error: 'Nenhum PDF recebido.' };
    return { file: res };
  } catch (err) {
    return {
      file: null,
      error: err instanceof Error ? err.message : 'Erro ao abrir seletor de PDF.',
    };
  }
}

export async function listenForSharedGalleryImages(
  onFile: (file: SharedImagePayload) => void,
): Promise<() => void> {
  if (!isAndroidApp()) return () => {};

  try {
    const pending = await ShareIntent.getPendingSharedImages();
    for (const item of pending.images ?? []) {
      if (item?.dataUrl) onFile(item);
    }
  } catch {
    // ignore if unavailable
  }

  try {
    const handle = await ShareIntent.addListener('sharedImageReceived', (item) => {
      if (item?.dataUrl) onFile(item);
    });
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}
