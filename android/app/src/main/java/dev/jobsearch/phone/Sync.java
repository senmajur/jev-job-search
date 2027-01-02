package dev.jobsearch.phone;

import android.content.Context;
import java.io.IOException;
import java.util.Map;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the app knows: the laptop's last picture, and the taps that wait for an answer. Used by the
 * screen and by the background check, so one lock covers both.
 */
final class Sync {
    private static final Object LOCK = new Object();
    private static final long KEEP_MS = 48L * 3600_000;
    private final Store store;

    Sync(Context context) {
        store = new Store(context);
    }

    boolean paired() {
        return store.get("code") != null;
    }

    private Mail mail() throws IOException {
        String code = store.get("code");
        if (code == null) throw new IOException("This phone is not connected to your laptop.");
        return Mail.from(code);
    }

    void pair(String code) throws IOException {
        Mail m = Mail.from(code);
        m.hello();
        synchronized (LOCK) {
            store.clear();
            store.put("code", code.trim());
        }
    }

    void unpair() {
        synchronized (LOCK) {
            store.clear();
        }
    }

    private JSONObject object(String name) {
        try {
            String s = store.get(name);
            return s == null ? new JSONObject() : new JSONObject(s);
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    /** Fetches the picture and the answers to taps. */
    void refresh() throws IOException {
        Mail m = mail();
        String state = m.list("state").get("state");
        Map<String, String> done = m.list("done:");
        m.hello();
        synchronized (LOCK) {
            if (!paired()) return;
            if (state != null) store.put("state", state);
            try {
                JSONObject taps = object("taps");
                for (Map.Entry<String, String> e : done.entrySet()) {
                    JSONObject t = taps.optJSONObject(e.getKey().substring(5));
                    JSONObject d = new JSONObject(e.getValue());
                    if (t != null) t.put("done", d);
                }
                long now = System.currentTimeMillis();
                JSONArray names = taps.names();
                for (int i = 0; names != null && i < names.length(); i++) {
                    if (now - taps.getJSONObject(names.getString(i)).getLong("at") > KEEP_MS) taps.remove(names.getString(i));
                }
                store.put("taps", taps.toString());
            } catch (JSONException e) {
                throw new IOException(e);
            }
        }
        // Dropped only once what they say is kept here.
        for (Map.Entry<String, String> e : done.entrySet()) {
            if (!e.getValue().contains("\"working\":true")) m.drop(e.getKey());
        }
    }

    /** Leaves a tap for the laptop. It is noted here first, so an answer always finds it. */
    void tap(JSONObject tap, String label) throws IOException {
        Mail m = mail();
        String name = UUID.randomUUID().toString();
        try {
            tap.put("at", System.currentTimeMillis());
            synchronized (LOCK) {
                JSONObject taps = object("taps");
                taps.put(name, new JSONObject().put("at", tap.getLong("at")).put("id", tap.getString("id")).put("do", tap.getString("do")).put("label", label));
                store.put("taps", taps.toString());
            }
            m.put("tap:" + name, tap.toString());
        } catch (JSONException e) {
            throw new IOException(e);
        } catch (IOException e) {
            // It may still have arrived. Taken back when possible; if not, it stays noted, so the same thing is not offered twice.
            if (take(m, name)) forget(name);
            throw e;
        }
    }

    private static boolean take(Mail m, String name) {
        try {
            m.drop("tap:" + name);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private void forget(String name) throws IOException {
        synchronized (LOCK) {
            JSONObject taps = object("taps");
            taps.remove(name);
            store.put("taps", taps.toString());
        }
    }

    /** Takes a tap back. False when the laptop already has it. */
    boolean takeBack(String name) throws IOException {
        if (!mail().drop("tap:" + name)) return false;
        forget(name);
        return true;
    }

    /** One document, as the laptop left it: {mark, pdf}. */
    JSONObject paper(String id, String kind) throws IOException {
        String slot = "doc:" + id + ":" + kind;
        String d = mail().list(slot).get(slot);
        if (d == null) throw new IOException("That document is not there any more.");
        try {
            return new JSONObject(d);
        } catch (JSONException e) {
            throw new IOException(e);
        }
    }

    JSONObject all() throws JSONException {
        synchronized (LOCK) {
            JSONObject o = new JSONObject();
            o.put("paired", paired());
            o.put("now", System.currentTimeMillis());
            String s = store.get("state");
            o.put("state", s == null ? JSONObject.NULL : new JSONObject(s));
            o.put("taps", object("taps"));
            return o;
        }
    }

    JSONObject told() {
        return object("told");
    }

    void told(JSONObject told) {
        synchronized (LOCK) {
            if (paired()) store.put("told", told.toString());
        }
    }
}
