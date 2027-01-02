package dev.jobsearch.phone;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Tells the person about something new that needs them, once, and how a sent application went. */
final class Notices {
    private static final String CHANNEL = "needs";

    private Notices() {}

    /** Compares the picture with what was told before. With `quiet`, as when the app is open, it only remembers. */
    static synchronized void check(Context context, Sync sync, boolean quiet) throws JSONException {
        JSONObject all = sync.all();
        JSONObject state = all.optJSONObject("state");
        if (state == null) return;
        JSONObject told = sync.told();
        JSONObject next = new JSONObject();
        List<String> fresh = new ArrayList<>();
        JSONObject needs = state.getJSONObject("needs");
        String[][] kinds = {{"oscar", " is ready to send"}, {"questions", " has a question for you"}, {"waiting", " needs you on the laptop"}, {"unconfirmed", " was not confirmed"}, {"mail", ""}};
        for (String[] k : kinds) {
            JSONArray list = needs.optJSONArray(k[0]);
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject x = list.getJSONObject(i);
                if (k[0].equals("oscar") && !x.optBoolean("sendable")) continue;
                String id = k[0] + ":" + x.getString("id");
                next.put(id, true);
                if (!told.has(id)) fresh.add(k[0].equals("mail") ? "An email needs sorting: " + x.optString("subject") : x.optString("company") + k[1]);
            }
        }
        JSONObject taps = all.getJSONObject("taps");
        JSONArray names = taps.names();
        for (int i = 0; names != null && i < names.length(); i++) {
            JSONObject t = taps.getJSONObject(names.getString(i));
            JSONObject done = t.optJSONObject("done");
            if (done == null || done.optBoolean("working")) continue;
            String id = "tap:" + names.getString(i);
            next.put(id, true);
            // A small thing that went well needs no notice.
            if (!told.has(id) && (t.optString("do").equals("send") || !done.optBoolean("ok"))) fresh.add(t.optString("label") + ": " + done.optString("say"));
        }
        sync.told(next);
        if (!quiet && !fresh.isEmpty()) show(context, fresh);
    }

    private static void show(Context context, List<String> lines) {
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Needs you", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.InboxStyle style = new Notification.InboxStyle();
        for (String l : lines.subList(0, Math.min(6, lines.size()))) style.addLine(l);
        Notification n = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_note)
            .setColor(context.getColor(R.color.accent))
            .setContentTitle(lines.size() == 1 ? "Job Search" : lines.size() + " things in your job search")
            .setContentText(lines.get(0))
            .setStyle(lines.size() == 1 ? new Notification.BigTextStyle().bigText(lines.get(0)) : style)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build();
        // Without the person's permission Android drops this by itself.
        nm.notify((int) (System.currentTimeMillis() & 0xfffffff), n);
    }
}
