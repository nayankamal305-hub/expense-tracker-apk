package com.aryavarta.expensetracker;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SmsInboxPlugin.class);
        super.onCreate(savedInstanceState);
        takeSharedText(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        takeSharedText(intent);
    }

    /** Text the user selected in Gmail (long-press > Expense Tracker) or shared to the app: queued as a full email. */
    private void takeSharedText(Intent intent) {
        try {
            if (intent == null || intent.getBooleanExtra("et_taken", false)) return;
            String a = intent.getAction();
            CharSequence t = null;
            if (Intent.ACTION_PROCESS_TEXT.equals(a)) t = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
            else if (Intent.ACTION_SEND.equals(a)) t = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (t != null && t.length() > 0) {
                Queue.add(this, "share:manual", "Shared text", "", t.toString(), System.currentTimeMillis());
                intent.putExtra("et_taken", true);
            }
        } catch (Exception ignored) { }
    }
}
