package dev.jobsearch.phone;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.format.DateUtils;
import android.view.View;
import android.widget.RemoteViews;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The home screen widget: what needs the person, and how many were sent. It shows what the app
 * last fetched and only opens the app: nothing is sent from the home screen, where a tap is easily
 * an accident and the documents cannot be seen.
 */
public final class Widget extends AppWidgetProvider {
    private static final int[] ROWS = {R.id.row0, R.id.row1, R.id.row2, R.id.row3, R.id.row4, R.id.row5};
    /** The height in dp the title, the last line and the edges take, and what one row takes. */
    private static final int FRAME_DP = 84;
    private static final int ROW_DP = 24;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) draw(context, manager, id);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        draw(context, manager, id);
    }

    /** Redraws every widget with what the app knows now. */
    static void redraw(Context context) {
        AppWidgetManager m = AppWidgetManager.getInstance(context);
        for (int id : m.getAppWidgetIds(new ComponentName(context, Widget.class))) draw(context, m, id);
    }

    /** Asks the home screen to add the widget. False when this home screen cannot be asked. */
    static boolean add(Context context) {
        AppWidgetManager m = AppWidgetManager.getInstance(context);
        return m.isRequestPinAppWidgetSupported() && m.requestPinAppWidget(new ComponentName(context, Widget.class), null, null);
    }

    private static void draw(Context context, AppWidgetManager manager, int id) {
        int high = manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 120);
        int room = Math.max(1, Math.min(ROWS.length, (high - FRAME_DP) / ROW_DP));
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget);
        v.setOnClickPendingIntent(R.id.widget, open(context, "needs"));
        v.setOnClickPendingIntent(R.id.foot, open(context, "sent"));
        List<String> lines = new ArrayList<>();
        String title;
        String foot = "";
        try {
            JSONObject all = new Sync(context).all();
            JSONObject state = all.optJSONObject("state");
            if (!all.getBoolean("paired")) {
                title = "Job Search";
                lines.add("Tap to connect to your laptop");
            } else if (state == null) {
                title = "Job Search";
                lines.add("Waiting for your laptop");
            } else {
                lines = lines(state, all.getJSONObject("taps"));
                title = lines.isEmpty() ? "Nothing needs you" : lines.size() == 1 ? "1 thing needs you" : lines.size() + " things need you";
                JSONObject t = state.getJSONObject("totals");
                long at = state.getLong("at");
                foot = t.getInt("applied") + " sent, " + t.getInt("appliedToday") + " on " + DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_DATE | DateUtils.FORMAT_ABBREV_MONTH | DateUtils.FORMAT_NO_YEAR)
                    + ". As of " + DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_TIME);
            }
        } catch (JSONException | RuntimeException e) {
            title = "Job Search";
            lines = Collections.singletonList("Tap to open");
        }
        v.setTextViewText(R.id.title, title);
        v.setTextViewText(R.id.foot, foot);
        for (int i = 0; i < ROWS.length; i++) {
            boolean on = i < room && i < lines.size();
            v.setViewVisibility(ROWS[i], on ? View.VISIBLE : View.GONE);
            // The last row says how many did not fit.
            if (on) v.setTextViewText(ROWS[i], i == room - 1 && lines.size() > room && room > 1 ? "and " + (lines.size() - i) + " more" : lines.get(i));
        }
        manager.updateAppWidget(id, v);
    }

    /** One line for each thing that waits. What the person already tapped on is left out. */
    static List<String> lines(JSONObject state, JSONObject taps) throws JSONException {
        Set<String> tapped = new HashSet<>();
        JSONArray names = taps.names();
        for (int i = 0; names != null && i < names.length(); i++) {
            JSONObject t = taps.getJSONObject(names.getString(i));
            JSONObject done = t.optJSONObject("done");
            boolean waits = done == null || done.optBoolean("working");
            // Answered well, and the picture is older than the answer.
            if (waits || (done.optBoolean("ok") && state.getLong("at") < done.optLong("at"))) tapped.add(t.getString("id"));
        }
        List<String> out = new ArrayList<>();
        JSONObject needs = state.getJSONObject("needs");
        for (String kind : new String[] {"oscar", "questions", "waiting", "unconfirmed", "mail"}) {
            JSONArray a = needs.optJSONArray(kind);
            for (int i = 0; a != null && i < a.length(); i++) {
                JSONObject x = a.getJSONObject(i);
                if (!tapped.contains(x.getString("id"))) out.add(line(kind, x));
            }
        }
        return out;
    }

    private static String line(String kind, JSONObject x) {
        String who = x.optString("company");
        switch (kind) {
            case "oscar":
                return who + (x.isNull("deadline") ? ": ready to look at" : ": due " + day(x.optString("deadline")));
            case "questions":
                return who + ": has a question";
            case "waiting":
                return who + ": needs you at the laptop";
            case "unconfirmed":
                return who + ": was it sent?";
            default:
                return "Email to sort: " + x.optString("subject");
        }
    }

    private static String day(String date) {
        try {
            return LocalDate.parse(date.substring(0, Math.min(10, date.length()))).format(DateTimeFormatter.ofPattern("MMM d", Locale.getDefault()));
        } catch (DateTimeParseException e) {
            return date;
        }
    }

    private static PendingIntent open(Context context, String screen) {
        Intent i = new Intent(context, MainActivity.class).setAction("open." + screen).putExtra("screen", screen);
        return PendingIntent.getActivity(context, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
