package com.lockin.gateway;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import java.io.IOException;
import java.net.URI;
import java.security.GeneralSecurityException;
import java.security.PrivateKey;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public final class GatewayJobs extends JobService {
    private static final int HEARTBEAT_JOB = 41001;
    private static final int DELIVERY_JOB = 41002;
    private static final int DELIVERY_LIMIT = 8;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<Integer, Run> running = new HashMap<>();

    private static final class Run { Future<?> task; }

    static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("gateway-lab", Context.MODE_PRIVATE);
    }

    static String binding(URI endpoint, UUID device) { return endpoint + "\n" + device; }

    static void start(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null) return;
        if (scheduler.getPendingJob(HEARTBEAT_JOB) == null) {
            recordSchedule(context, scheduler.schedule(builder(context, HEARTBEAT_JOB)
                .setPeriodic(JobInfo.getMinPeriodMillis()).build()));
        }
        deliver(context);
    }

    static void deliver(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null) return;
        if (scheduler.getPendingJob(DELIVERY_JOB) == null) {
            recordSchedule(context, scheduler.schedule(builder(context, DELIVERY_JOB)
                .setBackoffCriteria(30_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL).build()));
        }
    }

    static void pause(Context context) {
        preferences(context).edit().putBoolean("active", false).commit();
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler != null) {
            scheduler.cancel(HEARTBEAT_JOB);
            scheduler.cancel(DELIVERY_JOB);
        }
    }

    private static void recordSchedule(Context context, int result) {
        if (result != JobScheduler.RESULT_SUCCESS) {
            preferences(context).edit().putString("status", "schedule_failed").apply();
        }
    }

    private static JobInfo.Builder builder(Context context, int job) {
        return new JobInfo.Builder(job, new ComponentName(context, GatewayJobs.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true);
    }

    @Override public boolean onStartJob(JobParameters params) {
        int id = params.getJobId();
        Run run = new Run();
        cancel(running.put(id, run));
        run.task = worker.submit(() -> {
            boolean retry = sendPending();
            main.post(() -> {
                if (running.get(id) == run) {
                    running.remove(id);
                    boolean delivery = id == DELIVERY_JOB;
                    jobFinished(params, delivery && retry);
                    if (!delivery && retry) deliver(this);
                }
            });
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        cancel(running.remove(params.getJobId()));
        return params.getJobId() == DELIVERY_JOB && preferences(this).getBoolean("active", false);
    }

    private static void cancel(Run run) {
        if (run != null && run.task != null) run.task.cancel(true);
    }

    @Override public void onDestroy() {
        worker.shutdownNow();
        running.clear();
        super.onDestroy();
    }

    private boolean sendPending() {
        SharedPreferences prefs = preferences(this);
        if (!isActive(prefs) || BuildConfig.GATEWAY_ENDPOINT.isEmpty()) return false;
        try (GatewayQueue queue = new GatewayQueue(this)) {
            URI endpoint = GatewayProtocol.endpoint(BuildConfig.GATEWAY_ENDPOINT);
            UUID device = GatewayProtocol.device(prefs.getString("device_id", ""));
            String binding = binding(endpoint, device);
            PrivateKey key = DeviceKeys.signer();
            queue.discardExpired(System.currentTimeMillis() / 1000L);
            GatewayTransport.Response heartbeat = GatewayTransport.send(endpoint, device, key,
                GatewayProtocol.HEARTBEAT, "heartbeat");
            if (heartbeat.result != GatewayTransport.Result.ACCEPTED) {
                return retain(prefs, heartbeat.result);
            }
            SharedPreferences.Editor editor = prefs.edit()
                .putLong("last_ack", System.currentTimeMillis())
                .putString("status", "online");
            if (heartbeat.autoCreditStatus != null) {
                editor.putString("server_auto_credit", heartbeat.autoCreditStatus);
            }
            editor.apply();
            for (int sent = 0; sent < DELIVERY_LIMIT && isActive(prefs); sent++) {
                GatewayQueue.Item item = queue.next(binding);
                if (item == null) return false;
                String expectedState = item.isSyntheticProbe() ? "test" : null;
                GatewayTransport.Response response = GatewayTransport.send(
                    endpoint, device, key, item.body, expectedState
                );
                if (response.result != GatewayTransport.Result.ACCEPTED) {
                    return retain(prefs, response.result);
                }
                queue.delivered(binding, item.id);
                SharedPreferences.Editor sync = prefs.edit();
                if (response.state != null) sync.putString("last_event_state", response.state);
                if (response.autoCreditStatus != null) {
                    sync.putString("server_auto_credit", response.autoCreditStatus);
                }
                sync.apply();
            }
            return isActive(prefs) && queue.next(binding) != null;
        } catch (GeneralSecurityException | IOException | RuntimeException failure) {
            prefs.edit().putString("status", "device_error").apply();
            return false;
        }
    }

    private static boolean isActive(SharedPreferences prefs) {
        return prefs.getBoolean("active", false) && !Thread.currentThread().isInterrupted();
    }

    private static boolean retain(SharedPreferences prefs, GatewayTransport.Result result) {
        boolean retry = result == GatewayTransport.Result.UNREACHABLE;
        prefs.edit().putString("status", retry ? "network_retry" : "needs_review").apply();
        return retry;
    }
}
