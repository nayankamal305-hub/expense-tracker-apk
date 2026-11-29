package com.aryavarta.expensetracker;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;

/** Catches every incoming SMS, even when the app is closed, and queues it. */
public class SmsReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
        SmsMessage[] msgs = Telephony.Sms.Intents.getMessagesFromIntent(intent);
        if (msgs == null || msgs.length == 0) return;
        StringBuilder sb = new StringBuilder();
        for (SmsMessage m : msgs) sb.append(m.getMessageBody());
        Queue.add(context, "sms", msgs[0].getOriginatingAddress(), "", sb.toString(), System.currentTimeMillis());
    }
}
