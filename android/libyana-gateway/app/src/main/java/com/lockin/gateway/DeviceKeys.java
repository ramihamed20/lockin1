package com.lockin.gateway;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.IOException;
import java.math.BigInteger;
import java.security.GeneralSecurityException;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

final class DeviceKeys {
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String SIGNER = "lockin.gateway.lab.signer.v1";
    private static final String OUTBOX = "lockin.gateway.lab.outbox.v1";
    private static final String HISTORY = "lockin.gateway.history.v1";

    private DeviceKeys() {}

    static synchronized String enrollmentPoint() throws GeneralSecurityException, IOException {
        KeyStore store = load();
        if (!store.containsAlias(SIGNER)) {
            KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER);
            generator.initialize(new KeyGenParameterSpec.Builder(SIGNER, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256).build());
            generator.generateKeyPair();
        }
        ECPublicKey key = (ECPublicKey) store.getCertificate(SIGNER).getPublicKey();
        return "04" + coordinate(key.getW().getAffineX()) + coordinate(key.getW().getAffineY());
    }

    static PrivateKey signer() throws GeneralSecurityException, IOException {
        PrivateKey key = (PrivateKey) load().getKey(SIGNER, null);
        if (key == null) throw new GeneralSecurityException("Enrollment key unavailable");
        return key;
    }

    static synchronized SecretKey outboxKey(boolean create) throws GeneralSecurityException, IOException {
        return aesKey(OUTBOX, create);
    }

    static synchronized SecretKey historyKey(boolean create) throws GeneralSecurityException, IOException {
        return aesKey(HISTORY, create);
    }

    private static SecretKey aesKey(String alias, boolean create) throws GeneralSecurityException, IOException {
        KeyStore store = load();
        if (create && !store.containsAlias(alias)) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
            generator.init(new KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
            generator.generateKey();
        }
        SecretKey key = (SecretKey) store.getKey(alias, null);
        if (key == null) throw new GeneralSecurityException("Encryption key unavailable");
        return key;
    }

    private static KeyStore load() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        return store;
    }

    private static String coordinate(BigInteger value) {
        String digits = value.toString(16);
        return String.format(java.util.Locale.ROOT, "%64s", digits).replace(' ', '0');
    }
}
