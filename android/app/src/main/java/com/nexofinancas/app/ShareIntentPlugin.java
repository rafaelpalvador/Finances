package com.nexofinancas.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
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
 * 1. Receber imagens e PDFs compartilhados via "Compartilhar -> Nexo Finanças" (Galeria, Gmail, WhatsApp, Arquivos)
 * 2. Abrir o Photo Picker / Galeria nativo do Android (sem forçar câmera)
 * 3. Abrir o seletor nativo de PDFs do Android (ACTION_OPEN_DOCUMENT -> application/pdf)
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {

    private static final int MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB
    private static final List<JSObject> pendingFiles = Collections.synchronizedList(new ArrayList<>());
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

    @SuppressWarnings("deprecation")
    public static void handleIncomingIntent(Context context, Intent intent) {
        if (intent == null || context == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (type == null) return;

        boolean isImage = type.startsWith("image/");
        boolean isPdf = "application/pdf".equalsIgnoreCase(type);
        if (!isImage && !isPdf) return;

        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri uri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) uris.add(uri);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }

        for (Uri uri : uris) {
            JSObject encoded = isPdf
                ? encodePdfUriToJsObject(context, uri)
                : encodeImageUriToJsObject(context, uri);
            if (encoded != null) {
                pendingFiles.add(encoded);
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
        synchronized (pendingFiles) {
            for (JSObject item : pendingFiles) {
                arr.put(item);
            }
            pendingFiles.clear();
        }
        JSObject ret = new JSObject();
        ret.put("images", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void pickFromGallery(PluginCall call) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
            intent.setType("image/*");
        } else {
            intent = new Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
            intent.setType("image/*");
        }

        try {
            startActivityForResult(call, intent, "onGalleryPicked");
        } catch (Exception firstErr) {
            try {
                Intent fallback = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                fallback.addCategory(Intent.CATEGORY_OPENABLE);
                fallback.setType("image/*");
                startActivityForResult(call, fallback, "onGalleryPicked");
            } catch (Exception e) {
                call.reject("Não foi possível abrir a galeria: " + e.getMessage());
            }
        }
    }

    @PluginMethod
    public void pickPdfFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/pdf");
        try {
            startActivityForResult(call, intent, "onPdfPicked");
        } catch (Exception e) {
            call.reject("Não foi possível abrir o seletor de PDF: " + e.getMessage());
        }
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

        Uri uri = extractFirstUri(result.getData());
        if (uri == null) {
            call.reject("Nenhuma imagem retornada pela galeria.");
            return;
        }

        JSObject encoded = encodeImageUriToJsObject(getContext(), uri);
        if (encoded == null) {
            call.reject("Não foi possível decodificar a imagem selecionada da galeria.");
            return;
        }
        call.resolve(encoded);
    }

    @ActivityCallback
    private void onPdfPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }

        Uri uri = extractFirstUri(result.getData());
        if (uri == null) {
            call.reject("Nenhum arquivo PDF selecionado.");
            return;
        }

        JSObject encoded = encodePdfUriToJsObject(getContext(), uri);
        if (encoded == null) {
            call.reject("Não foi possível ler o PDF (verifique se tem menos de 15 MB).");
            return;
        }
        call.resolve(encoded);
    }

    private static Uri extractFirstUri(Intent data) {
        Uri uri = data.getData();
        if (uri == null && data.getClipData() != null && data.getClipData().getItemCount() > 0) {
            uri = data.getClipData().getItemAt(0).getUri();
        }
        return uri;
    }

    private static String resolveFileName(Context context, Uri uri, String fallbackName) {
        try (Cursor cursor = context.getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) {
                        return name.trim();
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return fallbackName;
    }

    private static JSObject encodePdfUriToJsObject(Context context, Uri uri) {
        try (InputStream is = context.getContentResolver().openInputStream(uri)) {
            if (is == null) return null;
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            int read;
            int total = 0;
            while ((read = is.read(buffer)) != -1) {
                total += read;
                if (total > MAX_PDF_BYTES) {
                    return null;
                }
                baos.write(buffer, 0, read);
            }
            byte[] bytes = baos.toByteArray();
            if (bytes.length == 0) return null;

            String base64 = Base64.encodeToString(bytes, Base64.NO_WRAP);
            String fileName = resolveFileName(context, uri, "fatura.pdf");

            JSObject obj = new JSObject();
            obj.put("dataUrl", "data:application/pdf;base64," + base64);
            obj.put("mimeType", "application/pdf");
            obj.put("fileName", fileName);
            obj.put("cancelled", false);
            return obj;
        } catch (Exception e) {
            return null;
        }
    }

    private static JSObject encodeImageUriToJsObject(Context context, Uri uri) {
        try {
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
            while (w > 0 && h > 0 && (w / sampleSize > maxDim || h / sampleSize > maxDim)) {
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
            String fileName = resolveFileName(context, uri, "fatura.jpg");

            JSObject obj = new JSObject();
            obj.put("dataUrl", "data:image/jpeg;base64," + base64);
            obj.put("mimeType", "image/jpeg");
            obj.put("fileName", fileName);
            obj.put("cancelled", false);
            return obj;
        } catch (Exception e) {
            return null;
        }
    }
}
