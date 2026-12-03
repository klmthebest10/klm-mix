package com.sayyidinabilal.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Membuka Layar TV otomatis saat Android box dinyalakan. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        try {
            c.startActivity(new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception ignored) {
            // Android 10+ membatasi pembukaan dari latar: jadikan aplikasi ini launcher (layar utama).
        }
    }
}
