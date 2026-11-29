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
import org.json.JSONArray;

@CapacitorPlugin(
    name = "SmsInbox",
    permissions = {
        @Permission(alias = "sms", strings = { Manifest.permission.READ_SMS, Manifest.permission.RECEIVE_SMS }),
        @Permission(alias = "contacts", strings = { Manifest.permission.READ_CONTACTS })
    }
)
public class SmsInboxPlugin extends Plugin {

    @PluginMethod
    public void getMessages(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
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
}
