package tn.immobilier;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

final class Api {
    private static final String ORIGIN = "http://10.0.2.2:3000";
    private static final String BASE = ORIGIN + "/v1";

    static final class HttpError extends IOException {
        private static final long serialVersionUID = 1L;
        final int status;

        HttpError(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    static final class Result {
        final JSONObject body;
        final String etag;

        Result(JSONObject body, String etag) {
            this.body = body;
            this.etag = etag;
        }
    }

    Result call(String method, String path, JSONObject body, String etag) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(BASE + path).openConnection();
        connection.setRequestMethod(method);
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(8000);
        connection.setReadTimeout(8000);
        connection.setRequestProperty("Accept", "application/json");
        if (path.startsWith("/me/")) {
            connection.setRequestProperty("Authorization", "Bearer dev-particulier");
        }
        if (etag != null) {
            connection.setRequestProperty("If-Match", etag);
        }

        try {
            if (body != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
            }

            int status = connection.getResponseCode();
            boolean success = status >= 200 && status < 300;
            try (InputStream input = success ? connection.getInputStream() : connection.getErrorStream()) {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                if (input != null) {
                    byte[] buffer = new byte[4096];
                    for (int count; (count = input.read(buffer)) != -1;) {
                        bytes.write(buffer, 0, count);
                    }
                }
                String raw = new String(bytes.toByteArray(), StandardCharsets.UTF_8);
                JSONObject json = raw.isEmpty() ? new JSONObject() : new JSONObject(raw);
                if (!success) {
                    JSONObject error = json.optJSONObject("error");
                    throw new HttpError(status, errorMessage(error, status, connection.getHeaderField("Retry-After")));
                }
                return new Result(json, connection.getHeaderField("ETag"));
            }
        } finally {
            connection.disconnect();
        }
    }

    byte[] photo(String path) throws IOException {
        if (!path.matches("/v1/(?:me/)?listings/[a-zA-Z0-9_-]+/photo")) {
            throw new IOException("Adresse de photo invalide.");
        }
        HttpURLConnection connection = (HttpURLConnection) new URL(ORIGIN + path).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(8000);
        connection.setReadTimeout(8000);
        connection.setRequestProperty("Accept", "image/jpeg, image/png");
        if (path.startsWith("/v1/me/")) {
            connection.setRequestProperty("Authorization", "Bearer dev-particulier");
        }

        try {
            int status = connection.getResponseCode();
            if (status != 200) throw new IOException("Photo indisponible.");
            if (connection.getContentLength() > CoverPhoto.MAX_BYTES) {
                throw new IOException("Photo trop volumineuse.");
            }
            try (InputStream input = connection.getInputStream()) {
                return CoverPhoto.read(input);
            }
        } finally {
            connection.disconnect();
        }
    }

    private String errorMessage(JSONObject error, int status, String retryAfter) {
        String code = error == null ? "" : error.optString("code");
        switch (code) {
            case "SMS_CODE_INVALID": return "Code incorrect. Vérifie la saisie.";
            case "SMS_CODE_EXPIRED": return "Ce code a expiré. Demande un nouveau code.";
            case "SMS_CODE_USED":
            case "CHALLENGE_SUPERSEDED": return "Ce code est inutilisable. Demande un nouveau code.";
            case "SMS_ATTEMPTS_EXHAUSTED": return "Nombre d’essais atteint. Demande un nouveau code.";
            case "SMS_RATE_LIMIT":
                return retryAfter == null ? "Patiente avant de demander un autre code."
                    : "Attends " + retryAfter + " secondes avant de demander un autre code.";
            case "STALE_VERSION": return "Le brouillon a changé. Reprends-le depuis la recherche.";
            default:
                String message = error == null ? "" : error.optString("message");
                return message.isEmpty() ? "Erreur HTTP " + status : message;
        }
    }
}
