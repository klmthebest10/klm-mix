package com.sayyidinabilal.tv;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Media Layar TV (foto, video, audio dari situs) disimpan di penyimpanan box.
 *
 * - Halaman mengirim daftar URL media (MasjidTV.mediaSync) → diunduh di latar satu per satu
 *   (bisa dilanjutkan bila terputus), lalu SELALU disajikan dari file box, termasuk permintaan
 *   "Range" (lompat/putar ulang video). Layar tetap lengkap saat offline atau kuota situs habis.
 * - Media yang belum selesai diunduh tetap diputar langsung dari situs (tidak menunggu).
 * - File yang tidak dipakai lagi dihapus setelah 2 hari; ruang kosong minimal 300 MB dijaga.
 * - Mode "stream" (diatur per box dari panel admin): tidak menyimpan, semua langsung dari situs.
 */
class MediaStore {
    private static final long RESERVE = 300L * 1024 * 1024;
    private static final long KEEP_UNUSED_MS = 2L * 24 * 3600 * 1000;
    private final Context ctx;
    private final File dir;
    private final File indexFile;
    /** kunci (URL tanpa query) → info file */
    private final Map<String, JSONObject> index = new HashMap<>();
    private final LinkedHashSet<String> queue = new LinkedHashSet<>();
    private final Map<String, String> urlOf = new HashMap<>();
    private final Map<String, String[]> failed = new LinkedHashMap<>(); // kunci → {nama, alasan, waktu}
    private volatile List<String> wanted = new ArrayList<>();
    private volatile String mode = "box";
    private volatile String curKey = null;
    private volatile long curDone = 0, curTotal = 0;
    private Thread worker;

    MediaStore(Context c) {
        ctx = c.getApplicationContext();
        dir = new File(ctx.getFilesDir(), "media");
        dir.mkdirs();
        indexFile = new File(dir, "index.json");
        try (FileInputStream in = new FileInputStream(indexFile)) {
            JSONObject o = new JSONObject(new String(readAll(in), "UTF-8"));
            for (Iterator<String> it = o.keys(); it.hasNext(); ) { String k = it.next(); index.put(k, o.getJSONObject(k)); }
            String m = o.optJSONObject("__") != null ? o.getJSONObject("__").optString("mode", "box") : "box";
            mode = m;
            index.remove("__");
        } catch (Exception ignored) { }
    }

