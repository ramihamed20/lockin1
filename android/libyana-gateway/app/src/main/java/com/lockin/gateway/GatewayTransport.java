package com.lockin.gateway;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.security.GeneralSecurityException;
import java.security.PrivateKey;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;

final class GatewayTransport {
    enum Result { ACCEPTED, UNREACHABLE, NEEDS_REVIEW }

    private GatewayTransport() {}

    static Result send(URI endpoint, UUID device, PrivateKey key, byte[] body, String expectedState)
        throws GeneralSecurityException {
        long issued = System.currentTimeMillis() / 1000L;
        String signature = GatewayProtocol.sign(key, device, issued, body);
        HttpsURLConnection connection = null;
        try {
            connection = (HttpsURLConnection) endpoint.toURL().openConnection();
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("X-Wallet-Gateway-Device", device.toString());
            connection.setRequestProperty("X-Wallet-Gateway-Issued-At", Long.toString(issued));
            connection.setRequestProperty("X-Wallet-Gateway-Signature", signature);
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(body.length);
            try (OutputStream output = connection.getOutputStream()) { output.write(body); }
            int status = connection.getResponseCode();
            if (status == 429 || status >= 500) return Result.UNREACHABLE;
            if (status != 200 && status != 201) return Result.NEEDS_REVIEW;
            try (InputStream input = connection.getInputStream()) {
                return GatewayProtocol.acknowledged(status, acknowledgement(input), expectedState)
                    ? Result.ACCEPTED : Result.NEEDS_REVIEW;
            }
        } catch (IOException networkFailure) {
            return Result.UNREACHABLE;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static byte[] acknowledgement(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[256];
        int read;
        while ((read = input.read(buffer)) != -1) {
            if (output.size() + read > 512) return new byte[0];
            output.write(buffer, 0, read);
        }
        return output.toByteArray();
    }
}
