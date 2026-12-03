// Peluncur Windows untuk website masjid (Layar TV Masjid & Aplikasi Masjid).
// Alamat masjid diisi sekali (halaman setup lokal), lalu dibuka di Microsoft Edge / Chrome:
//   tv  : layar penuh (kiosk), suara adzan otomatis, layar tidak tidur, jalan otomatis saat Windows menyala
//   app : jendela aplikasi biasa
// Tahan SHIFT saat membuka aplikasi untuk mengganti alamat masjid.
package main

import (
	"encoding/json"
	"fmt"
	"html"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var (
	mode    = "tv"              // diisi -ldflags "-X main.mode=app"
	appName = "Layar TV Masjid" // diisi -ldflags
)

type config struct {
	URL       string `json:"url"`
	AutoStart bool   `json:"autostart"`
}

func cfgPath() string {
	d := filepath.Join(os.Getenv("AppData"), "KLM")
	os.MkdirAll(d, 0o755)
	return filepath.Join(d, "masjid-"+mode+".json")
}
func loadCfg() config {
	var c config
	b, err := os.ReadFile(cfgPath())
	if err == nil {
		json.Unmarshal(b, &c)
	}
	return c
}
func saveCfg(c config) { b, _ := json.MarshalIndent(c, "", " "); os.WriteFile(cfgPath(), b, 0o644) }

var domRe = regexp.MustCompile(`^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?(/.*)?$`)

func normalize(in string) string {
	s := strings.TrimSpace(strings.ToLower(in))
	s = strings.TrimPrefix(strings.TrimPrefix(s, "https://"), "http://")
	s = strings.TrimRight(s, "/")
	if !domRe.MatchString(s) {
		return ""
	}
	u := "https://" + s
	if mode == "tv" && !strings.Contains(s, "/tv") {
		u += "/tv/"
	} else if !strings.Contains(s, "/") {
		u += "/"
	}
	return u
}

const page = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>%s</title>
<style>html,body{margin:0;height:100%%;font-family:'Segoe UI',system-ui,sans-serif;background:radial-gradient(ellipse at 50%% 30%%,%s,#050b18 75%%);color:#fff}
.w{height:100%%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:30px;box-sizing:border-box}
h1{font-size:34px;margin:0 0 8px}p{color:#c8d2ec;max-width:620px;margin:0 0 22px;font-size:16px}
input{font-size:22px;padding:14px 18px;border-radius:12px;border:3px solid #ffd75a;background:#0b1630;color:#fff;width:min(560px,90vw);text-align:center;outline:none}
button{font-size:19px;margin-top:18px;padding:13px 38px;border-radius:12px;border:0;background:#ffd75a;color:#0b1630;font-weight:800;cursor:pointer}
label{margin-top:16px;color:#c8d2ec;font-size:15px}.e{color:#ffb4b4;margin-top:12px;min-height:20px}small{margin-top:26px;color:#8e9bbd}</style></head>
<body><div class="w"><h1>🕌 %s</h1><p>Masukkan alamat website masjid Anda (dari pengurus / penjual), misalnya <b>masjidku.com</b>. Cukup sekali.</p>
<form method="post" action="/simpan"><input name="u" value="%s" placeholder="masjidku.com" autofocus autocomplete="off"><br>%s<br><button>Simpan &amp; Buka</button></form>
<div class="e">%s</div><small>Ganti alamat nanti: tahan tombol SHIFT saat membuka aplikasi.%s</small></div></body></html>`

func main() {
	keepAwake := mode == "tv"
	c := loadCfg()
	if c.URL != "" && !shiftHeld() && !hasArg("--setup") {
		launch(c, keepAwake)
		return
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fatal("Tidak bisa membuka halaman setup: " + err.Error())
	}
	base := "http://" + ln.Addr().String() + "/"
	done := make(chan config, 1)
	mux := http.NewServeMux()
	color := "#163062"
	if mode == "app" {
		color = "#0f5132"
	}
	render := func(w http.ResponseWriter, val, errMsg string) {
		extra, tip := "", ""
		if mode == "tv" {
			chk := "checked"
			if c.URL != "" && !c.AutoStart {
				chk = ""
			}
			extra = `<label><input type="checkbox" name="auto" ` + chk + ` style="width:auto;transform:scale(1.4);margin-right:8px">Tampil otomatis saat Windows menyala</label>`
			tip = " Keluar dari layar penuh: Alt+F4."
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprintf(w, page, appName, color, appName, html.EscapeString(val), extra, html.EscapeString(errMsg), tip)
	}
	cur := strings.TrimSuffix(strings.TrimPrefix(c.URL, "https://"), "/tv/")
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { render(w, cur, "") })
	mux.HandleFunc("/simpan", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		u := normalize(r.FormValue("u"))
		if u == "" {
			render(w, r.FormValue("u"), "Alamat tidak valid. Contoh: masjidku.com")
			return
		}
		nc := config{URL: u, AutoStart: r.FormValue("auto") != ""}
		saveCfg(nc)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprintf(w, `<meta http-equiv="refresh" content="1;url=%s"><body style="background:#050b18;color:#fff;font:20px Segoe UI;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">Membuka %s …</body>`, html.EscapeString(u), html.EscapeString(u))
		select {
		case done <- nc:
		default:
		}
	})
	go http.Serve(ln, mux)
	cmd := openBrowser(base, mode == "tv")
	select {
	case nc := <-done:
		setAutoStart(nc.AutoStart && mode == "tv")
		time.Sleep(1500 * time.Millisecond)
		if keepAwake {
			stayAwake()
		}
		if cmd != nil {
			cmd.Wait()
		} else {
			time.Sleep(5 * time.Second)
		}
	case <-time.After(30 * time.Minute):
	}
}

func launch(c config, keepAwake bool) {
	if _, err := url.Parse(c.URL); err != nil {
		fatal("Alamat tersimpan rusak. Tahan SHIFT saat membuka aplikasi untuk mengisi ulang.")
	}
	if mode == "tv" {
		setAutoStart(c.AutoStart)
	}
	cmd := openBrowser(c.URL, mode == "tv")
	if keepAwake {
		stayAwake()
		if cmd != nil {
			cmd.Wait()
		}
	}
}

func hasArg(a string) bool {
	for _, x := range os.Args[1:] {
		if x == a {
			return true
		}
	}
	return false
}
