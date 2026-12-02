package tn.immobilier;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

final class CoverPhoto {
    static final int MAX_BYTES = 2 * 1024 * 1024;
    private static final int MAX_PREVIEW_SIDE = 1200;

    static byte[] read(InputStream input) throws IOException {
        if (input == null) throw new IOException("Impossible de lire la photo.");
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int count; (count = input.read(buffer)) != -1;) {
            if (output.size() + count > MAX_BYTES) {
                throw new IOException("La photo doit faire au maximum 2 Mio.");
            }
            output.write(buffer, 0, count);
        }
        byte[] bytes = output.toByteArray();
        if (bytes.length == 0) throw new IOException("La photo est vide.");
        return bytes;
    }

    static Bitmap preview(byte[] bytes) throws IOException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (!"image/jpeg".equals(options.outMimeType) && !"image/png".equals(options.outMimeType)) {
            throw new IOException("Choisis une photo JPEG ou PNG.");
        }

        int side = Math.max(options.outWidth, options.outHeight);
        if (side <= 0) throw new IOException("Impossible de lire la photo.");
        options.inSampleSize = 1;
        while (side / options.inSampleSize > MAX_PREVIEW_SIDE) {
            options.inSampleSize *= 2;
        }
        options.inJustDecodeBounds = false;
        Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (bitmap == null) throw new IOException("Impossible de lire la photo.");
        return bitmap;
    }

    private CoverPhoto() {}
}
