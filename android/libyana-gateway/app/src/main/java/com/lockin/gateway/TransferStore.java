package com.lockin.gateway;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;

final class TransferStore extends SQLiteOpenHelper {
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final long RETENTION_MILLIS = GatewayProtocol.RETENTION_SECONDS * 1000L;

    record Observation(int amount, String maskedSender, long receivedAt) {}

    TransferStore(Context context) {
        super(context, "transfer-pilot.db", null, 2);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        createHistory(db);
    }

    private static void createHistory(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE encrypted_observations (fingerprint TEXT PRIMARY KEY NOT NULL, "
            + "received_at INTEGER NOT NULL, nonce BLOB NOT NULL, record BLOB NOT NULL)");
        db.execSQL("CREATE INDEX recent_observations ON encrypted_observations(received_at DESC)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion != 1 || newVersion != 2) throw new IllegalStateException("Unknown history version");
        db.execSQL("PRAGMA secure_delete = ON");
        createHistory(db);
        long cutoff = System.currentTimeMillis() - RETENTION_MILLIS;
        try (Cursor cursor = db.rawQuery("SELECT fingerprint, amount, sender_mask, received_at "
            + "FROM observations WHERE received_at > ? ORDER BY received_at DESC LIMIT 2000",
            new String[]{Long.toString(cutoff)})) {
            while (cursor.moveToNext()) {
                insert(db, cursor.getString(0), cursor.getInt(1), cursor.getString(2), cursor.getLong(3));
            }
        }
        db.execSQL("DROP TABLE observations");
    }

    void record(String fingerprint, LibyanaParser.Transfer transfer, long receivedAt) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            insert(db, fingerprint, transfer.millimes, transfer.maskedSender, receivedAt);
            prune(db, receivedAt);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    private static void insert(SQLiteDatabase db, String fingerprint, int amount, String mask, long receivedAt) {
        try {
            byte[] sender = mask.getBytes(StandardCharsets.UTF_8);
            byte[] payload = ByteBuffer.allocate(Integer.BYTES + sender.length).putInt(amount).put(sender).array();
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, DeviceKeys.historyKey(true));
            cipher.updateAAD(context(fingerprint, receivedAt));
            ContentValues values = new ContentValues();
            values.put("fingerprint", fingerprint);
            values.put("received_at", receivedAt);
            values.put("nonce", cipher.getIV());
            values.put("record", cipher.doFinal(payload));
            db.insertWithOnConflict("encrypted_observations", null, values, SQLiteDatabase.CONFLICT_IGNORE);
        } catch (IOException | GeneralSecurityException failure) {
            throw new IllegalStateException("History encryption unavailable", failure);
        }
    }

    private static void prune(SQLiteDatabase db, long now) {
        db.delete("encrypted_observations", "received_at <= ?", new String[]{Long.toString(now - RETENTION_MILLIS)});
        db.execSQL("DELETE FROM encrypted_observations WHERE fingerprint IN (SELECT fingerprint "
            + "FROM encrypted_observations ORDER BY received_at DESC, fingerprint LIMIT -1 OFFSET 2000)");
    }

    List<Observation> recent() {
        SQLiteDatabase db = getWritableDatabase();
        prune(db, System.currentTimeMillis());
        List<Observation> rows = new ArrayList<>();
        try (Cursor cursor = db.rawQuery("SELECT fingerprint, received_at, nonce, record "
            + "FROM encrypted_observations ORDER BY received_at DESC, fingerprint LIMIT 100", null)) {
            while (cursor.moveToNext()) {
                long receivedAt = cursor.getLong(1);
                Cipher cipher = Cipher.getInstance(CIPHER);
                cipher.init(Cipher.DECRYPT_MODE, DeviceKeys.historyKey(false), new GCMParameterSpec(128, cursor.getBlob(2)));
                cipher.updateAAD(context(cursor.getString(0), receivedAt));
                ByteBuffer payload = ByteBuffer.wrap(cipher.doFinal(cursor.getBlob(3)));
                int amount = payload.getInt();
                byte[] sender = new byte[payload.remaining()];
                payload.get(sender);
                rows.add(new Observation(amount, new String(sender, StandardCharsets.UTF_8), receivedAt));
            }
        } catch (IOException | GeneralSecurityException failure) {
            throw new IllegalStateException("History decryption unavailable", failure);
        }
        return rows;
    }

    int count() {
        try (Cursor cursor = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM encrypted_observations", null)) {
            cursor.moveToFirst();
            return cursor.getInt(0);
        }
    }

    private static byte[] context(String fingerprint, long receivedAt) {
        return (fingerprint + "\n" + receivedAt).getBytes(StandardCharsets.US_ASCII);
    }
}
