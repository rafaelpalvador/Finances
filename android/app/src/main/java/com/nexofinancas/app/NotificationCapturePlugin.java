package com.nexofinancas.app;

import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;
import android.text.TextUtils;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "NotificationCapture")
public class NotificationCapturePlugin extends Plugin {

    private BroadcastReceiver receiver;

    @Override
    public void load() {
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null) return;
                String raw = intent.getStringExtra("payload");
                if (raw == null) return;
                try {
                    JSObject obj = new JSObject(raw);
                    notifyListeners("notificationReceived", obj);
                } catch (Exception ignored) {
                }
            }
        };

        IntentFilter filter = new IntentFilter(PurchaseNotificationListener.ACTION_NOTIFICATION_CAPTURED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getContext().registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            getContext().registerReceiver(receiver, filter);
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (receiver != null) {
            try {
                getContext().unregisterReceiver(receiver);
            } catch (Exception ignored) {
            }
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void checkPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isNotificationServiceEnabled());
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void setAllowedPackages(PluginCall call) {
        JSArray arr = call.getArray("packages");
        Set<String> set = new HashSet<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                String pkg = arr.optString(i, "");
                if (!pkg.isEmpty()) set.add(pkg);
            }
        }
        SharedPreferences prefs = getContext().getSharedPreferences(
            PurchaseNotificationListener.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        prefs.edit().putStringSet(PurchaseNotificationListener.KEY_ALLOWED_PACKAGES, set).apply();
        call.resolve();
    }

    @PluginMethod
    public void getPendingNotifications(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(
            PurchaseNotificationListener.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        String rawQueue = prefs.getString(PurchaseNotificationListener.KEY_PENDING_QUEUE, "[]");
        JSArray out = new JSArray();
        try {
            JSONArray arr = new JSONArray(rawQueue);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item != null) {
                    out.put(JSObject.fromJSONObject(item));
                }
            }
            // Limpa a fila após entrega ao IndexedDB do app
            prefs.edit().putString(PurchaseNotificationListener.KEY_PENDING_QUEUE, "[]").apply();
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("notifications", out);
        call.resolve(ret);
    }

    private boolean isNotificationServiceEnabled() {
        String pkgName = getContext().getPackageName();
        String flat = Settings.Secure.getString(
            getContext().getContentResolver(),
            "enabled_notification_listeners"
        );
        if (!TextUtils.isEmpty(flat)) {
            String[] names = flat.split(":");
            for (String name : names) {
                ComponentName cn = ComponentName.unflattenFromString(name);
                if (cn != null && TextUtils.equals(pkgName, cn.getPackageName())) {
                    return true;
                }
            }
        }
        return false;
    }
}
