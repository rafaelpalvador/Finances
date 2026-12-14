package com.nexofinancas.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Synchronizes Android system bars (status bar & navigation bar) with Nexo Finanças
 * Light (#F5F5F7) and true-black Dark (#000000) themes, persisting the preference
 * so cold app starts match the active theme immediately.
 */
@CapacitorPlugin(name = "SystemTheme")
public class SystemThemePlugin extends Plugin {

    public static final String PREFS_APP = "nexo_app_meta";
    public static final String KEY_IS_DARK = "is_dark_theme";

    public static void applySystemBars(Activity activity, boolean isDark) {
        if (activity == null) return;
        Window window = activity.getWindow();
        if (window == null) return;
        View decorView = window.getDecorView();
        int bgColor = Color.parseColor(isDark ? "#000000" : "#F5F5F7");
        decorView.setBackgroundColor(bgColor);

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
        if (controller != null) {
            controller.setAppearanceLightStatusBars(!isDark);
            controller.setAppearanceLightNavigationBars(!isDark);
        }
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        final boolean isDark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        SharedPreferences prefs = activity.getSharedPreferences(PREFS_APP, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_IS_DARK, isDark).apply();

        activity.runOnUiThread(() -> {
            applySystemBars(activity, isDark);
            call.resolve();
        });
    }
}
