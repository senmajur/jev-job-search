package dev.jobsearch.phone;

import android.os.Build;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The mailbox both sides use. Blocking: never called on the main thread. */
final class Mail {
    private final String url;
    private final String key;
    private final Box box;

    private Mail(String url, String key, Box box) {
        this.url = url;
        this.key = key;
        this.box = box;
    }

    /** Reads a scanned or pasted code. Throws when it is not one. */
    static Mail from(String code) throws IOException {
        try {
            String t = code.trim();
            if (!t.startsWith(Box.SCHEME + ":")) throw new IOException("That is not the code from Job Search on your laptop.");
            JSONObject o = new JSONObject(new String(Base64.getUrlDecoder().decode(t.substring(Box.SCHEME.length() + 1)), StandardCharsets.UTF_8));
            String u = o.getString("u");
            if (!u.startsWith("https://") && !BuildConfig.DEBUG) throw new IOException("That code points to a place that is not secure.");
            return new Mail(u, o.getString("k"), new Box(Base64.getUrlDecoder().decode(o.getString("s"))));
        } catch (JSONException | GeneralSecurityException | IllegalArgumentException e) {
            throw new IOException("That code is incomplete. Scan it again.", e);
        }
    }

    private String call(String fn, JSONObject args) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url + "/rest/v1/rpc/" + fn).openConnection();
        try {
            args.put("p_box", box.name);
            c.setConnectTimeout(15_000);
            c.setReadTimeout(30_000);
            c.setInstanceFollowRedirects(false);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("content-type", "application/json");
            c.setRequestProperty("apikey", key);
            try (OutputStream out = c.getOutputStream()) {
                out.write(args.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = c.getResponseCode();
            if (status < 200 || status > 299) throw new IOException("The mailbox answered " + status + ".");
            try (InputStream in = c.getInputStream(); ByteArrayOutputStream all = new ByteArrayOutputStream()) {
                byte[] part = new byte[16_384];
                for (int n; (n = in.read(part)) > 0; ) all.write(part, 0, n);
                return new String(all.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (JSONException e) {
            throw new IOException(e);
        } finally {
            c.disconnect();
        }
    }

    private static JSONObject args(String... kv) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i < kv.length; i += 2) o.put(kv[i], kv[i + 1]);
        } catch (JSONException e) {
            throw new IllegalArgumentException(e);
        }
        return o;
    }

    void put(String slot, String letter) throws IOException {
        try {
            call("relay_put", args("p_slot", slot, "p_body", box.seal(slot, letter)));
        } catch (GeneralSecurityException e) {
            throw new IOException(e);
        }
    }

    /** True when the letter was still there. */
    boolean drop(String slot) throws IOException {
        return call("relay_drop", args("p_slot", slot)).trim().equals("true");
    }

    /** The laptop's letters under a prefix. One that the laptop did not write is left out. */
    Map<String, String> list(String prefix) throws IOException {
        Map<String, String> out = new LinkedHashMap<>();
        try {
            JSONArray a = new JSONArray(call("relay_list", args("p_prefix", prefix)));
            for (int i = 0; i < a.length(); i++) {
                String slot = a.getJSONObject(i).getString("slot");
                try {
                    out.put(slot, box.open(slot, a.getJSONObject(i).getString("body")));
                } catch (GeneralSecurityException ignored) {
                    // not from the laptop
                }
            }
        } catch (JSONException e) {
            throw new IOException("The mailbox gave an answer the app cannot read.", e);
        }
        return out;
    }

    void hello() throws IOException {
        try {
            put("hello", new JSONObject().put("at", System.currentTimeMillis()).put("name", Build.MODEL).toString());
        } catch (JSONException e) {
            throw new IOException(e);
        }
    }
}
