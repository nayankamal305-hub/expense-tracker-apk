package com.aryavarta.expensetracker;

import android.accounts.Account;
import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import androidx.work.Data;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import com.google.android.gms.tasks.Tasks;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/** Daily Drive backup + Gmail bank-email fetch, with no app open. Uses Google Play services for a fresh token. */
public class BgWorker extends Worker {
    public static final String PREFS = "et_bg";

    public BgWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    static String token(Context c, String email, String stale) throws Exception {
        if (stale != null && !stale.isEmpty()) { try { com.google.android.gms.auth.GoogleAuthUtil.clearToken(c, stale); } catch (Exception e) { /* ignore */ } }
        return token(c, email);
    }

    static String token(Context c, String email) throws Exception {
        List<Scope> scopes = Arrays.asList(
            new Scope("https://www.googleapis.com/auth/gmail.readonly"),
            new Scope("https://www.googleapis.com/auth/drive.appdata"));
        AuthorizationRequest req = AuthorizationRequest.builder()
            .setRequestedScopes(scopes)
            .setAccount(new Account(email, "com.google"))
            .build();
        AuthorizationResult r = Tasks.await(Identity.getAuthorizationClient(c).authorize(req), 40, TimeUnit.SECONDS);
        if (r.hasResolution() || r.getAccessToken() == null) return null; // needs the user (screen)
        return r.getAccessToken();
    }

