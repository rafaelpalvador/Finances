import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface SharedImagePayload {
  dataUrl: string;
  mimeType: string;
  cancelled?: boolean;
}

interface ShareIntentPluginInterface {
  getPendingSharedImages(): Promise<{ images: SharedImagePayload[] }>;
  pickFromGallery(): Promise<SharedImagePayload>;
  addListener(
    eventName: 'sharedImageReceived',
    listenerFunc: (payload: SharedImagePayload) => void,
  ): Promise<PluginListenerHandle>;
}

const ShareIntent = registerPlugin<ShareIntentPluginInterface>('ShareIntent');

export function isAndroidApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function pickImageFromNativeGallery(): Promise<SharedImagePayload | null> {
  if (!isAndroidApp()) return null;
  try {
    const res = await ShareIntent.pickFromGallery();
    if (res.cancelled || !res.dataUrl) return null;
    return res;
  } catch {
    return null;
  }
}

export async function listenForSharedGalleryImages(
  onImage: (img: SharedImagePayload) => void,
): Promise<() => void> {
  if (!isAndroidApp()) return () => {};

  try {
    const pending = await ShareIntent.getPendingSharedImages();
    for (const img of pending.images ?? []) {
      if (img?.dataUrl) onImage(img);
    }
  } catch {
    // ignore if unavailable
  }

  try {
    const handle = await ShareIntent.addListener('sharedImageReceived', (img) => {
      if (img?.dataUrl) onImage(img);
    });
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}
