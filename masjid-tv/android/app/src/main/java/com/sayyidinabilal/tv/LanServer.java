package com.sayyidinabilal.tv;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Panel admin OFFLINE lewat jaringan lokal: HP/PC di Wi-Fi yang sama membuka http://IP-box:8090
 * → panel admin TV ini (tanpa internet). Protokol sama dengan "mode server lokal" aplikasi web:
 *   GET  /api/state?since=REV      → {rev, now_ms, ips, port, state}
 *   POST /api/update-all  (X-PIN)  → simpan perubahan; layar TV menerapkannya seketika
 *   POST /api/command     (X-PIN)  → pesan kilat / muat ulang
 *   GET  /api/hello                → {app:'masjid-tv', id, name, room, version} (penemuan box oleh aplikasi Admin di HP)
 * PIN = password menu Setting situs (dicek dengan hash SHA-256 yang diterbitkan layar TV).
 */
class LanServer {
    static final int PORT = 8090;
    interface Host {
        void onLanEdit();            // ada perubahan dari HP → layar menerapkannya
        void onLanCommand(String json);
    }

    private final Context ctx;
    private final ShellCache shell;
    private final Host host;
    private ServerSocket server;
    private volatile boolean running;
    private volatile String published = "{}";   // {state, pinHash, pin, name, room, id} dari layar
    private volatile long rev = 1;
    private volatile String pendingEdit = null;

