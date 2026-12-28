package com.the5seas.whiteboard;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Base64;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** The same pages as on the laptop, in one full window, with a line to the laptop (Link) and a way to save files. */
public class Main extends Activity {
    static final String HOME = "https://appassets.androidplatform.net/";       // a name set aside for pages that live inside an app. Nothing is fetched from it.
    WebView web; Link link; JSONObject where; String pair; boolean ready; ValueCallback<Uri[]> choosing;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        makeWeb(); take(getIntent());
    }
    void makeWeb() {
        ready = false;
        web = new WebView(this) {
            @Override public boolean onTouchEvent(MotionEvent e) { if (e.getActionMasked() == MotionEvent.ACTION_DOWN) requestUnbufferedDispatch(e); return super.onTouchEvent(e); }      // the pen's points as they happen, not once per picture
        };
        web.setBackgroundColor(0xff08262f); web.setOverScrollMode(WebView.OVER_SCROLL_NEVER); web.setHapticFeedbackEnabled(false);
        WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setTextZoom(100); s.setSupportZoom(false);
        web.addJavascriptInterface(new Bridge(), "Phone");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (!u.startsWith(HOME)) return u.startsWith("data:") || u.startsWith("blob:") ? null : none();
                String p = r.getUrl().getPath(); if (p == null || p.equals("/")) p = "/index.html";
                try { return new WebResourceResponse(typeOf(p), "utf-8", getAssets().open("ui" + p)); } catch (Exception e) { return none(); }
            }
            // These two are newer than the Android library this is built with, so they can't say @Override.
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith(HOME); }
            public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) { v.destroy(); makeWeb(); return true; }     // everything is saved after every stroke, so just open it again
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (choosing != null) choosing.onReceiveValue(null); choosing = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT); i.addCategory(Intent.CATEGORY_OPENABLE); i.setType("image/*");
                try { startActivityForResult(i, 1); return true; } catch (Exception e) { choosing = null; return false; }
            }
            @Override public void onPermissionRequest(PermissionRequest r) { r.deny(); }
        });
        setContentView(web); web.loadUrl(HOME);
    }
    static WebResourceResponse none() { return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0])); }
    static String typeOf(String p) { return p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".html") ? "text/html" : p.endsWith(".woff2") ? "font/woff2" : p.endsWith(".png") ? "image/png" : "text/plain"; }

    // ---------- opened by the page behind the QR code ----------
    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); take(i); }
    void take(Intent i) {
        Uri u = i == null ? null : i.getData(); if (u == null || !"the5seas-whiteboard".equals(u.getScheme())) return;
        try { pair = new String(Base64.decode(u.getQueryParameter("d"), Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP), "UTF-8"); } catch (Exception e) { return; }
        i.setData(null); if (ready) givePair();
    }
    void givePair() { if (pair != null) { tell("pair", pair); pair = null; } }

    // ---------- the line ----------
    void tell(final String what, final String data) {
        final WebView w = web;
        runOnUiThread(new Runnable() { public void run() { if (w == web) w.evaluateJavascript("window.fromPhone&&fromPhone(" + JSONObject.quote(what) + (data == null ? "" : "," + JSONObject.quote(data)) + ")", null); } });
    }
    synchronized void dial() {
        hang(); if (where == null) return;
        try {
            List<String> h = new ArrayList<String>(); JSONArray a = where.getJSONArray("h"); for (int i = 0; i < a.length(); i++) h.add(a.getString(i));
            final Link[] me = new Link[1];
            me[0] = new Link(h, where.getInt("p"), Base64.decode(where.getString("k"), Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP), new Link.Listener() {
                public void open() { if (link == me[0]) tell("open", null); }
                public void message(String m) { if (link == me[0]) tell("message", m); }
                public void closed() { if (link == me[0]) tell("closed", null); }
            });
            link = me[0]; link.start();
        } catch (Exception e) { link = null; }
    }
    synchronized void hang() { Link l = link; if (l != null) { link = null; l.stop(); tell("closed", null); } }
    boolean seen;
    @Override protected void onStart() { super.onStart(); seen = true; web.onResume(); if (ready && link == null) dial(); }
    @Override protected void onStop() { super.onStop(); seen = false; hang(); web.onPause(); }                       // no use of the battery in your pocket
    @Override protected void onDestroy() { hang(); web.destroy(); super.onDestroy(); }
    @Override public void onBackPressed() { if (ready) tell("back", null); else super.onBackPressed(); }

    @Override protected void onActivityResult(int q, int r, Intent i) {
        if (q != 1 || choosing == null) return; Uri u = r == RESULT_OK && i != null ? i.getData() : null;
        choosing.onReceiveValue(u == null ? null : new Uri[] { u }); choosing = null;
    }

    class Bridge {
        @JavascriptInterface public void ready() { runOnUiThread(new Runnable() { public void run() { ready = true; givePair(); } }); }
        @JavascriptInterface public void connect(String j) { try { where = new JSONObject(j); } catch (Exception e) { return; } if (seen) dial(); }
        @JavascriptInterface public void disconnect() { where = null; hang(); }
        @JavascriptInterface public boolean send(String m) { Link l = link; return l != null && l.send(m); }
        @JavascriptInterface public String model() { String n = null; try { n = Settings.Global.getString(getContentResolver(), "device_name"); } catch (Exception e) { /* some phones keep it to themselves */ } return n == null || n.isEmpty() ? Build.MODEL : n; }
        @JavascriptInterface public void leave() { runOnUiThread(new Runnable() { public void run() { moveTaskToBack(true); } }); }

        File part(String id) { return new File(getCacheDir(), "save-" + id.replaceAll("[^a-z0-9]", "")); }
        @JavascriptInterface public boolean savePart(String id, String b64) { try (FileOutputStream o = new FileOutputStream(part(id), true)) { o.write(Base64.decode(b64, Base64.DEFAULT)); return true; } catch (Exception e) { return false; } }
        /** Puts the finished file in Downloads. */
        @JavascriptInterface public boolean saveDone(String id, String name, String type) {
            File f = part(id); ContentResolver r = getContentResolver(); Uri to = null;
            try {
                ContentValues v = new ContentValues(); v.put("_display_name", name.replaceAll("[\\\\/:*?\"<>|]", " ")); v.put("mime_type", type); v.put("relative_path", "Download/Whiteboard"); v.put("is_pending", 1);
                to = r.insert(Uri.parse("content://media/external/downloads"), v);
                try (InputStream in = new FileInputStream(f); OutputStream out = r.openOutputStream(to)) { byte[] b = new byte[65536]; for (int n; (n = in.read(b)) > 0;) out.write(b, 0, n); }
                v = new ContentValues(); v.put("is_pending", 0); r.update(to, v, null, null); return true;
            } catch (Exception e) { if (to != null) r.delete(to, null, null); return false; } finally { f.delete(); }
        }
    }
}
