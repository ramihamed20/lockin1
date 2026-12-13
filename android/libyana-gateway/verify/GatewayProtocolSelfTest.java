package com.lockin.gateway;

import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.HexFormat;
import java.util.UUID;

/** Standalone contract checks using the JDK, with no APK or Android SDK needed. */
public final class GatewayProtocolSelfTest {
    public static void main(String[] args) throws Exception {
        String base = "https://wallet.example.test/api/v1/wallet-gateway-pilot/events";
        check(GatewayProtocol.endpoint(base).toString().equals(base));
        reject(() -> GatewayProtocol.endpoint(base.replace("https://", "http://")));
        reject(() -> GatewayProtocol.endpoint(base + "?alternate=host"));
        reject(() -> GatewayProtocol.endpoint(base.replace("wallet", "operator@wallet")));
        reject(() -> GatewayProtocol.endpoint(base + "/"));

        UUID id = GatewayProtocol.device("e81f1509-cc7a-4661-951f-de85a046b6d0");
        reject(() -> GatewayProtocol.device("1-2-3-4-5"));
        UUID observation = UUID.fromString("94a839d2-7a73-49fd-86d0-39270fbf26f5");
        long original = 1796383852L;
        byte[] body = GatewayProtocol.testTransfer(observation, original);
        check(new String(body, StandardCharsets.UTF_8).equals(
            "{\"type\":\"test_transfer\",\"event_id\":\"94a839d2-7a73-49fd-86d0-39270fbf26f5\","
                + "\"amount_millimes\":1000,\"occurred_at\":1796383852}"));

        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        var keys = generator.generateKeyPair();
        for (long issued : new long[]{original, original + 15}) {
            String signature = GatewayProtocol.sign(keys.getPrivate(), id, issued, body);
            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(keys.getPublic());
            verifier.update(("lockin-gateway/v1\n" + id + "\n" + issued + "\n")
                .getBytes(StandardCharsets.US_ASCII));
            verifier.update(body);
            check(verifier.verify(HexFormat.of().parseHex(signature)));
        }
        check(GatewayProtocol.acknowledged(201, bytes("{\"state\":\"test\",\"created\":true}"), "test"));
        check(GatewayProtocol.acknowledged(200, bytes("{\"state\":\"test\",\"created\":false}"), "test"));
        check(!GatewayProtocol.acknowledged(200, bytes("{\"state\":\"test\",\"created\":true}"), "test"));
        check(!GatewayProtocol.acknowledged(201, bytes("{\"state\":\"heartbeat\",\"created\":true}"), "test"));
        check(!GatewayProtocol.acknowledged(200, bytes("<html>Proxy error</html>"), "test"));
        checkRecipientTemplate();
        System.out.println("Gateway protocol and synthetic recipient-template checks passed.");
    }

    private static void checkRecipientTemplate() {
        String sample = "تم تحويل 50.000 دينار من الرقم 940000001 إلى رصيدك بنجاح.";
        var transfer = LibyanaParser.parse("Libyana", sample);
        check(transfer != null && transfer.millimes == 50000 && transfer.maskedSender.equals("094•••••01"));
        var wrapped = LibyanaParser.parse("Libyana", sample.replace("50.000", "1.005").replace(" من ", " من\n"));
        check(wrapped != null && wrapped.millimes == 1005);
        check(LibyanaParser.parse("libyana", sample) == null);
        check(LibyanaParser.parse("Libyana", null) == null);
        for (String malformed : new String[]{
            sample.replace("50.000", "50.001"), sample.replace("50.000", "0.999"),
            sample.replace("50.000", "٥٠.٠٠٠"), sample.replace("50.000", "50.\u200b000"),
            sample.replace("940000001", "+218940000001"), sample.replace("إلى رصيدك", "من رصيدك"),
            sample.replace("بنجاح", "بالفشل"), sample + "\n" + sample, "رمز التأكيد 123456", " ".repeat(513),
        }) {
            check(LibyanaParser.parse("Libyana", malformed) == null);
        }
    }

    private static byte[] bytes(String value) { return value.getBytes(StandardCharsets.UTF_8); }

    private static void reject(Runnable call) {
        try { call.run(); }
        catch (IllegalArgumentException expected) { return; }
        throw new AssertionError("An invalid URI or device ID was accepted");
    }

    private static void check(boolean value) {
        if (!value) throw new AssertionError("Unexpected gateway protocol result");
    }
}
