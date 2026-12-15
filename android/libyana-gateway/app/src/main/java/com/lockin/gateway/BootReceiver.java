package com.lockin.gateway;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Lightweight restart recovery for personal devices.
 * Reschedules persisted JobScheduler heartbeat and offline queue delivery
 * after reboot or app upgrade when gateway sync is active.
 */
public final class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
            && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }
        if (BuildConfig.GATEWAY_ENDPOINT.isEmpty()) return;
        if (GatewayJobs.preferences(context).getBoolean("active", false)) {
            GatewayJobs.start(context.getApplicationContext());
        }
    }
}
