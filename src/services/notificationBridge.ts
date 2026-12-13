import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { db } from '../db/database';
import { ingestNotification, type IncomingNotificationPayload } from './notificationParser';

export interface NotificationCapturePlugin {
  checkPermission(): Promise<{ granted: boolean }>;
  openNotificationSettings(): Promise<void>;
  setAllowedPackages(options: { packages: string[] }): Promise<void>;
  getPendingNotifications(): Promise<{
    notifications: IncomingNotificationPayload[];
  }>;
  addListener(
    eventName: 'notificationReceived',
    listenerFunc: (payload: IncomingNotificationPayload) => void,
  ): Promise<PluginListenerHandle>;
}

const NotificationCapture = registerPlugin<NotificationCapturePlugin>('NotificationCapture');

export function isAndroidNative(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function checkAndroidNotificationPermission(): Promise<{
  isNative: boolean;
  granted: boolean;
}> {
  if (!isAndroidNative()) {
    return { isNative: false, granted: false };
  }
  try {
    const res = await NotificationCapture.checkPermission();
    return { isNative: true, granted: Boolean(res.granted) };
  } catch {
    return { isNative: true, granted: false };
  }
}

export async function openAndroidNotificationSettings(): Promise<void> {
  if (!isAndroidNative()) return;
  await NotificationCapture.openNotificationSettings();
}

export async function syncAllowedPackagesToNative(): Promise<void> {
  if (!isAndroidNative()) return;
  const rules = await db.notificationRules.toArray();
  const packages = rules.filter((r) => r.enabled).map((r) => r.packageName);
  try {
    await NotificationCapture.setAllowedPackages({ packages });
  } catch {
    // Plugin may not be registered in browser preview
  }
}

export async function flushPendingNativeNotifications(): Promise<number> {
  if (!isAndroidNative()) return 0;
  try {
    const res = await NotificationCapture.getPendingNotifications();
    let count = 0;
    for (const item of res.notifications ?? []) {
      await ingestNotification(item);
      count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}

export async function startNativeNotificationListener(
  onCaptured?: (count: number) => void,
): Promise<() => void> {
  if (!isAndroidNative()) {
    return () => {};
  }

  await syncAllowedPackagesToNative();
  const flushed = await flushPendingNativeNotifications();
  if (flushed > 0 && onCaptured) onCaptured(flushed);

  const handle = await NotificationCapture.addListener(
    'notificationReceived',
    async (payload) => {
      await ingestNotification(payload);
      if (onCaptured) onCaptured(1);
    },
  );

  return () => {
    void handle.remove();
  };
}
