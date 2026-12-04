package com.lockin.gateway;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.provider.Telephony;
import android.telephony.SmsMessage;
import java.nio.ByteBuffer;
import java.security.MessageDigest;

public final class TransferReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
        if (!context.getSharedPreferences("pilot", Context.MODE_PRIVATE).getBoolean("armed", false)) return;
        try {
            SmsMessage[] parts = Telephony.Sms.Intents.getMessagesFromIntent(intent);
            if (parts == null || parts.length == 0 || parts.length > 8) return;
            StringBuilder body = new StringBuilder();
            for (SmsMessage part : parts) {
                if (part == null || !"Libyana".equals(part.getOriginatingAddress())) return;
                String text = part.getMessageBody();
                if (text == null || body.length() + text.length() > 512) return;
                body.append(text);
            }
            LibyanaParser.Transfer transfer = LibyanaParser.parse("Libyana", body.toString());
            if (transfer == null) return;
            Bundle extras = intent.getExtras();
            if (extras == null) return;
            Object value = extras.get("pdus");
            if (!(value instanceof Object[])) return;
            Object[] pdus = (Object[]) value;
            if (pdus.length != parts.length) return;
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (Object pdu : pdus) {
                if (!(pdu instanceof byte[])) return;
                byte[] bytes = (byte[]) pdu;
                digest.update(ByteBuffer.allocate(4).putInt(bytes.length).array());
                digest.update(bytes);
            }
            StringBuilder fingerprint = new StringBuilder();
            for (byte b : digest.digest()) fingerprint.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
            long carrierTime = parts[0].getTimestampMillis();
            long receivedAt = System.currentTimeMillis();
            if (carrierTime <= 0 || carrierTime > receivedAt + 300000L) return;
            try (TransferStore store = new TransferStore(context)) {
                store.record(fingerprint.toString(), transfer, carrierTime, receivedAt);
            }
        } catch (Exception ignored) {
            // Fail closed. Never log raw SMS, phone numbers or credentials.
            context.getSharedPreferences("pilot", Context.MODE_PRIVATE).edit()
                .putBoolean("capture_error", true).apply();
        }
    }
}
