package com.nexofinancas.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Plugin Capacitor nativo para:
 * 1. Receber imagens compartilhadas da Galeria/Google Fotos/WhatsApp via "Compartilhar -> Nexo Finanças"
 * 2. Abrir o seletor nativo da Galeria Android (sem forçar câmera)
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {

    private static final List<JSObject> pendingImages = Collections.synchronizedList(new ArrayList<>());
    private static ShareIntentPlugin activeInstance;

    @Override
    public void load() {
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void handleIncomingIntent(Context context, Intent intent) {
        if (intent == null || context == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (type == null || !type.startsWith("image/")) return;

        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) uris.add(uri);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }

        for (Uri uri : uris) {
            JSObject encoded = encodeUriToJsObject(context, uri);
            if (encoded != null) {
                pendingImages.add(encoded);
                ShareIntentPlugin instance = activeInstance;
                if (instance != null) {
                    instance.notifyListeners("sharedImageReceived", encoded);
                }
            }
        }
    }

    @PluginMethod
    public void getPendingSharedImages(PluginCall call) {
        JSArray arr = new JSArray();
        synchronized (pendingImages) {
            for (JSObject img : pendingImages) {
                arr.put(img);
            }
            pendingImages.clear();
        }
        JSObject ret = new JSObject();
        ret.put("images", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void pickFromGallery(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.setType("image/*");
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        startActivityForResult(call, Intent.createChooser(intent, "Escolher foto da Galeria"), "onGalleryPicked");
    }

    @ActivityCallback
    private void onGalleryPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }

        Uri uri = result.getData().getData();
        if (uri == null) {
            call.reject("Nenhuma imagem selecionada.");
            return;
        }

        JSObject encoded = encodeUriToJsObject(getContext(), uri);
        if (encoded == null) {
            call.reject("Não foi possível ler a imagem selecionada da galeria.");
            return;
        }
        call.resolve(encoded);
    }

    private static JSObject encodeUriToJsObject(Context context, Uri uri) {
        try {
            // 1. Ler dimensões primeiro para evitar OutOfMemory em fotos 12MP/50MP
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream is = context.getContentResolver().openInputStream(uri)) {
                if (is == null) return null;
                BitmapFactory.decodeStream(is, null, bounds);
            }

            int maxDim = 1800;
            int sampleSize = 1;
            int w = bounds.outWidth;
            int h = bounds.outHeight;
            while (w / sampleSize > maxDim || h / sampleSize > maxDim) {
                sampleSize *= 2;
            }

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sampleSize;
            Bitmap bitmap;
            try (InputStream is2 = context.getContentResolver().openInputStream(uri)) {
                if (is2 == null) return null;
                bitmap = BitmapFactory.decodeStream(is2, null, opts);
            }
            if (bitmap == null) return null;

            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, 86, baos);
            bitmap.recycle();

            byte[] bytes = baos.toByteArray();
            String base64 = Base64.encodeToString(bytes, Base64.NO_WRAP);

            JSObject obj = new JSObject();
            obj.put("dataUrl", "data:image/jpeg;base64," + base64);
            obj.put("mimeType", "image/jpeg");
            obj.put("cancelled", false);
            return obj;
        } catch (Exception e) {
            return null;
        }
    }
}