    private static String http(String method, String url, String token, String contentType, byte[] body) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setRequestMethod(method);
        h.setConnectTimeout(20000);
        h.setReadTimeout(60000);
        h.setRequestProperty("Authorization", "Bearer " + token);
        if (contentType != null) h.setRequestProperty("Content-Type", contentType);
        if (body != null) { h.setDoOutput(true); try (OutputStream o = h.getOutputStream()) { o.write(body); } }
        int code = h.getResponseCode();
        InputStream in = code >= 400 ? h.getErrorStream() : h.getInputStream();
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        if (in != null) { byte[] buf = new byte[8192]; int n; while ((n = in.read(buf)) > 0) b.write(buf, 0, n); }
        if (code >= 400) throw new Exception("HTTP " + code + " " + b.toString("UTF-8").substring(0, Math.min(120, b.size())));
        return b.toString("UTF-8");
    }

    @NonNull @Override
    public Result doWork() {
        Context c = getApplicationContext();
        SharedPreferences sp = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String mode = getInputData().getString("mode");
        try {
            JSONObject cfg = new JSONObject(sp.getString("cfg", "{}"));
            if (!cfg.optBoolean("enabled", true) && "backup".equals(mode)) return Result.success();
            if ("backup".equals(mode)) backup(c, sp, cfg); else mail(c, sp, cfg);
        } catch (Exception e) {
            sp.edit().putString("err_" + mode, String.valueOf(e.getMessage())).putLong("errAt_" + mode, System.currentTimeMillis()).apply();
        }
        return Result.success();
    }

    private void backup(Context c, SharedPreferences sp, JSONObject cfg) throws Exception {
        String email = cfg.optString("login", "");
        if (email.isEmpty()) return;
        File f = new File(c.getFilesDir(), "snapshot.json");
        if (!f.exists() || f.length() < 20) return;
        String tok = token(c, email);
        if (tok == null) { sp.edit().putString("err_backup", "SIGN_IN_NEEDED").apply(); return; }
        byte[] data = new byte[(int) f.length()];
        try (FileInputStream in = new FileInputStream(f)) { int o = 0; while (o < data.length) { int n = in.read(data, o, data.length - o); if (n < 0) break; o += n; } }
        String name = "expense-tracker-backup.json";
        String q = URLEncoder.encode("name='" + name + "' and 'appDataFolder' in parents", "UTF-8");
        JSONArray old = new JSONObject(http("GET", "https://www.googleapis.com/drive/v3/files?q=" + q + "&spaces=appDataFolder&fields=files(id)", tok, null, null)).optJSONArray("files");
        String boundary = "expense_tracker_backup_boundary";
        String meta = "{\"name\":\"" + name + "\",\"parents\":[\"appDataFolder\"]}";
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        b.write(("--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + meta + "\r\n--" + boundary + "\r\nContent-Type: application/json\r\n\r\n").getBytes("UTF-8"));
        b.write(data);
        b.write(("\r\n--" + boundary + "--").getBytes("UTF-8"));
        http("POST", "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", tok, "multipart/related; boundary=" + boundary, b.toByteArray());
        if (old != null) for (int i = 0; i < old.length(); i++) {
            try { http("DELETE", "https://www.googleapis.com/drive/v3/files/" + old.getJSONObject(i).getString("id"), tok, null, null); } catch (Exception ignored) { }
        }
        sp.edit().putLong("backupAt", System.currentTimeMillis()).remove("err_backup").apply();
    }

    private static String b64(String s) {
        try { return new String(android.util.Base64.decode(s, android.util.Base64.URL_SAFE), "UTF-8"); } catch (Exception e) { return ""; }
    }

    private static void walk(JSONObject p, String[] out) {
        if (p == null) return;
        String mt = p.optString("mimeType");
        JSONObject body = p.optJSONObject("body");
        String data = body == null ? "" : body.optString("data", "");
        if (!data.isEmpty()) {
            if (mt.equals("text/plain") && out[0].isEmpty()) out[0] = b64(data);
            else if (mt.equals("text/html") && out[1].isEmpty()) out[1] = b64(data);
        }
        JSONArray parts = p.optJSONArray("parts");
        if (parts != null) for (int i = 0; i < parts.length(); i++) walk(parts.optJSONObject(i), out);
    }

    private void mail(Context c, SharedPreferences sp, JSONObject cfg) throws Exception {
        JSONArray accts = cfg.optJSONArray("accounts");
        JSONArray senders = cfg.optJSONArray("senders");
        if (accts == null || accts.length() == 0) return;
        StringBuilder sb = new StringBuilder();
        if (senders != null) for (int i = 0; i < senders.length(); i++) { sb.append("from:").append(senders.getString(i)).append(" OR "); }
        String err = null;
        for (int a = 0; a < accts.length(); a++) {
            String email = accts.getString(a);
            try {
                String tok = token(c, email);
                if (tok == null) { err = "SIGN_IN_NEEDED " + email; continue; }
                long since = sp.getLong("mailAt_" + email, System.currentTimeMillis() - 3L * 86400000L) - 3600000L;
                String q = "(" + sb + "subject:(debited OR credited OR transaction OR UPI OR spent OR withdrawn OR \"credit card\" OR \"card alert\") OR debited OR credited OR spent OR RRN OR UTR) after:" + (since / 1000);
                JSONObject list = new JSONObject(http("GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=100&q=" + URLEncoder.encode(q, "UTF-8"), tok, null, null));
                JSONArray ms = list.optJSONArray("messages");
                if (ms != null) for (int i = 0; i < ms.length(); i++) {
                    JSONObject m = new JSONObject(http("GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages/" + ms.getJSONObject(i).getString("id") + "?format=full", tok, null, null));
                    String[] out = new String[] { "", "" };
                    walk(m.optJSONObject("payload"), out);
                    String htmlText = out[1].replaceAll("(?is)<(style|script|head).*?</\\1>", " ").replaceAll("(?i)</(p|div|tr|li|h\\d|table)>|<br\\s*/?>", "\n").replaceAll("<[^>]*>", " ").replaceAll("&nbsp;", " ").replaceAll("&amp;", "&").replaceAll("[ \\t]+", " ").replaceAll("\\s*\\n\\s*", "\n").trim();
                    // HTML-only mails (Slice etc.) often have a tiny plain part without the details table: use the fuller one
                    String text = (out[0].isEmpty() || htmlText.length() > out[0].length() * 1.3) && !htmlText.isEmpty() ? htmlText : out[0];
                    if (text.isEmpty()) text = m.optString("snippet");
                    String subj = "";
                    String frm = "";
                    JSONArray hs = m.optJSONObject("payload") == null ? null : m.optJSONObject("payload").optJSONArray("headers");
                    if (hs != null) for (int k = 0; k < hs.length(); k++) if ("subject".equalsIgnoreCase(hs.getJSONObject(k).optString("name"))) subj = hs.getJSONObject(k).optString("value"); else if ("from".equalsIgnoreCase(hs.getJSONObject(k).optString("name"))) frm = hs.getJSONObject(k).optString("value");
                    if (text.length() > 6000) text = text.substring(0, 6000);
                    Queue.add(c, "gmailapi:" + email + "|" + frm.replace("|", " "), email, subj, text, Long.parseLong(m.optString("internalDate", String.valueOf(System.currentTimeMillis()))));
                }
                sp.edit().putLong("mailAt_" + email, System.currentTimeMillis()).apply();
            } catch (Exception e) { err = email + ": " + e.getMessage(); }
        }
        if (err != null) sp.edit().putString("err_mail", err).apply(); else sp.edit().remove("err_mail").putLong("mailOkAt", System.currentTimeMillis()).apply();
    }
}
