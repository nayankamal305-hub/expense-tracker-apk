package com.aryavarta.expensetracker;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/** Reads money-related notifications (Gmail, UPI apps) so bank emails sync with no Google API. */
public class NotifListener extends NotificationListenerService {
    private static final String[] PKGS = {
        "com.google.android.gm",
        "com.google.android.apps.nbu.paisa.user",
        "com.phonepe.app",
        "net.one97.paytm",
        "in.org.npci.upiapp",
        "com.microsoft.office.outlook",
        "com.samsung.android.email.provider",
    };

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            String pkg = sbn.getPackageName();
            boolean ok = false;
            for (String p : PKGS) if (p.equals(pkg)) ok = true;
            if (!ok) return;
            Notification n = sbn.getNotification();
            if (n == null || n.extras == null) return;
            Bundle e = n.extras;
            CharSequence title = e.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence text = e.getCharSequence(Notification.EXTRA_BIG_TEXT);
            if (text == null) text = e.getCharSequence(Notification.EXTRA_TEXT);
            if (text == null) return;
            Queue.add(this, "notif:" + pkg, "", title == null ? "" : title.toString(), text.toString(), sbn.getPostTime());
        } catch (Exception ignored) { }
    }
}
