package com.nexofinancas.app;

import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final String PREFS_APP = "nexo_app_meta";
    private static final String KEY_LAST_VERSION = "last_version_code";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NotificationCapturePlugin.class);
        registerPlugin(ShareIntentPlugin.class);
        registerPlugin(SystemThemePlugin.class);
        registerPlugin(QrScannerPlugin.class);
        super.onCreate(savedInstanceState);

        clearWebViewCacheOnUpgrade();
        QrScannerPlugin.ensureModuleInstalled(this);

        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);

        SharedPreferences prefs = getSharedPreferences(PREFS_APP, MODE_PRIVATE);
        boolean isDark = prefs.getBoolean(SystemThemePlugin.KEY_IS_DARK, false);
        SystemThemePlugin.applySystemBars(this, isDark);

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }

        ShareIntentPlugin.handleIncomingIntent(this, getIntent());
    }

    private void clearWebViewCacheOnUpgrade() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            long currentCode = pi.getLongVersionCode();
            SharedPreferences prefs = getSharedPreferences(PREFS_APP, MODE_PRIVATE);
            long lastCode = prefs.getLong(KEY_LAST_VERSION, -1L);
            if (lastCode != currentCode) {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null) {
                    webView.clearCache(true);
                }
                prefs.edit().putLong(KEY_LAST_VERSION, currentCode).apply();
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        ShareIntentPlugin.handleIncomingIntent(this, intent);
    }
}
