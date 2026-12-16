package com.lockin.gateway;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public final class MainActivity extends Activity {
    private SharedPreferences prefs;
    private TextView status, count, history;
    private Button toggle;
    private GatewaySetupView lab;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable refreshLoop = new Runnable() {
        @Override public void run() {
            refresh();
            handler.postDelayed(this, 3000);
        }
    };
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private TextView label(String content, int size, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(content);
        text.setTextSize(size);
        text.setTextColor(color);
        text.setGravity(Gravity.START);
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }
    private void add(LinearLayout root, View view, int gap) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
        p.bottomMargin = dp(gap); root.addView(view, p);
    }
    private Button button(String title) {
        Button b = new Button(this); b.setText(title); b.setAllCaps(false);
        return b;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        prefs = getSharedPreferences("pilot", Context.MODE_PRIVATE);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.rgb(242, 246, 250));
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setPadding(dp(20), dp(24), dp(20), dp(24));
        scroll.addView(root);
        scroll.setOnApplyWindowInsetsListener((v, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            } else {
                v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        add(root, label("Lock-in Gateway", 28, 0xff10233e, true), 6);
        add(root, label(BuildConfig.GATEWAY_ENDPOINT.equals("https://lockin.ly/api/v1/wallet-gateway-live/events")
            ? "ليبيانا • Production (استقبال فقط)" : "ليبيانا • بوابة الدفع الهجين (Staging)",
            16, 0xff52657a, false), 14);
        add(root, label("يعمل التطبيق بخفة في الخلفية ولا يقرأ أو يحفظ أو يرسل أي رسائل شخصية غير رسائل تحويل رصيد ليبيانا الواردة.", 14, 0xff263b54, false), 14);
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(16), dp(16), dp(16), dp(16));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.WHITE); bg.setCornerRadius(dp(18)); panel.setBackground(bg);
        status = label("", 18, 0xff173e6d, true); add(panel, status, 10);
        count = label("", 16, 0xff263b54, false); add(panel, count, 10);
        toggle = button("تفعيل الالتقاط"); add(panel, toggle, 8);
        toggle.setOnClickListener(v -> {
            if (prefs.getBoolean("armed", false)) {
                prefs.edit().putBoolean("armed", false).commit(); refresh(); return;
            }
            if (!hasPermission()) {
                requestPermissions(new String[]{Manifest.permission.RECEIVE_SMS}, 101);
                return;
            }
            arm();
        });
        Button battery = button("إعدادات تحسين البطارية (موصى به للهاتف الشخصي)");
        battery.setOnClickListener(v -> openBatterySettings());
        add(panel, battery, 6);
        add(panel, label("التعليمات: 1) امنح صلاحية استقبال SMS. 2) استثنِ Lock-in Gateway من تحسين البطارية لضمان الإرسال التلقائي بعد إعادة التشغيل.", 13, 0xff52657a, false), 0);
        add(root, panel, 20);
        add(root, label("التحويلات المرصودة (آخر 100)", 18, 0xff10233e, true), 8);
        history = label("", 15, 0xff263b54, false);
        history.setLineSpacing(dp(4), 1);
        add(root, history, 16);
        add(root, label("المبالغ المعروضة رصد محلي يحتاج إلى إثبات تسوية مستقل.", 13, 0xff52657a, false), 8);
        if (!BuildConfig.GATEWAY_ENDPOINT.isEmpty()) {
            lab = new GatewaySetupView(this);
            add(root, lab, 16);
        }
        setContentView(scroll);
        scroll.requestApplyInsets();
    }
    private boolean hasPermission() {
        return checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED;
    }
    private boolean isBatteryExempt() {
        android.os.PowerManager pm = getSystemService(android.os.PowerManager.class);
        return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
    }
    private void openBatterySettings() {
        try {
            startActivity(new android.content.Intent(
                android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS
            ));
        } catch (RuntimeException ignored) {
            // Fallback silently on devices without this settings intent.
        }
    }
    private void arm() {
        if (hasPermission()) prefs.edit().putBoolean("armed", true).remove("capture_error").commit();
        refresh();
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == 101) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) arm();
            else refresh();
        }
    }
    @Override protected void onResume() {
        super.onResume();
        if (lab != null && GatewayJobs.preferences(this).getBoolean("active", false)) {
            GatewayJobs.start(this);
        }
        handler.post(refreshLoop);
    }
    @Override protected void onPause() { handler.removeCallbacks(refreshLoop); super.onPause(); }
    private void refresh() {
        if (lab != null) lab.refresh();
        boolean permission = hasPermission();
        boolean armed = prefs.getBoolean("armed", false);
        if (!permission && armed) {
            prefs.edit().putBoolean("armed", false).commit();
            armed = false;
        }
        String state = !permission ? "صلاحية استقبال SMS غير متاحة" :
            armed ? "الالتقاط المحلي مفعّل" : "الالتقاط متوقف";
        state += isBatteryExempt() ? "\nالبطارية: مستثنى من التقييد ✓" : "\nالبطارية: يُنصح بالاستثناء من تحسين البطارية";
        if (prefs.getBoolean("capture_error", false)) state += "\nحدث خطأ سابق أثناء الالتقاط";
        status.setText(state);
        toggle.setText(armed ? "إيقاف الالتقاط" : "تفعيل الالتقاط");
        try (TransferStore store = new TransferStore(this)) {
            StringBuilder output = new StringBuilder();
            SimpleDateFormat date = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US);
            for (TransferStore.Observation observation : store.recent()) {
                int amount = observation.amount();
                output.append(String.format(Locale.US, "%d.%03d LYD", amount / 1000, amount % 1000))
                    .append("  |  ").append(observation.maskedSender()).append("\n")
                    .append(date.format(new Date(observation.receivedAt()))).append("  •  رصد محلي\n\n");
            }
            count.setText("المشاهدات المحفوظة: " + store.count());
            history.setText(output.length() == 0 ? "لا توجد تحويلات مرصودة بعد." : output.toString());
        } catch (RuntimeException ignored) {
            count.setText("تعذر فتح السجل المحلي");
            history.setText("");
        }
    }
}