    LanServer(Context c, ShellCache s, Host h) { ctx = c.getApplicationContext(); shell = s; host = h;
        SharedPreferences p = ctx.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE);
        published = p.getString("lan_published", "{}"); pendingEdit = p.getString("lan_edit", null); }

    void start() {
        if (running) return;
        running = true;
        new Thread(() -> {
            try {
                server = new ServerSocket(PORT);
                while (running) {
                    final Socket s = server.accept();
                    new Thread(() -> handle(s)).start();
                }
            } catch (Exception e) { running = false; }
        }, "lan-admin").start();
    }
    void stop() { running = false; try { if (server != null) server.close(); } catch (Exception ignored) { } }

    synchronized void publish(String json) {
        if (json == null || json.equals(published)) return;
        published = json; rev++;
        ctx.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE).edit().putString("lan_published", json).apply();
    }
    synchronized String takeEdit() {
        String e = pendingEdit; pendingEdit = null;
        ctx.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE).edit().remove("lan_edit").apply();
        return e;
    }
    boolean hasEdit() { return pendingEdit != null; }

    static List<String> ips() {
        List<String> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses()))
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) out.add(a.getHostAddress());
            }
        } catch (Exception ignored) { }
        return out;
    }
    static String url() { List<String> l = ips(); return l.isEmpty() ? "" : "http://" + l.get(0) + ":" + PORT; }

    // ------------------------------------------------------------------
    private void handle(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(15000);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            String line = readLine(in);
            if (line == null) return;
            String[] rl = line.split(" ");
            if (rl.length < 2) return;
            String method = rl[0], target = rl[1];
            Map<String, String> hd = new HashMap<>();
            for (String h; (h = readLine(in)) != null && !h.isEmpty(); ) {
                int i = h.indexOf(':');
                if (i > 0) hd.put(h.substring(0, i).trim().toLowerCase(Locale.ROOT), h.substring(i + 1).trim());
            }
            byte[] body = new byte[0];
            int len = 0;
            try { len = Integer.parseInt(hd.getOrDefault("content-length", "0")); } catch (Exception ignored) { }
            if (len > 0) {
                if (len > 8 * 1024 * 1024) { send(sock, 413, "application/json", json("error", "Terlalu besar")); return; }
                body = new byte[len];
                int r = 0; while (r < len) { int n = in.read(body, r, len - r); if (n < 0) break; r += n; }
            }
            String path = target.contains("?") ? target.substring(0, target.indexOf('?')) : target;
            String query = target.contains("?") ? target.substring(target.indexOf('?') + 1) : "";
            if ("OPTIONS".equals(method)) { send(sock, 204, "text/plain", new byte[0]); return; }
            if ("GET".equals(method)) { get(sock, path, query); return; }
            if ("POST".equals(method)) { post(sock, path, hd.getOrDefault("x-pin", ""), body); return; }
            send(sock, 405, "text/plain", "405".getBytes("UTF-8"));
        } catch (Exception ignored) { }
    }

    private void get(Socket s, String path, String query) throws Exception {
        if (path.equals("/api/state")) {
            long since = -1;
            for (String kv : query.split("&")) if (kv.startsWith("since=")) try { since = Long.parseLong(kv.substring(6)); } catch (Exception ignored) { }
            JSONObject pub = new JSONObject(published);
            JSONObject o = new JSONObject();
            o.put("rev", rev); o.put("now_ms", System.currentTimeMillis()); o.put("port", PORT);
            o.put("ips", new org.json.JSONArray(ips())); o.put("lan", true);
            o.put("device", new JSONObject().put("id", pub.optString("id")).put("name", pub.optString("name")).put("room", pub.optString("room")));
            if (since != rev && pub.has("state")) {
                JSONObject st = pub.getJSONObject("state");
                st.put("lan_pin_hash", pub.optString("pinHash", ""));
                o.put("state", st);
            }
            send(s, 200, "application/json", o.toString().getBytes("UTF-8"));
            return;
        }
        // dipakai aplikasi "Admin Layar TV" di HP untuk menemukan box di Wi-Fi yang sama
        if (path.equals("/api/hello")) {
            JSONObject pub = new JSONObject(published);
            send(s, 200, "application/json", new JSONObject().put("app", "masjid-tv").put("id", pub.optString("id")).put("name", pub.optString("name"))
                    .put("room", pub.optString("room")).put("version", BuildConfig.VERSION_NAME).put("port", PORT).toString().getBytes("UTF-8"));
            return;
        }
        if (path.equals("/api/time")) { send(s, 200, "application/json", json("now_ms", String.valueOf(System.currentTimeMillis()))); return; }
        // halaman admin: kerangka yang sama dengan layar, dalam mode aplikasi admin + LAN
        String file = path.equals("/") || path.equals("/index.html") || path.equals("/admin.html") ? "index.html" : path.substring(1);
        byte[] b = java.util.Arrays.asList("index.html", "site-config.js", "manifest.json", "manifest-admin.json", "logo-kmc.png", "favicon.png").contains(file) ? shell.readFile(file) : null;
        if (b == null) { send(s, 404, "text/plain", "404".getBytes("UTF-8")); return; }
        String type = file.endsWith(".html") ? "text/html; charset=utf-8" : file.endsWith(".js") ? "application/javascript" :
                file.endsWith(".json") ? "application/json" : file.endsWith(".png") ? "image/png" : "application/octet-stream";
        if (file.equals("index.html")) {
            String html = new String(b, "UTF-8").replace("<script src=\"site-config.js\"></script>",
                    "<script>window.TV_ADMIN_APP=1;window.TV_LAN=1</script><script src=\"site-config.js\"></script>")
                    .replace("<title>Layar TV — Jam Sholat Masjid</title>", "<title>Admin TV (offline)</title>");
            b = html.getBytes("UTF-8");
        }
        send(s, 200, type, b);
    }

    private void post(Socket s, String path, String pin, byte[] body) throws Exception {
        if (!pinOk(pin)) { send(s, 403, "application/json", json("error", "Password salah")); return; }
        String route = path.startsWith("/api/") ? path.substring(5) : path;
        switch (route) {
            case "update-all": {
                JSONObject edit = new JSONObject(new String(body, "UTF-8"));
                synchronized (this) {
                    pendingEdit = edit.toString();
                    ctx.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE).edit().putString("lan_edit", pendingEdit).apply();
                    // tampilkan langsung ke HP sebelum layar selesai menerapkan
                    JSONObject pub = new JSONObject(published);
                    JSONObject st = pub.optJSONObject("state"); if (st == null) st = new JSONObject();
                    for (java.util.Iterator<String> it = edit.keys(); it.hasNext(); ) { String k = it.next(); st.put(k, edit.get(k)); }
                    pub.put("state", st); published = pub.toString(); rev++;
                }
                host.onLanEdit();
                send(s, 200, "application/json", new JSONObject().put("ok", true).put("rev", rev).toString().getBytes("UTF-8"));
                return;
            }
            case "command": host.onLanCommand(new String(body, "UTF-8")); send(s, 200, "application/json", json("ok", "true")); return;
            case "sync-time": send(s, 200, "application/json", json("ok", "true")); return;
            case "upload-media": case "update-media": case "delete-media":
                send(s, 400, "application/json", json("error", "Media diunggah lewat aplikasi Admin saat ada internet. Pengaturan lain tetap bisa diubah offline di sini."));
                return;
            default: send(s, 404, "application/json", json("error", "Tidak dikenal"));
        }
    }

    private boolean pinOk(String pin) {
        try {
            JSONObject pub = new JSONObject(published);
            String hash = pub.optString("pinHash", "");
            if (!hash.isEmpty()) return sha256(pin).equalsIgnoreCase(hash);
            String p = pub.optString("pin", "1234");
            return p.isEmpty() || p.equals(pin);
        } catch (Exception e) { return false; }
    }
    static String sha256(String v) throws Exception {
        byte[] d = MessageDigest.getInstance("SHA-256").digest(v.getBytes("UTF-8"));
        StringBuilder sb = new StringBuilder(); for (byte x : d) sb.append(String.format("%02x", x)); return sb.toString();
    }
    private static byte[] json(String k, String v) throws Exception { return new JSONObject().put(k, v).toString().getBytes("UTF-8"); }
    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream(); int c;
        while ((c = in.read()) != -1) { if (c == '\n') break; if (c != '\r') b.write(c); if (b.size() > 16384) break; }
        return c == -1 && b.size() == 0 ? null : b.toString("UTF-8");
    }
    private static void send(Socket s, int code, String type, byte[] body) throws Exception {
        String st = code == 200 ? "OK" : code == 204 ? "No Content" : code == 403 ? "Forbidden" : code == 404 ? "Not Found" : "Error";
        String h = "HTTP/1.1 " + code + " " + st + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.length +
                "\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nConnection: close\r\n\r\n";
        OutputStream o = s.getOutputStream(); o.write(h.getBytes("UTF-8")); o.write(body); o.flush();
    }
}
