package com.aryavarta.expensetracker;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;

/** Tiny persistent queue of incoming SMS / notifications, drained by the web layer. */
public class Queue {
    /** Set by the plugin while the app is open: tells the web layer a new SMS / notification just arrived. */
    public static volatile Runnable onAdd;
    private static final String PREFS = "et_queue";
    private static final String KEY = "items";

    public static synchronized void add(Context c, String source, String sender, String title, String body, long ts) {
        try {
            SharedPreferences sp = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONArray arr = new JSONArray(sp.getString(KEY, "[]"));
            JSONObject o = new JSONObject();
            o.put("source", source);
            o.put("sender", sender == null ? "" : sender);
            o.put("title", title == null ? "" : title);
            o.put("body", body == null ? "" : body);
            o.put("ts", ts);
            arr.put(o);
            JSONArray out = new JSONArray();
            int start = Math.max(0, arr.length() - 200);
            for (int i = start; i < arr.length(); i++) out.put(arr.get(i));
            sp.edit().putString(KEY, out.toString()).apply();
            Runnable r = onAdd; if (r != null) { try { r.run(); } catch (Exception ignored2) { } }
        } catch (Exception ignored) { }
    }

    public static synchronized JSONArray drain(Context c) {
        try {
            SharedPreferences sp = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONArray arr = new JSONArray(sp.getString(KEY, "[]"));
            sp.edit().putString(KEY, "[]").apply();
            return arr;
        } catch (Exception e) {
            return new JSONArray();
        }
    }
}