    static boolean isMedia(Uri u) {
        if (u == null || u.getScheme() == null || !u.getScheme().startsWith("http")) return false;
        String p = u.getPath();
        return p != null && (p.contains("/storage/v1/object/public/") || p.startsWith("/tvdb/media/"));
    }
    private static String keyOf(Uri u) { return u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "") + u.getPath(); }
    private static String nameOf(String key) { String n = key.substring(key.lastIndexOf('/') + 1); try { n = Uri.decode(n); } catch (Exception ignored) { } return n.replaceFirst("^[a-z0-9]{6,16}-", ""); }

    /** Dipanggil dari halaman: {mode:'box'|'stream', urls:[...]} */
    void sync(String json) {
        try {
            JSONObject o = new JSONObject(json);
            mode = "stream".equals(o.optString("mode")) ? "stream" : "box";
            JSONArray a = o.optJSONArray("urls");
            List<String> keys = new ArrayList<>();
            synchronized (this) {
                if (a != null) for (int i = 0; i < a.length(); i++) {
                    Uri u = Uri.parse(a.getString(i));
                    if (!isMedia(u)) continue;
                    String k = keyOf(u);
                    keys.add(k);
                    urlOf.put(k, a.getString(i));
                    JSONObject e = index.get(k);
                    if (e != null) { e.put("w", System.currentTimeMillis()); }
                    if ("box".equals(mode) && !has(k)) queue.add(k);
                }
                wanted = keys;
                failed.keySet().retainAll(keys);
                if ("stream".equals(mode)) queue.clear();
                prune();
                saveIndex();
            }
            kick();
        } catch (Exception ignored) { }
    }

    synchronized void clear() {
        queue.clear();
        for (JSONObject e : index.values()) new File(dir, e.optString("f")).delete();
        index.clear();
        File[] fs = dir.listFiles();
        if (fs != null) for (File f : fs) if (f.getName().endsWith(".part")) f.delete();
        saveIndex();
    }

    /** Status untuk panel admin box */
    String status() {
        try {
            JSONObject o = new JSONObject();
            int stored = 0; long bytes = 0;
            synchronized (this) {
                for (String k : wanted) if (has(k)) stored++;
                for (JSONObject e : index.values()) bytes += e.optLong("s");
                o.put("mode", mode).put("wanted", wanted.size()).put("stored", stored).put("bytes", bytes)
                 .put("queue", queue.size()).put("free", dir.getUsableSpace()).put("online", online());
                if (curKey != null) o.put("current", new JSONObject().put("name", nameOf(curKey)).put("done", curDone).put("total", curTotal));
                JSONArray f = new JSONArray();
                for (String[] v : failed.values()) f.put(new JSONObject().put("name", v[0]).put("err", v[1]));
                o.put("failed", f);
            }
            return o.toString();
        } catch (Exception e) { return "null"; }
    }

    private boolean has(String k) {
        JSONObject e = index.get(k);
        if (e == null) return false;
        File f = new File(dir, e.optString("f"));
        return f.exists() && f.length() == e.optLong("s");
    }

    /** Sajikan dari penyimpanan box bila ada; null = biarkan lewat jaringan (sambil diunduh di latar). */
    WebResourceResponse serve(WebResourceRequest r) {
        try {
            if (r == null || !"GET".equalsIgnoreCase(r.getMethod()) || !isMedia(r.getUrl())) return null;
            if ("stream".equals(mode)) return null;
            String k = keyOf(r.getUrl());
            JSONObject e;
            synchronized (this) {
                e = index.get(k);
                if (e == null || !has(k)) {
                    urlOf.put(k, r.getUrl().toString());
                    if (!queue.contains(k) && !k.equals(curKey)) { queue.add(k); kick(); }
                    return null;
                }
                e.put("u", System.currentTimeMillis());
            }
            File f = new File(dir, e.optString("f"));
            long len = f.length();
            String type = e.optString("t", guessType(k));
            Map<String, String> h = new HashMap<>();
            h.put("Access-Control-Allow-Origin", "*");
            h.put("Accept-Ranges", "bytes");
            h.put("Cache-Control", "no-cache");
            String range = null;
            Map<String, String> rq = r.getRequestHeaders();
            if (rq != null) for (Map.Entry<String, String> x : rq.entrySet()) if ("range".equalsIgnoreCase(x.getKey())) range = x.getValue();
            if (range != null && range.startsWith("bytes=")) {
                String spec = range.substring(6).split(",")[0].trim();
                long start, end;
                int dash = spec.indexOf('-');
                if (dash == 0) { long n = Long.parseLong(spec.substring(1)); start = Math.max(0, len - n); end = len - 1; }
                else { start = Long.parseLong(spec.substring(0, dash)); String b = spec.substring(dash + 1); end = b.isEmpty() ? len - 1 : Math.min(Long.parseLong(b), len - 1); }
                if (start >= len || start > end) {
                    h.put("Content-Range", "bytes */" + len);
                    return new WebResourceResponse(type, null, 416, "Range Not Satisfiable", h, new java.io.ByteArrayInputStream(new byte[0]));
                }
                long n = end - start + 1;
                InputStream in = new FileInputStream(f);
                long skipped = 0; while (skipped < start) { long s = in.skip(start - skipped); if (s <= 0) break; skipped += s; }
                h.put("Content-Range", "bytes " + start + "-" + end + "/" + len);
                h.put("Content-Length", String.valueOf(n));
                return new WebResourceResponse(type, null, 206, "Partial Content", h, new Limited(in, n));
            }
            h.put("Content-Length", String.valueOf(len));
            return new WebResourceResponse(type, null, 200, "OK", h, new FileInputStream(f));
        } catch (Exception ex) { return null; }
    }

    // ── pengunduh latar ──
    private synchronized void kick() {
        if (worker != null && worker.isAlive()) { notifyAll(); return; }
        worker = new Thread(this::loop, "media-store");
        worker.setPriority(Thread.MIN_PRIORITY);
        worker.start();
    }

    private void loop() {
        while (true) {
            String k;
            synchronized (this) {
                Iterator<String> it = queue.iterator();
                k = it.hasNext() ? it.next() : null;
                if (k == null) { try { wait(60_000); } catch (InterruptedException e) { return; } if (queue.isEmpty()) return; continue; }
                if (!online()) { try { wait(30_000); } catch (InterruptedException e) { return; } continue; }
                it.remove();
                if (has(k) || !"box".equals(mode)) continue;
                String[] f = failed.get(k);
                if (f != null && System.currentTimeMillis() - Long.parseLong(f[2]) < 5 * 60_000) { queue.add(k); try { wait(20_000); } catch (InterruptedException e) { return; } continue; }
                curKey = k; curDone = 0; curTotal = 0;
            }
            String err = download(k);
            synchronized (this) {
                curKey = null;
                if (err == null) failed.remove(k);
                else { failed.put(k, new String[]{nameOf(k), err, String.valueOf(System.currentTimeMillis())}); if (wanted.contains(k)) queue.add(k); }
                saveIndex();
            }
        }
    }

    private String download(String k) {
        String url = urlOf.containsKey(k) ? urlOf.get(k) : k;
        String fname = sha1(k) + ext(k);
        File part = new File(dir, fname + ".part"), done = new File(dir, fname);
        HttpURLConnection c = null;
        try {
            long have = part.exists() ? part.length() : 0;
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15_000); c.setReadTimeout(60_000); c.setUseCaches(false);
            c.setRequestProperty("User-Agent", "MasjidTV-Android/" + BuildConfig.VERSION_NAME);
            if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
            int code = c.getResponseCode();
            if (code == 416 && have > 0) { part.delete(); return "ulang dari awal"; }
            if (code != 200 && code != 206) return "HTTP " + code;
            if (code == 200) have = 0; // server tidak mendukung lanjutan → mulai dari awal
            long len = -1;
            try { String cl = c.getHeaderField("Content-Length"); if (cl != null) len = Long.parseLong(cl.trim()); } catch (Exception ignored) { }
            long total = len >= 0 ? have + len : -1;
            curTotal = Math.max(total, 0); curDone = have;
            if (total > 0 && dir.getUsableSpace() - (total - have) < RESERVE) return "ruang penyimpanan box hampir penuh";
            String type = c.getContentType();
            try (InputStream in = c.getInputStream(); RandomAccessFile out = new RandomAccessFile(part, "rw")) {
                out.setLength(have); out.seek(have);
                byte[] buf = new byte[65536]; int n; long since = System.currentTimeMillis();
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n); curDone += n;
                    if (!"box".equals(mode)) return "dibatalkan";
                    if (System.currentTimeMillis() - since > 2000) { since = System.currentTimeMillis(); if (dir.getUsableSpace() < RESERVE) return "ruang penyimpanan box hampir penuh"; }
                }
                out.getFD().sync();
            }
            if (total > 0 && part.length() != total) return "unduhan terputus";
            if (done.exists()) done.delete();
            if (!part.renameTo(done)) return "gagal menyimpan";
            synchronized (this) {
                JSONObject e = new JSONObject();
                e.put("f", fname).put("s", done.length()).put("t", type != null ? type.split(";")[0].trim() : guessType(k))
                 .put("w", System.currentTimeMillis()).put("u", System.currentTimeMillis());
                index.put(k, e);
            }
            return null;
        } catch (Exception e) {
            return e instanceof java.net.UnknownHostException || e instanceof java.net.SocketTimeoutException || e instanceof java.net.ConnectException ? "tidak tersambung" : "gagal (" + e.getClass().getSimpleName() + ")";
        } finally { if (c != null) c.disconnect(); }
    }

    /** buang file yang tidak ada di daftar > 2 hari */
    private void prune() {
        long now = System.currentTimeMillis();
        for (Iterator<Map.Entry<String, JSONObject>> it = index.entrySet().iterator(); it.hasNext(); ) {
            Map.Entry<String, JSONObject> x = it.next();
            if (wanted.contains(x.getKey())) continue;
            long last = Math.max(x.getValue().optLong("w"), x.getValue().optLong("u"));
            if (now - last > KEEP_UNUSED_MS) { new File(dir, x.getValue().optString("f")).delete(); it.remove(); }
        }
    }

    private void saveIndex() {
        try {
            JSONObject o = new JSONObject();
            for (Map.Entry<String, JSONObject> x : index.entrySet()) o.put(x.getKey(), x.getValue());
            o.put("__", new JSONObject().put("mode", mode));
            File tmp = new File(dir, "index.json.tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(o.toString().getBytes("UTF-8")); out.getFD().sync(); }
            tmp.renameTo(indexFile);
        } catch (Exception ignored) { }
    }

    private boolean online() {
        try {
            ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            NetworkInfo n = cm != null ? cm.getActiveNetworkInfo() : null;
            return n != null && n.isConnected();
        } catch (Exception e) { return true; }
    }

    private static String ext(String k) {
        String n = k.substring(k.lastIndexOf('/') + 1);
        int d = n.lastIndexOf('.');
        String e = d >= 0 ? n.substring(d).toLowerCase(Locale.ROOT) : "";
        return e.matches("\\.[a-z0-9]{1,5}") ? e : "";
    }
    static String guessType(String k) {
        String e = ext(k);
        switch (e) {
            case ".jpg": case ".jpeg": return "image/jpeg";
            case ".png": return "image/png";
            case ".webp": return "image/webp";
            case ".gif": return "image/gif";
            case ".svg": return "image/svg+xml";
            case ".mp4": case ".m4v": return "video/mp4";
            case ".webm": return "video/webm";
            case ".mov": return "video/quicktime";
            case ".mp3": return "audio/mpeg";
            case ".m4a": case ".aac": return "audio/mp4";
            case ".ogg": case ".oga": return "audio/ogg";
            case ".wav": return "audio/wav";
            default: return "application/octet-stream";
        }
    }
    private static String sha1(String s) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] b = md.digest(s.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 12; i++) sb.append(String.format(Locale.ROOT, "%02x", b[i]));
            return sb.toString();
        } catch (Exception e) { return String.valueOf(Math.abs(s.hashCode())); }
    }
    private static byte[] readAll(InputStream in) throws IOException {
        java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[16384]; int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        return bo.toByteArray();
    }

    /** InputStream yang berhenti setelah n byte (untuk jawaban Range) */
    private static class Limited extends FilterInputStream {
        private long left;
        Limited(InputStream in, long n) { super(in); left = n; }
        @Override public int read() throws IOException { if (left <= 0) return -1; int b = super.read(); if (b >= 0) left--; return b; }
        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = super.read(b, off, (int) Math.min(len, left));
            if (n > 0) left -= n;
            return n;
        }
        @Override public int available() throws IOException { return (int) Math.min(super.available(), left); }
    }
}
