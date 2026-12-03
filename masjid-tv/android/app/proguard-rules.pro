# Jembatan JavaScript (window.MasjidTV) harus tetap ada setelah diperkecil.
-keepclassmembers class com.sayyidinabilal.tv.MainActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
