package com.lockin.gateway;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;

final class GatewayQueue extends SQLiteOpenHelper {
    private static final int LIMIT = 200;
    private static final String CIPHER = "AES/GCM/NoPadding";

    GatewayQueue(Context context) { super(context, "gateway-lab-outbox.db", null, 1); }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE pending (id TEXT PRIMARY KEY NOT NULL, binding TEXT NOT NULL, "
            + "created INTEGER NOT NULL, nonce BLOB NOT NULL, body BLOB NOT NULL)");
        db.execSQL("CREATE INDEX pending_delivery ON pending(binding, created, id)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Explicit outbox migration required");
    }

    boolean enqueue(String binding, long now) throws IOException, GeneralSecurityException {
        UUID id = UUID.randomUUID();
        return enqueuePayload(binding, id, now, GatewayProtocol.testTransfer(id, now));
    }

    boolean enqueueTransfer(
        String binding,
        LibyanaParser.Transfer transfer,
        long observedAtSeconds,
        String fingerprint
    ) throws IOException, GeneralSecurityException {
        UUID id = GatewayProtocol.smsEventId(fingerprint);
        byte[] payload = GatewayProtocol.transfer(
            id,
            transfer.senderPhone,
            transfer.millimes,
            observedAtSeconds,
            transfer.carrierReference
        );
        return enqueuePayload(binding, id, observedAtSeconds, payload);
    }

    private boolean enqueuePayload(String binding, UUID id, long now, byte[] plaintext)
        throws IOException, GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, DeviceKeys.outboxKey(true));
        cipher.updateAAD(authenticatedContext(binding, id.toString()));
        ContentValues values = new ContentValues();
        values.put("id", id.toString());
        values.put("binding", binding);
        values.put("created", now);
        values.put("nonce", cipher.getIV());
        values.put("body", cipher.doFinal(plaintext));
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            discardExpired(System.currentTimeMillis() / 1000L);
            try (Cursor existing = db.query("pending", new String[]{"binding"}, "id = ?",
                new String[]{id.toString()}, null, null, null)) {
                if (existing.moveToFirst()) {
                    boolean sameBinding = binding.equals(existing.getString(0));
                    db.setTransactionSuccessful();
                    return sameBinding;
                }
            }
            if (count() >= LIMIT) return false;
            db.insertOrThrow("pending", null, values);
            db.setTransactionSuccessful();
            return true;
        } finally {
            db.endTransaction();
        }
    }

    void discardExpired(long now) {
        getWritableDatabase().delete("pending", "created <= ?",
            new String[]{Long.toString(now - GatewayProtocol.RETENTION_SECONDS)});
    }

    int count() {
        try (Cursor cursor = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM pending", null)) {
            cursor.moveToFirst();
            return cursor.getInt(0);
        }
    }

    Item next(String binding) throws IOException, GeneralSecurityException {
        try (Cursor cursor = getReadableDatabase().query("pending", new String[]{"id", "nonce", "body"},
            "binding = ?", new String[]{binding}, null, null, "created, id", "1")) {
            if (!cursor.moveToFirst()) return null;
            String id = cursor.getString(0);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, DeviceKeys.outboxKey(false), new GCMParameterSpec(128, cursor.getBlob(1)));
            cipher.updateAAD(authenticatedContext(binding, id));
            return new Item(id, cipher.doFinal(cursor.getBlob(2)));
        }
    }

    void delivered(String binding, String id) {
        getWritableDatabase().delete("pending", "binding = ? AND id = ?", new String[]{binding, id});
    }

    private static byte[] authenticatedContext(String binding, String id) {
        return (binding + "\n" + id).getBytes(StandardCharsets.UTF_8);
    }

    static final class Item {
        final String id;
        final byte[] body;

        Item(String id, byte[] body) { this.id = id; this.body = body; }

        boolean isSyntheticProbe() {
            String text = new String(body, StandardCharsets.UTF_8);
            return text.contains("\"type\":\"test_transfer\"");
        }
    }
}
