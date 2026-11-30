package com.aryavarta.expensetracker;

import android.Manifest;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Data;
import java.util.concurrent.TimeUnit;
import java.io.File;
import java.io.FileOutputStream;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "SmsInbox",
    permissions = {
        @Permission(alias = "sms", strings = { Manifest.permission.READ_SMS, Manifest.permission.RECEIVE_SMS }),
        @Permission(alias = "contacts", strings = { Manifest.permission.READ_CONTACTS })
    }
)
public class SmsInboxPlugin extends Plugin {

    @Override
    public void load() {
        Queue.onAdd = () -> notifyListeners("queued", new JSObject());
    }

    @Override
    protected void handleOnDestroy() {
        Queue.onAdd = null;
    }

    @PluginMethod
    public void getMessages(PluginCall call) {
        // READ_SMS alone is enough to read the inbox (the combined alias also needs RECEIVE_SMS, which some phones grant separately)
        if (androidx.core.content.ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_SMS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            call.reject("NO_PERMISSION");
            return;
        }
        long minDate = call.getLong("minDate", 0L);
        int limit = call.getInt("limit", 300);
        JSArray out = new JSArray();
        Cursor c = null;
        try {
            c = getContext().getContentResolver().query(
                Uri.parse("content://sms/inbox"),
                new String[] { "address", "body", "date" },
                "date > ?",
                new String[] { String.valueOf(minDate) },
                "date DESC");
            int n = 0;
            while (c != null && c.moveToNext() && n < limit) {
                JSObject o = new JSObject();
                o.put("sender", c.getString(0));
                o.put("body", c.getString(1));
                o.put("ts", c.getLong(2));
                out.put(o);
                n++;
            }
        } catch (Exception e) {
            call.reject("READ_FAILED: " + e.getMessage());
            return;
        } finally {
            if (c != null) c.close();
        }
        JSObject res = new JSObject();
        res.put("messages", out);
        call.resolve(res);
    }

