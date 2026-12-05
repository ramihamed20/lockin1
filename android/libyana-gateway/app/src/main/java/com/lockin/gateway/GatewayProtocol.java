package com.lockin.gateway;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.PrivateKey;
import java.security.Signature;
import java.util.UUID;
import java.util.regex.Pattern;

final class GatewayProtocol {
    static final long RETENTION_SECONDS = 7 * 24 * 3600;
    static final byte[] HEARTBEAT = "{\"type\":\"heartbeat\"}".getBytes(StandardCharsets.UTF_8);
    private static final String EVENT_PATH = "/api/v1/wallet-gateway-pilot/events";
    private static final Pattern ACK = Pattern.compile(
        "\\{\\s*\"state\"\\s*:\\s*\"(heartbeat|test)\"\\s*,\\s*"
            + "\"created\"\\s*:\\s*(true|false)\\s*\\}\\s*");
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private GatewayProtocol() {}

    static URI endpoint(String value) {
        URI uri = URI.create(value);
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null
            || !EVENT_PATH.equals(uri.getRawPath()) || uri.getRawUserInfo() != null
            || uri.getRawQuery() != null || uri.getRawFragment() != null
            || uri.getPort() == 0 || uri.getPort() > 65535) {
            throw new IllegalArgumentException("Invalid HTTPS endpoint");
        }
        return uri;
    }

    static UUID device(String value) {
        UUID uuid = UUID.fromString(value);
        if (!uuid.toString().equals(value)) throw new IllegalArgumentException("Invalid device ID");
        return uuid;
    }

    static byte[] testTransfer(UUID event, long observedAt) {
        return ("{\"type\":\"test_transfer\",\"event_id\":\"" + event
            + "\",\"amount_millimes\":1000,\"occurred_at\":" + observedAt + "}")
            .getBytes(StandardCharsets.UTF_8);
    }

    static String sign(PrivateKey key, UUID device, long issuedAt, byte[] body)
        throws GeneralSecurityException {
        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(key);
        signer.update(("lockin-gateway/v1\n" + device + "\n" + issuedAt + "\n")
            .getBytes(StandardCharsets.US_ASCII));
        signer.update(body);
        return hex(signer.sign());
    }

    static String hex(byte[] bytes) {
        char[] buffer = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            buffer[i * 2] = HEX[(bytes[i] & 0xff) >>> 4];
            buffer[i * 2 + 1] = HEX[bytes[i] & 0x0f];
        }
        return new String(buffer);
    }

    static boolean acknowledged(int status, byte[] payload, String expectedState) {
        if (status != 200 && status != 201) return false;
        var match = ACK.matcher(new String(payload, StandardCharsets.UTF_8));
        return match.matches() && match.group(1).equals(expectedState)
            && match.group(2).equals(status == 201 ? "true" : "false");
    }
}
