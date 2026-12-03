package com.klm.studio;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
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
import android.widget.Toast;

import org.json.JSONArray;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * KLM Studio (Android) — satu kode untuk 4 aplikasi:
 *   remote : UTC Acara / UTC Score — remote panel ke aplikasi PC lewat WiFi (cari PC otomatis)
 *   camera : KLMCAM — HP jadi kamera untuk aplikasi KLMCAM di PC
 *   site   : Aplikasi Masjid — membuka website masjid (alamat diisi sekali)
 */
public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST + "/";
    static final int REQ_FILE = 11, REQ_PERM = 12;

    WebView web;
    ValueCallback<Uri[]> fileCb;
    PermissionRequest pendingPerm;
    SharedPreferences prefs;
    String siteHost = "";

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("klm", MODE_PRIVATE);
        int bg = Color.parseColor(BuildConfig.BG);
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(bg);
        if ("camera".equals(BuildConfig.MODE)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(bg);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setSupportZoom(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW); // halaman aplikasi (https) → PC di WiFi (http/ws)
        s.setUserAgentString(s.getUserAgentString() + " KLMAndroid/1.0 KLMStudio/" + BuildConfig.MODE);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "KLMAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return serve(u);
                return null;
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String h = u.getHost() == null ? "" : u.getHost();
                if (HOST.equals(h) || isLan(h) || (!siteHost.isEmpty() && (h.equals(siteHost) || h.endsWith("." + siteHost) || siteHost.endsWith("." + h)))) return false;
                if ("site".equals(BuildConfig.MODE) && h.endsWith(".supabase.co")) return false; // login
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { /* abaikan */ }
                return true;
            }
            @Override
            public void onReceivedError(WebView v, android.webkit.WebResourceRequest r, android.webkit.WebResourceError e) {
                if (r.isForMainFrame() && !HOST.equals(r.getUrl().getHost())) {
                    v.loadUrl(ORIGIN + "index.html?err=" + Uri.encode(String.valueOf(e.getDescription())));
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                try { startActivityForResult(p.createIntent(), REQ_FILE); } catch (Exception e) { fileCb = null; return false; }
                return true;
            }
            @Override
            public void onPermissionRequest(final PermissionRequest req) {
                runOnUiThread(new Runnable() { public void run() {
                    List<String> perms = new ArrayList<>(), grant = new ArrayList<>();
                    for (String r : req.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) { grant.add(r); perms.add(Manifest.permission.CAMERA); }
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) { grant.add(r); perms.add(Manifest.permission.RECORD_AUDIO); }
                    }
                    if (grant.isEmpty()) { req.deny(); return; }
                    boolean all = true;
                    for (String p : perms) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) all = false;
                    if (all) req.grant(grant.toArray(new String[0]));
                    else { pendingPerm = req; requestPermissions(perms.toArray(new String[0]), REQ_PERM); }
                }});
            }
        });

        siteHost = prefs.getString("siteHost", "");
        String saved = prefs.getString("site", "");
        if ("site".equals(BuildConfig.MODE) && !saved.isEmpty()) web.loadUrl(saved);
        else web.loadUrl(ORIGIN + "index.html");
    }

    static boolean isLan(String h) {
        if (h == null) return false;
        if (h.equals("localhost") || h.startsWith("127.")) return true;
        if (h.startsWith("10.") || h.startsWith("192.168.")) return true;
        if (h.startsWith("172.")) { try { int x = Integer.parseInt(h.split("\\.")[1]); return x >= 16 && x <= 31; } catch (Exception e) { return false; } }
        return h.endsWith(".local");
    }

    WebResourceResponse serve(Uri u) {
        String path = u.getPath();
        if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
        try {
            String rel = path.substring(1);
            if (rel.contains("..")) return notFound();
            InputStream in = getAssets().open(rel);
            String mime = mimeOf(rel);
            WebResourceResponse r = new WebResourceResponse(mime, mime.startsWith("text/") || mime.contains("json") ? "utf-8" : null, in);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-cache");
            r.setResponseHeaders(h);
            return r;
        } catch (Exception e) { return notFound(); }
    }
    WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }
    static String mimeOf(String f) {
        String e = f.substring(f.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        switch (e) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "png": return "image/png";
            case "svg": return "image/svg+xml";
            case "woff": return "font/woff";
            case "woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }

    /** alamat IPv4 HP di WiFi/LAN */
    static String myIp() {
        try {
            String best = "";
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                    String ip = a.getHostAddress();
                    if (ni.getName().startsWith("wlan") || ni.getName().startsWith("ap") || ni.getName().startsWith("eth")) return ip;
                    if (best.isEmpty()) best = ip;
                }
            }
            return best;
        } catch (Exception e) { return ""; }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE) {
            if (fileCb == null) return;
            Uri[] r = null;
            if (res == RESULT_OK && data != null) {
                r = WebChromeClient.FileChooserParams.parseResult(res, data);
                if (r == null && data.getData() != null) r = new Uri[]{data.getData()};
            }
            fileCb.onReceiveValue(r);
            fileCb = null;
            return;
        }
        super.onActivityResult(req, res, data);
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        if (req == REQ_PERM && pendingPerm != null) {
            boolean ok = results.length > 0;
            for (int r : results) if (r != PackageManager.PERMISSION_GRANTED) ok = false;
            if (ok) pendingPerm.grant(pendingPerm.getResources()); else pendingPerm.deny();
            pendingPerm = null;
        }
    }

    @Override
    public void onBackPressed() {
        String url = web.getUrl() == null ? "" : web.getUrl();
        boolean home = url.startsWith(ORIGIN + "index.html");
        if (web.canGoBack() && !home) { web.goBack(); return; }
        if (home) { super.onBackPressed(); return; }
        if ("site".equals(BuildConfig.MODE)) {
            new AlertDialog.Builder(this).setTitle(getString(R.string.app_name))
                .setItems(new String[]{"Keluar", "Muat ulang", "Ganti alamat masjid"}, (d, w) -> {
                    if (w == 0) finish();
                    else if (w == 1) web.reload();
                    else { prefs.edit().remove("site").apply(); web.loadUrl(ORIGIN + "index.html"); }
                }).show();
            return;
        }
        web.loadUrl(ORIGIN + "index.html"); // kembali ke halaman sambungan
    }

    @Override protected void onPause() { super.onPause(); if (!"camera".equals(BuildConfig.MODE)) web.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() { if (web != null) web.destroy(); super.onDestroy(); }

    class Bridge {
        @JavascriptInterface public String mode() { return BuildConfig.MODE; }
        @JavascriptInterface public String version() { return BuildConfig.VERSION_NAME; }
        @JavascriptInterface public String ip() { return myIp(); }
        @JavascriptInterface public String get(String k) { return prefs.getString("js." + k, ""); }
        @JavascriptInterface public void set(String k, String v) { prefs.edit().putString("js." + k, v).apply(); }
        @JavascriptInterface public void toast(final String m) { runOnUiThread(() -> Toast.makeText(MainActivity.this, m, Toast.LENGTH_LONG).show()); }

        /** buka alamat (PC di WiFi / website masjid) di aplikasi ini */
        @JavascriptInterface public void open(final String url) {
            runOnUiThread(() -> {
                Uri u = Uri.parse(url);
                if ("site".equals(BuildConfig.MODE)) {
                    siteHost = u.getHost() == null ? "" : u.getHost().replaceFirst("^www\\.", "");
                    prefs.edit().putString("site", url).putString("siteHost", siteHost).apply();
                }
                web.loadUrl(url);
            });
        }

        /** cari PC di WiFi yang menjalankan aplikasi (port & path pemeriksa), hasil → window.onScan(list) */
        @JavascriptInterface public void scan(final int port, final String path, final String needle) {
            new Thread(() -> {
                final List<String> found = Collections.synchronizedList(new ArrayList<>());
                String me = myIp();
                if (!me.isEmpty()) {
                    String pre = me.substring(0, me.lastIndexOf('.') + 1);
                    ExecutorService ex = Executors.newFixedThreadPool(48);
                    for (int i = 1; i < 255; i++) {
                        final String host = pre + i;
                        ex.submit(() -> {
                            HttpURLConnection c = null;
                            try {
                                c = (HttpURLConnection) new URL("http://" + host + ":" + port + path).openConnection();
                                c.setConnectTimeout(600); c.setReadTimeout(900);
                                if (c.getResponseCode() == 200) {
                                    byte[] buf = new byte[2048]; int n = c.getInputStream().read(buf);
                                    String body = n > 0 ? new String(buf, 0, n, "UTF-8") : "";
                                    if (needle == null || needle.isEmpty() || body.contains(needle)) found.add(host + ":" + port);
                                }
                            } catch (Exception e) { /* tidak ada */ } finally { if (c != null) c.disconnect(); }
                        });
                    }
                    ex.shutdown();
                    try { ex.awaitTermination(8, TimeUnit.SECONDS); } catch (InterruptedException e) { /* abaikan */ }
                }
                final String js = "window.onScan&&window.onScan(" + new JSONArray(found).toString() + "," + org.json.JSONObject.quote(me) + ")";
                runOnUiThread(() -> web.evaluateJavascript(js, null));
            }).start();
        }
    }
}