    @PluginMethod
    public void getContacts(PluginCall call) {
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            call.reject("NO_PERMISSION");
            return;
        }
        JSArray out = new JSArray();
        Cursor c = null;
        try {
            c = getContext().getContentResolver().query(
                android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[] {
                    android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER },
                null, null,
                android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " COLLATE NOCASE ASC");
            java.util.HashSet<String> seen = new java.util.HashSet<>();
            while (c != null && c.moveToNext() && out.length() < 5000) {
                String name = c.getString(0);
                String num = c.getString(1);
                if (name == null || !seen.add(name.toLowerCase())) continue;
                JSObject o = new JSObject();
                o.put("name", name);
                o.put("phone", num == null ? "" : num);
                out.put(o);
            }
        } catch (Exception e) {
            call.reject("READ_FAILED: " + e.getMessage());
            return;
        } finally {
            if (c != null) c.close();
        }
        JSObject res = new JSObject();
        res.put("contacts", out);
        call.resolve(res);
    }

    @PluginMethod
    public void configureBackground(PluginCall call) {
        try {
            JSONObject cfg = new JSONObject();
            cfg.put("login", call.getString("login", ""));
            cfg.put("enabled", call.getBoolean("enabled", true));
            cfg.put("accounts", new JSONArray(call.getArray("accounts", new JSArray()).toString()));
            cfg.put("senders", new JSONArray(call.getArray("senders", new JSArray()).toString()));
            getContext().getSharedPreferences(BgWorker.PREFS, android.content.Context.MODE_PRIVATE).edit().putString("cfg", cfg.toString()).apply();
            String hm = call.getString("backupTime", "02:00");
            int h = Integer.parseInt(hm.split(":")[0]);
            int m = Integer.parseInt(hm.split(":")[1]);
            java.util.Calendar now = java.util.Calendar.getInstance();
            java.util.Calendar t = java.util.Calendar.getInstance();
            t.set(java.util.Calendar.HOUR_OF_DAY, h); t.set(java.util.Calendar.MINUTE, m); t.set(java.util.Calendar.SECOND, 0);
            if (t.before(now)) t.add(java.util.Calendar.DAY_OF_YEAR, 1);
            long delay = t.getTimeInMillis() - now.getTimeInMillis();
            Constraints net = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
            PeriodicWorkRequest backup = new PeriodicWorkRequest.Builder(BgWorker.class, 24, TimeUnit.HOURS)
                .setInitialDelay(delay, TimeUnit.MILLISECONDS).setConstraints(net)
                .setInputData(new Data.Builder().putString("mode", "backup").build()).build();
            int every = call.getInt("mailEvery", 30);
            PeriodicWorkRequest mail = every <= 0 ? null : new PeriodicWorkRequest.Builder(BgWorker.class, Math.max(15, every), TimeUnit.MINUTES)
                .setConstraints(net).setInputData(new Data.Builder().putString("mode", "mail").build()).build();
            WorkManager wm = WorkManager.getInstance(getContext());
            wm.enqueueUniquePeriodicWork("et_backup", ExistingPeriodicWorkPolicy.UPDATE, backup);
            if (mail != null) wm.enqueueUniquePeriodicWork("et_mail", ExistingPeriodicWorkPolicy.UPDATE, mail); else wm.cancelUniqueWork("et_mail");
            call.resolve();
        } catch (Exception e) { call.reject("CONFIG_FAILED: " + e.getMessage()); }
    }

    @PluginMethod
    public void writeSnapshot(PluginCall call) {
        try {
            String json = call.getString("json", "");
            File f = new File(getContext().getFilesDir(), "snapshot.json");
            File tmp = new File(getContext().getFilesDir(), "snapshot.tmp");
            try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(json.getBytes("UTF-8")); }
            if (!tmp.renameTo(f)) { f.delete(); tmp.renameTo(f); }
            call.resolve();
        } catch (Exception e) { call.reject("WRITE_FAILED: " + e.getMessage()); }
    }

    @PluginMethod
    public void bgStatus(PluginCall call) {
        android.content.SharedPreferences sp = getContext().getSharedPreferences(BgWorker.PREFS, android.content.Context.MODE_PRIVATE);
        JSObject r = new JSObject();
        r.put("backupAt", sp.getLong("backupAt", 0L));
        r.put("mailOkAt", sp.getLong("mailOkAt", 0L));
        r.put("errBackup", sp.getString("err_backup", ""));
        r.put("errMail", sp.getString("err_mail", ""));
        call.resolve(r);
    }

    /** Fresh Gmail access token for an already-authorised account, from Google Play services, with no screen. */
    @PluginMethod
    public void gmailToken(PluginCall call) {
        final String email = call.getString("email", "");
        final String stale = call.getString("stale", "");
        new Thread(() -> {
            try {
                String t = BgWorker.token(getContext(), email, stale);
                JSObject r = new JSObject();
                if (t == null) r.put("needsUser", true); else r.put("token", t);
                call.resolve(r);
            } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
        }).start();
    }

    @PluginMethod
    public void drainQueue(PluginCall call) {
        JSONArray arr = Queue.drain(getContext());
        JSObject res = new JSObject();
        res.put("items", arr);
        call.resolve(res);
    }

    @PluginMethod
    public void notifAccess(PluginCall call) {
        boolean on = NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName());
        JSObject res = new JSObject();
        res.put("enabled", on);
        call.resolve(res);
    }

    @PluginMethod
    public void openNotifSettings(PluginCall call) {
        Intent i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void batteryStatus(PluginCall call) {
        android.os.PowerManager pm = (android.os.PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE);
        JSObject res = new JSObject();
        res.put("unrestricted", pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        call.resolve(res);
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(i); } catch (Exception e) {
            Intent j = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
            j.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(j);
        }
        call.resolve();
    }

    /** Shows Google's one-time consent for this account so later token requests are silent (no more hourly expiry). */
    @PluginMethod
    public void authorizeInteractive(PluginCall call) {
        final String email = call.getString("email", "");
        new Thread(() -> {
            try {
                java.util.List<com.google.android.gms.common.api.Scope> scopes = java.util.Arrays.asList(
                    new com.google.android.gms.common.api.Scope("https://www.googleapis.com/auth/gmail.readonly"),
                    new com.google.android.gms.common.api.Scope("https://www.googleapis.com/auth/drive.appdata"));
                com.google.android.gms.auth.api.identity.AuthorizationRequest.Builder b = com.google.android.gms.auth.api.identity.AuthorizationRequest.builder().setRequestedScopes(scopes);
                if (email != null && !email.isEmpty()) b.setAccount(new android.accounts.Account(email, "com.google"));
                com.google.android.gms.auth.api.identity.AuthorizationResult r = com.google.android.gms.tasks.Tasks.await(
                    com.google.android.gms.auth.api.identity.Identity.getAuthorizationClient(getContext()).authorize(b.build()), 40, TimeUnit.SECONDS);
                if (!r.hasResolution() && r.getAccessToken() != null) {
                    JSObject o = new JSObject(); o.put("token", r.getAccessToken()); call.resolve(o); return;
                }
                if (r.getPendingIntent() == null) { call.reject("NO_RESOLUTION"); return; }
                MainActivity.pendingAuth = call;
                final android.app.PendingIntent pi = r.getPendingIntent();
                getActivity().runOnUiThread(() -> {
                    try { getActivity().startIntentSenderForResult(pi.getIntentSender(), 9301, null, 0, 0, 0); }
                    catch (Exception e) { MainActivity.pendingAuth = null; call.reject(String.valueOf(e.getMessage())); }
                });
            } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
        }).start();
    }
}
