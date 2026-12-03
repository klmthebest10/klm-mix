package com.sayyidinabilal.tv;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

/**
 * Salinan "kerangka" Layar TV di dalam box: halaman, konfigurasi situs, logo.
 * - Disajikan dari penyimpanan box → layar langsung tampil, online maupun offline.
 * - Salinan pertama ikut di dalam APK (assets/shell) sehingga box yang belum pernah online pun tampil.
 * - Diperbarui diam-diam di latar setiap aplikasi dibuka; halaman memanggil updateShell()
 *   saat ada versi baru di situs.
 */
class ShellCache {
    private static final Map<String, String[]> FILES = new HashMap<>();  // path → {nama file, mime}
    static {
        FILES.put("/tv/", new String[]{"index.html", "text/html"});
        FILES.put("/tv/index.html", new String[]{"index.html", "text/html"});
        FILES.put("/tv/site-config.js", new String[]{"site-config.js", "application/javascript"});
        FILES.put("/tv/manifest.json", new String[]{"manifest.json", "application/json"});
        FILES.put("/logo-kmc.png", new String[]{"logo-kmc.png", "image/png"});
        FILES.put("/favicon.png", new String[]{"favicon.png", "image/png"});
    }
    private static final String[][] FETCH = {
        {"/tv/index.html", "index.html"}, {"/tv/site-config.js", "site-config.js"},
        {"/tv/manifest.json", "manifest.json"}, {"/logo-kmc.png", "logo-kmc.png"}, {"/favicon.png", "favicon.png"}};

    private final Context ctx;
    private final File dir;
    private volatile boolean refreshing = false;
    private volatile long lastRefresh = 0;
    // Nomor "generasi" berkas kerangka di penyimpanan box vs. yang sedang dijalankan halaman.
    // Bila berbeda, halaman masih menjalankan kode lama walau berkas baru sudah terunduh.
    private volatile int diskGen = 0, servedGen = -1;

    ShellCache(Context c) { ctx = c.getApplicationContext(); dir = new File(ctx.getFilesDir(), "shell"); dir.mkdirs(); }

    /** Respons dari salinan lokal untuk URL kerangka; null = biarkan lewat jaringan. */
    WebResourceResponse serve(String method, Uri u, String baseHost) {
        if (u == null || baseHost == null || !baseHost.equals(u.getHost()) || !"GET".equalsIgnoreCase(method)) return null;
        String[] f = FILES.get(u.getPath());
        if (f == null) return null;
        byte[] data = read(f[0]);
        if (data == null) return null;
        Map<String, String> hd = new HashMap<>();
        hd.put("Cache-Control", "no-cache");
        hd.put("Access-Control-Allow-Origin", "*");
        WebResourceResponse r = new WebResourceResponse(f[1], f[1].startsWith("image") ? null : "utf-8", 200, "OK", hd,
                new ByteArrayInputStream(data));
        if (f[0].equals("index.html")) { servedGen = diskGen; refreshAsync(u.getScheme() + "://" + baseHost, null, 60_000); }
        return r;
    }

    byte[] readFile(String name) { return read(name); }

    /** true bila berkas kerangka di box lebih baru daripada yang sedang tampil (perlu muat ulang). */
    boolean stale() { return servedGen >= 0 && servedGen != diskGen; }
    boolean busy() { return refreshing; }

    private byte[] read(String name) {
        File f = new File(dir, name);
        try (InputStream in = f.exists() ? new FileInputStream(f) : ctx.getAssets().open("shell/" + name)) { return readAll(in); }
        catch (Exception e) { return null; }
    }

    /** Unduh ulang kerangka di latar. done(berubah) dipanggil setelah selesai. minGapMs = jeda minimum antar pembaruan. */
    void refreshAsync(final String origin, final Callback done, long minGapMs) {
        if (refreshing || System.currentTimeMillis() - lastRefresh < minGapMs) { if (done != null) done.run(false); return; }
        refreshing = true;
        new Thread(() -> {
            boolean changed = false;
            try {
                for (String[] p : FETCH) {
                    byte[] b = download(origin + p[0] + "?_=" + System.currentTimeMillis());
                    if (b == null || b.length == 0) continue;
                    if (p[1].equals("index.html") && !new String(b, 0, Math.min(b.length, 4000), "UTF-8").contains("<html")) continue;
                    File f = new File(dir, p[1]);
                    byte[] old = f.exists() ? readAll(new FileInputStream(f)) : null;
                    if (old != null && Arrays.equals(old, b)) continue;
                    File tmp = new File(dir, p[1] + ".tmp");
                    try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(b); o.getFD().sync(); }
                    if (tmp.renameTo(f)) { changed = true; diskGen++; }
                }
                lastRefresh = System.currentTimeMillis();
            } catch (Exception ignored) {
            } finally { refreshing = false; }
            if (done != null) done.run(changed);
        }).start();
    }

    private static byte[] download(String url) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(5000); c.setReadTimeout(15000); c.setUseCaches(false);
            c.setRequestProperty("Cache-Control", "no-cache");
            if (c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream()) { return readAll(in); }
        } catch (Exception e) { return null; }
        finally { if (c != null) c.disconnect(); }
    }

    private static byte[] readAll(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[16384]; int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        in.close();
        return bo.toByteArray();
    }

    interface Callback { void run(boolean changed); }
}
