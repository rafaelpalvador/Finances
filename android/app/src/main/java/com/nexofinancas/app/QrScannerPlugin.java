package com.nexofinancas.app;

import android.app.Activity;
import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.common.moduleinstall.ModuleInstall;
import com.google.android.gms.common.moduleinstall.ModuleInstallClient;
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanner;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;

/**
 * Native Android QR Code scanner backed by Google Play Services ML Kit Code Scanner
 * with auto-zoom for dense thermal-receipt QR codes (Portugal AT, Brazil NFC-e/SAT/PIX, SEPA).
 */
@CapacitorPlugin(name = "QrScanner")
public class QrScannerPlugin extends Plugin {

    private static GmsBarcodeScanner createScanner(Context context) {
        GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .enableAutoZoom()
            .build();
        return GmsBarcodeScanning.getClient(context, options);
    }

    /**
     * Proactively requests Google Play Services to download the barcode_ui module
     * so sideloaded (Obtainium) installs have the native scanner ready on first tap.
     */
    public static void ensureModuleInstalled(Context context) {
        if (context == null) return;
        try {
            GmsBarcodeScanner scanner = createScanner(context.getApplicationContext());
            ModuleInstallClient moduleInstall = ModuleInstall.getClient(context.getApplicationContext());
            ModuleInstallRequest request = ModuleInstallRequest.newBuilder()
                .addApi(scanner)
                .build();
            moduleInstall.installModules(request);
        } catch (Exception ignored) {
            // Device without Play Services will seamlessly fall back to WebView / photo QR decoder
        }
    }

    @PluginMethod
    public void scanQr(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            JSObject out = new JSObject();
            out.put("fallbackToWeb", true);
            out.put("error", "Activity indisponível.");
            call.resolve(out);
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                GmsBarcodeScanner scanner = createScanner(activity);
                scanner.startScan()
                    .addOnSuccessListener(barcode -> {
                        String rawValue = barcode != null ? barcode.getRawValue() : null;
                        JSObject out = new JSObject();
                        if (rawValue != null && !rawValue.trim().isEmpty()) {
                            out.put("rawValue", rawValue.trim());
                        } else {
                            out.put("cancelled", true);
                        }
                        call.resolve(out);
                    })
                    .addOnCanceledListener(() -> {
                        JSObject out = new JSObject();
                        out.put("cancelled", true);
                        call.resolve(out);
                    })
                    .addOnFailureListener(e -> {
                        // Trigger background install in case Play Services hasn't cached barcode_ui yet
                        ensureModuleInstalled(activity);
                        JSObject out = new JSObject();
                        out.put("fallbackToWeb", true);
                        out.put("error", e.getMessage() != null ? e.getMessage() : "Scanner nativo indisponível.");
                        call.resolve(out);
                    });
            } catch (Exception e) {
                JSObject out = new JSObject();
                out.put("fallbackToWeb", true);
                out.put("error", e.getMessage() != null ? e.getMessage() : "Falha ao abrir scanner nativo.");
                call.resolve(out);
            }
        });
    }
}
