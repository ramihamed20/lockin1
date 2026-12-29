package com.lockin.gateway;

import android.content.Context;
import android.content.SharedPreferences;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.net.URI;
import java.text.DateFormat;
import java.util.Date;
import java.util.UUID;

final class GatewaySetupView extends LinearLayout {
    private final SharedPreferences prefs;
    private final TextView status;
    private final EditText device;
    private final Button send;
    private final boolean production = BuildConfig.GATEWAY_ENDPOINT.equals("https://lockin.ly/api/v1/wallet-gateway-live/events");
    private final Button pause;

    GatewaySetupView(Context context) {
        super(context);
        prefs = GatewayJobs.preferences(context);
        setOrientation(VERTICAL);
        TextView heading = line(production ? "الاتصال بخادم Production" : "الاتصال التجريبي بالخادم");
        heading.setTextSize(19);
        line(production ? "يرسل رسائل تحويل ليبيانا المرصودة إلى Lock-in للمراجعة. لا يعتمد الرصيد من الهاتف." : "يرسل اتصال الاختبار نبضات وأحداثًا اصطناعية. تبقى رسائل الهاتف في الالتقاط المحلي.");
        TextView enrollment = line("");
        enrollment.setTextIsSelectable(true);
        enrollment.setTextDirection(TEXT_DIRECTION_LTR);
        Button export = button("عرض مفتاح التسجيل العام");
        export.setOnClickListener(view -> {
            export.setEnabled(false);
            new Thread(() -> {
                String key;
                try { key = DeviceKeys.enrollmentPoint(); }
                catch (Exception failure) { key = "تعذّر إنشاء مفتاح الجهاز."; }
                String content = key;
                export.post(() -> { enrollment.setText(content); export.setEnabled(true); });
            }, "gateway-enrollment").start();
        });
        line("معرّف الجهاز من إدارة Lock-in");
        device = new EditText(context);
        device.setSingleLine(true);
        device.setTextDirection(TEXT_DIRECTION_LTR);
        device.setContentDescription("معرّف الجهاز من إدارة Lock-in");
        device.setText(prefs.getString("device_id", ""));
        addView(device);
        Button activate = button("حفظ المعرّف وتشغيل الاتصال");
        activate.setOnClickListener(view -> activate());
        send = button("إرسال رصد اصطناعي");
        send.setOnClickListener(view -> enqueue());
        if (production) send.setVisibility(android.view.View.GONE);
        pause = button("إيقاف الاتصال");
        pause.setOnClickListener(view -> { GatewayJobs.pause(context); refresh(); });
        status = line("");
        refresh();
    }

    private void activate() {
        try (GatewayQueue queue = new GatewayQueue(getContext())) {
            URI endpoint = GatewayProtocol.endpoint(BuildConfig.GATEWAY_ENDPOINT);
            String id = GatewayProtocol.device(device.getText().toString().trim()).toString();
            String nextBinding = GatewayJobs.binding(endpoint, UUID.fromString(id));
            if (!nextBinding.equals(prefs.getString("binding", nextBinding)) && queue.count() != 0) {
                status.setText("عالج الأحداث المعلّقة قبل تغيير التسجيل.");
                return;
            }
            if (!prefs.edit().putString("device_id", id).putString("binding", nextBinding)
                .putBoolean("active", true).putString("status", "pending").commit()) {
                status.setText("تعذّر حفظ المعرّف.");
                return;
            }
            GatewayJobs.start(getContext());
            refresh();
        } catch (RuntimeException error) {
            status.setText("تحقق من معرّف التسجيل وإعداد الخادم.");
        }
    }

    private void enqueue() {
        if (production || !prefs.getBoolean("active", false)) return;
        send.setEnabled(false);
        Context app = getContext().getApplicationContext();
        new Thread(() -> {
            try (GatewayQueue queue = new GatewayQueue(app)) {
                boolean saved = queue.enqueue(prefs.getString("binding", ""), System.currentTimeMillis() / 1000L);
                prefs.edit().putString("status", saved ? "pending" : "queue_full").apply();
                if (saved && prefs.getBoolean("active", false)) GatewayJobs.deliver(app);
            } catch (Exception failure) {
                prefs.edit().putString("status", "device_error").apply();
            }
            status.post(this::refresh);
        }, "gateway-test-event").start();
    }

    void refresh() {
        boolean active = prefs.getBoolean("active", false);
        send.setEnabled(active && !production);
        pause.setEnabled(active);
        String state = !active ? "الاتصال متوقف" : switch (prefs.getString("status", "")) {
            case "online" -> "استجاب الخادم";
            case "network_retry" -> "الخادم غير متاح. إعادة المحاولة مجدولة.";
            case "needs_review" -> "رفض الخادم الطلب. تحقق من التسجيل والساعة.";
            case "queue_full" -> "قائمة الانتظار ممتلئة.";
            case "schedule_failed", "device_error" -> "تعذّر تشغيل الاتصال. افحص إعدادات الجهاز.";
            default -> "بانتظار الاتصال";
        };
        long last = prefs.getLong("last_ack", 0);
        String lastSeen = last == 0 ? "" : "\nآخر استجابة " + DateFormat.getDateTimeInstance().format(new Date(last));
        String autoCredit = prefs.getString("server_auto_credit", "");
        String autoLine = autoCredit.isEmpty() ? "" :
            ("\nالاعتماد التلقائي في الخادم: " + ("on".equals(autoCredit) ? "مفعّل" : "متوقف (يدوي فقط)"));
        String lastEvent = prefs.getString("last_event_state", "");
        String eventLine = lastEvent.isEmpty() ? "" : ("\nآخر حالة متزامنة: " + lastEvent);
        try (GatewayQueue queue = new GatewayQueue(getContext())) {
            queue.discardExpired(System.currentTimeMillis() / 1000L);
            status.setText(state + lastSeen + autoLine + eventLine + "\nأحداث معلّقة " + queue.count());
        } catch (RuntimeException error) {
            status.setText(state + "\nتعذر قراءة قائمة الأحداث.");
        }
    }

    private TextView line(String text) {
        TextView label = new TextView(getContext());
        label.setText(text);
        addView(label);
        return label;
    }

    private Button button(String text) {
        Button control = new Button(getContext());
        control.setText(text);
        control.setAllCaps(false);
        addView(control);
        return control;
    }
}
