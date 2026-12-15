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
  ackNotifications(options: { ids: string[] }): Promise<void>;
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
    const ackedIds: string[] = [];
    let newCount = 0;

    for (const item of res.notifications ?? []) {
      try {
        const result = await ingestNotification(item);
        if (item.eventId) {
          ackedIds.push(item.eventId);
        }
        if (!result.alreadyProcessed && result.raw.status === 'parsed') {
          newCount += 1;
        }
      } catch {
        // Leave failed item unacknowledged in native queue for retry on next flush
      }
    }

    if (ackedIds.length > 0) {
      try {
        await NotificationCapture.ackNotifications({ ids: ackedIds });
      } catch {
        // Next flush will deduplicate safely via nativeEventId index
      }
    }

    return newCount;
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
      try {
        const result = await ingestNotification(payload);
        if (payload.eventId) {
          await NotificationCapture.ackNotifications({ ids: [payload.eventId] });
        }
        if (!result.alreadyProcessed && result.raw.status === 'parsed' && onCaptured) {
          onCaptured(1);
        }
      } catch {
        // Item remains safely persisted in native queue for next flush
      }
    },
  );

  return () => {
    void handle.remove();
  };
}
