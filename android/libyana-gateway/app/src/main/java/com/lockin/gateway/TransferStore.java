package com.lockin.gateway;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

final class TransferStore extends SQLiteOpenHelper {
    TransferStore(Context context) { super(context, "transfer-pilot.db", null, 1); }
    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE observations (fingerprint TEXT PRIMARY KEY, amount INTEGER NOT NULL CHECK(amount BETWEEN 1000 AND 50000), sender_mask TEXT NOT NULL, carrier_time INTEGER NOT NULL, received_at INTEGER NOT NULL)");
    }
    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Explicit migration required");
    }
    boolean record(String fingerprint, LibyanaParser.Transfer t, long carrierTime, long receivedAt) {
        ContentValues values = new ContentValues();
        values.put("fingerprint", fingerprint);
        values.put("amount", t.millimes);
        values.put("sender_mask", t.maskedSender);
        values.put("carrier_time", carrierTime);
        values.put("received_at", receivedAt);
        return getWritableDatabase().insertWithOnConflict("observations", null, values,
            SQLiteDatabase.CONFLICT_IGNORE) != -1;
    }
    Cursor recent() {
        return getReadableDatabase().query("observations",
            new String[]{"amount", "sender_mask", "received_at"}, null, null, null, null,
            "received_at DESC", "100");
    }
    int count() {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM observations", null)) {
            c.moveToFirst(); return c.getInt(0);
        }
    }
}
