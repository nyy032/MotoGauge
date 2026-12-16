package com.motogauge.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Zero-permission Android Scoped Storage backup helper:
 * - saveToDownloads: saves UTF-8 JSON visibly to Download/MotoGauge/<filename> via MediaStore.Downloads
 * - pickBackupFile: opens Android SAF picker pre-positioned at Download/MotoGauge via EXTRA_INITIAL_URI
 */
@CapacitorPlugin(name = "BackupFolder")
public class BackupFolderPlugin extends Plugin {

    private static final String SUBFOLDER = "MotoGauge";
    private static final String INITIAL_BACKUP_URI =
            "content://com.android.externalstorage.documents/document/primary%3ADownload%2FMotoGauge";

    @PluginMethod
    public void saveToDownloads(PluginCall call) {
        String filename = call.getString("filename");
        String content = call.getString("content");
        if (filename == null || filename.trim().isEmpty() || content == null) {
            call.reject("filename and content are required");
            return;
        }

        try {
            byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
            String displayPath = "Download/" + SUBFOLDER + "/" + filename;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContext().getContentResolver();
                String relativePath = Environment.DIRECTORY_DOWNLOADS + "/" + SUBFOLDER + "/";

                // Replace any previous MotoGauge-owned copy with the same filename to avoid (1)/(2) duplicates
                String selection = MediaStore.Downloads.DISPLAY_NAME + "=? AND "
                        + MediaStore.Downloads.RELATIVE_PATH + "=?";
                String[] selectionArgs = new String[]{filename, relativePath};
                try {
                    resolver.delete(MediaStore.Downloads.EXTERNAL_CONTENT_URI, selection, selectionArgs);
                } catch (Exception ignored) {
                    // Safe fallback if a non-owned file has the same name; MediaStore auto-uniquifies
                }

                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                values.put(MediaStore.Downloads.MIME_TYPE, "application/json");
                values.put(MediaStore.Downloads.RELATIVE_PATH, relativePath);
                values.put(MediaStore.Downloads.IS_PENDING, 1);

                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    call.reject("Failed to create MediaStore download entry");
                    return;
                }

                try (OutputStream out = resolver.openOutputStream(uri, "w")) {
                    if (out == null) {
                        call.reject("Failed to open output stream for download");
                        return;
                    }
                    out.write(bytes);
                    out.flush();
                }

                ContentValues done = new ContentValues();
                done.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, done, null, null);

                JSObject ret = new JSObject();
                ret.put("displayPath", displayPath);
                ret.put("uri", uri.toString());
                call.resolve(ret);
                return;
            }

            // Legacy Android (< 10) fallback to app-external Downloads/MotoGauge
            File baseDir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            File targetDir = new File(baseDir, SUBFOLDER);
            if (!targetDir.exists()) {
                targetDir.mkdirs();
            }
            File outFile = new File(targetDir, filename);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(bytes);
                fos.flush();
            }
            JSObject ret = new JSObject();
            ret.put("displayPath", outFile.getAbsolutePath());
            ret.put("uri", Uri.fromFile(outFile).toString());
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Failed to save backup to Downloads: " + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void pickBackupFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                "application/json",
                "text/plain",
                "application/octet-stream"
        });
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, Uri.parse(INITIAL_BACKUP_URI));
        }
        startActivityForResult(call, intent, "onBackupFilePicked");
    }

    @ActivityCallback
    private void onBackupFilePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject canceled = new JSObject();
            canceled.put("canceled", true);
            call.resolve(canceled);
            return;
        }

        Uri uri = result.getData().getData();
        if (uri == null) {
            JSObject canceled = new JSObject();
            canceled.put("canceled", true);
            call.resolve(canceled);
            return;
        }

        try {
            ContentResolver resolver = getContext().getContentResolver();
            String filename = queryDisplayName(resolver, uri);
            String content;
            try (InputStream in = resolver.openInputStream(uri);
                 ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                if (in == null) {
                    call.reject("Unable to read selected backup file");
                    return;
                }
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                }
                content = baos.toString(StandardCharsets.UTF_8.name());
            }

            JSObject ret = new JSObject();
            ret.put("canceled", false);
            ret.put("filename", filename);
            ret.put("content", content);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Failed to read backup file: " + ex.getMessage(), ex);
        }
    }

    private String queryDisplayName(ContentResolver resolver, Uri uri) {
        try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    return cursor.getString(idx);
                }
            }
        } catch (Exception ignored) {
            // Fall through to default name
        }
        return "backup.json";
    }
}
