package com.nexofinancas.app;

import android.app.Notification;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Serviço nativo Android que escuta notificações apenas dos apps bancários
 * autorizados na allow-list do Nexo Finanças. Nenhuma credencial bancária é
 * solicitada ou enviada para servidores externos.
 */
public class PurchaseNotificationListener extends NotificationListenerService {

    public static final String PREFS_NAME = "nexo_notification_prefs";
    public static final String KEY_ALLOWED_PACKAGES = "allowed_packages";
    public static final String KEY_ALLOWLIST_CONFIGURED = "allowlist_configured";
    public static final String KEY_PENDING_QUEUE = "pending_notifications";
    public static final String ACTION_NOTIFICATION_CAPTURED = "com.nexofinancas.app.NOTIFICATION_CAPTURED";

    private static final Object QUEUE_LOCK = new Object();

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null || sbn.getNotification() == null) return;

        String packageName = sbn.getPackageName();
        if (packageName == null || !isPackageAllowed(packageName)) {
            return;
        }

        Bundle extras = sbn.getNotification().extras;
        if (extras == null) return;

        CharSequence titleSeq = extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence textSeq = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        if (textSeq == null || textSeq.length() == 0) {
            textSeq = extras.getCharSequence(Notification.EXTRA_TEXT);
        }

        String title = titleSeq != null ? titleSeq.toString().trim() : "";
        String text = textSeq != null ? textSeq.toString().trim() : "";
        if (text.isEmpty()) return;

        String appName = resolveAppLabel(packageName);
        String receivedAt = toIsoUtc(sbn.getPostTime());
        String eventId = UUID.randomUUID().toString();

        try {
            JSONObject payload = new JSONObject();
            payload.put("eventId", eventId);
            payload.put("packageName", packageName);
            payload.put("appName", appName);
            payload.put("title", title);
            payload.put("text", text);
            payload.put("receivedAt", receivedAt);

            enqueueNotification(this, payload);

            Intent broadcast = new Intent(ACTION_NOTIFICATION_CAPTURED);
            broadcast.setPackage(getPackageName());
            broadcast.putExtra("payload", payload.toString());
            sendBroadcast(broadcast);
        } catch (Exception ignored) {
            // Falha isolada de serialização nunca interrompe o listener
        }
    }

    private boolean isPackageAllowed(String pkg) {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean configured = prefs.getBoolean(KEY_ALLOWLIST_CONFIGURED, false);
        Set<String> allowed = prefs.getStringSet(KEY_ALLOWED_PACKAGES, null);

        if (configured) {
            // Respeita explicitamente inclusive uma lista intencionalmente vazia (todos os bancos desligados)
            return allowed != null && allowed.contains(pkg);
        }

        if (allowed == null || allowed.isEmpty()) {
            // Allow-list padrão apenas antes da primeira sincronização com o app
            Set<String> defaults = new HashSet<>();
            defaults.add("com.revolut.revolut");
            defaults.add("com.transferwise.android");
            defaults.add("com.google.android.apps.walletnfcrel");
            defaults.add("de.number26.android");
            defaults.add("pt.sibs.android.mbway");
            defaults.add("pt.millenniumbcp.mbcp");
            defaults.add("pt.activobank.mobile");
            defaults.add("pl.pkobp.iko");
            defaults.add("pl.mbank");
            defaults.add("pl.ing.mojeing");
            defaults.add("com.nu.production");
            defaults.add("com.itau");
            defaults.add("br.com.intermedium");
            return defaults.contains(pkg);
        }
        return allowed.contains(pkg);
    }

    public static void enqueueNotification(Context context, JSONObject payload) {
        synchronized (QUEUE_LOCK) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String existing = prefs.getString(KEY_PENDING_QUEUE, "[]");
            try {
                JSONArray queue = new JSONArray(existing);
                queue.put(payload);
                // Mantém até 200 notificações em buffer offline
                while (queue.length() > 200) {
                    queue.remove(0);
                }
                prefs.edit().putString(KEY_PENDING_QUEUE, queue.toString()).apply();
            } catch (Exception ignored) {
            }
        }
    }

    public static JSONArray peekPendingNotifications(Context context) {
        synchronized (QUEUE_LOCK) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(KEY_PENDING_QUEUE, "[]");
            try {
                return new JSONArray(raw);
            } catch (Exception e) {
                return new JSONArray();
            }
        }
    }

    public static void ackPendingNotifications(Context context, Set<String> ackedIds) {
        if (ackedIds == null || ackedIds.isEmpty()) return;
        synchronized (QUEUE_LOCK) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(KEY_PENDING_QUEUE, "[]");
            try {
                JSONArray current = new JSONArray(raw);
                JSONArray remaining = new JSONArray();
                for (int i = 0; i < current.length(); i++) {
                    JSONObject item = current.optJSONObject(i);
                    if (item == null) continue;
                    String id = item.optString("eventId", "");
                    if (id.isEmpty() || !ackedIds.contains(id)) {
                        remaining.put(item);
                    }
                }
                prefs.edit().putString(KEY_PENDING_QUEUE, remaining.toString()).apply();
            } catch (Exception ignored) {
            }
        }
    }

    private String resolveAppLabel(String packageName) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(packageName, 0);
            CharSequence label = pm.getApplicationLabel(ai);
            return label != null ? label.toString() : packageName;
        } catch (Exception e) {
            return packageName;
        }
    }

    private String toIsoUtc(long epochMs) {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date(epochMs > 0 ? epochMs : System.currentTimeMillis()));
    }
}
