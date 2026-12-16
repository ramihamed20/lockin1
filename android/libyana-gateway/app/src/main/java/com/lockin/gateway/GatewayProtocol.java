package com.lockin.gateway;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.PrivateKey;
import java.security.Signature;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class GatewayProtocol {
    static final long RETENTION_SECONDS = 7 * 24 * 3600;
    static final byte[] HEARTBEAT = "{\"type\":\"heartbeat\"}".getBytes(StandardCharsets.UTF_8);
    private static final String EVENT_PATH = "/api/v1/wallet-gateway-pilot/events";
    private static final String LIVE_ENDPOINT = "https://lockin.ly/api/v1/wallet-gateway-live/events";
    private static final Pattern ACK = Pattern.compile(
        "\\{\\s*\"state\"\\s*:\\s*\"(heartbeat|test|unmatched|review|duplicate|matched|auto_approved|manual_approved)\""
            + "\\s*,\\s*\"created\"\\s*:\\s*(true|false)\\s*\\}\\s*");
    private static final Pattern CARRIER_REF = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{3,63}");
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private GatewayProtocol() {}

    static URI endpoint(String value) {
        URI uri = URI.create(value);
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null
            || (!EVENT_PATH.equals(uri.getRawPath()) && !LIVE_ENDPOINT.equals(value))
            || uri.getRawUserInfo() != null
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

    static UUID smsEventId(String fingerprint) {
        if (fingerprint == null || !fingerprint.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("Invalid SMS fingerprint");
        }
        return UUID.nameUUIDFromBytes(
            ("lockin-sms/v1:" + fingerprint).getBytes(StandardCharsets.US_ASCII));
    }

    static byte[] testTransfer(UUID event, long observedAt) {
        return ("{\"type\":\"test_transfer\",\"event_id\":\"" + event
            + "\",\"amount_millimes\":1000,\"occurred_at\":" + observedAt + "}")
            .getBytes(StandardCharsets.UTF_8);
    }

    static byte[] transfer(
        UUID event,
        String senderPhone,
        int amountMillimes,
        long observedAt,
        String carrierReference
    ) {
        String normalized = LibyanaParser.normalizePhone(senderPhone);
        if (normalized == null || amountMillimes < 1000 || amountMillimes > 50000) {
            throw new IllegalArgumentException("Invalid transfer payload");
        }
        StringBuilder json = new StringBuilder(160);
        json.append("{\"type\":\"transfer\",\"event_id\":\"").append(event)
            .append("\",\"sender\":\"").append(normalized)
            .append("\",\"amount_millimes\":").append(amountMillimes)
            .append(",\"occurred_at\":").append(observedAt);
        if (carrierReference != null && !carrierReference.isEmpty()) {
            if (!CARRIER_REF.matcher(carrierReference).matches()) {
                throw new IllegalArgumentException("Invalid carrier reference");
            }
            json.append(",\"carrier_reference\":\"").append(carrierReference).append('"');
        }
        json.append('}');
        return json.toString().getBytes(StandardCharsets.UTF_8);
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
        String state = acknowledgedState(status, payload);
        if (state == null) return false;
        if (expectedState != null) {
            return state.equals(expectedState);
        }
        return !"heartbeat".equals(state) && !"test".equals(state);
    }

    static String acknowledgedState(int status, byte[] payload) {
        if (status != 200 && status != 201) return null;
        Matcher match = ACK.matcher(new String(payload, StandardCharsets.UTF_8));
        if (!match.matches()) return null;
        if (!match.group(2).equals(status == 201 ? "true" : "false")) return null;
        return match.group(1);
    }
}
