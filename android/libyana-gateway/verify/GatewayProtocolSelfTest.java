package com.lockin.gateway;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;

public final class GatewayProtocolSelfTest {
    public static void main(String[] args) throws Exception {
        // 1. Genuine Libyana SMS templates (50.000 and 10.000 LYD, ASCII & Arabic digits)
        LibyanaParser.Transfer t50 = LibyanaParser.parse(
            "Libyana", "تم تحويل 50.000 دينار من الرقم 940000001 إلى رصيدك بنجاح.");
        assertTrue(t50 != null && t50.millimes == 50000 && "0940000001".equals(t50.senderPhone)
            && t50.carrierReference == null, "50 LYD genuine SMS failed");

        LibyanaParser.Transfer t10 = LibyanaParser.parse(
            "Libyana", "تم تحويل ١٠٫٠٠٠ دينار من الرقم +218940000002 الى رصيدك بنجاح");
        assertTrue(t10 != null && t10.millimes == 10000 && "0940000002".equals(t10.senderPhone),
            "Arabic digits +218 SMS failed");

        LibyanaParser.Transfer tRef = LibyanaParser.parse(
            "Libyana", "\u200fتم تحويل 25.500 دينار من الرقم 0921234567 إلى رصيدك بنجاح. رقم العملية: TXN-9988");
        assertTrue(tRef != null && tRef.millimes == 25500 && "TXN-9988".equals(tRef.carrierReference),
            "Carrier reference extraction failed");

        // 2. Reject unrelated, promo, suspension, outgoing, and wrong-origin SMS
        assertTrue(LibyanaParser.parse("Almadar", "تم تحويل 10.000 دينار من الرقم 940000001 إلى رصيدك بنجاح.") == null,
            "Wrong origin must be rejected");
        assertTrue(LibyanaParser.parse("Libyana", "تم تحويل 10.000 دينار إلى الرقم 940000001 بنجاح.") == null,
            "Outgoing transfer must be rejected");
        assertTrue(LibyanaParser.parse("Libyana", "عزيزي المشترك تم إيقاف حسابك مؤقتا") == null,
            "Suspension notice must be rejected");
        assertTrue(LibyanaParser.parse("Libyana", "اشترك في باقة الإنترنت الأسبوعية الآن") == null,
            "Promo SMS must be rejected");

        // Redelivery of the same PDU must reuse the event ID and wire payload.
        String pdu = "a".repeat(64);
        UUID stable = GatewayProtocol.smsEventId(pdu);
        assertTrue(stable.equals(GatewayProtocol.smsEventId(pdu)), "PDU replay ID changed");
        assertTrue(!stable.equals(GatewayProtocol.smsEventId("b".repeat(64))),
            "Different PDUs must not share the event ID");

        // 3. ECDSA P-256 signing & transfer payload framing
        KeyPairGenerator gen = KeyPairGenerator.getInstance("EC");
        gen.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair pair = gen.generateKeyPair();
        UUID device = UUID.randomUUID();
        UUID event = UUID.randomUUID();
        long now = 1765656000L;
        byte[] body = GatewayProtocol.transfer(event, "940000001", 50000, now, null);
        String sigHex = GatewayProtocol.sign(pair.getPrivate(), device, now, body);
        Signature verifier = Signature.getInstance("SHA256withECDSA");
        verifier.initVerify(pair.getPublic());
        verifier.update(("lockin-gateway/v1\n" + device + "\n" + now + "\n").getBytes(StandardCharsets.US_ASCII));
        verifier.update(body);
        assertTrue(verifier.verify(fromHex(sigHex)), "ECDSA signature verification failed");

        // 4. Server acknowledgement states
        assertTrue(GatewayProtocol.acknowledged(201, "{\"state\":\"heartbeat\",\"created\":true}".getBytes(StandardCharsets.UTF_8), "heartbeat"),
            "Heartbeat ack failed");
        assertTrue(GatewayProtocol.acknowledged(201, "{\"state\":\"test\",\"created\":true}".getBytes(StandardCharsets.UTF_8), "test"),
            "Test ack failed");
        for (String state : new String[]{"unmatched", "matched", "auto_approved", "manual_approved", "duplicate", "review"}) {
            byte[] ack = ("{\"state\":\"" + state + "\",\"created\":true}").getBytes(StandardCharsets.UTF_8);
            assertTrue(GatewayProtocol.acknowledged(201, ack, null), "Transfer ack failed for " + state);
        }
        System.out.println("GatewayProtocolSelfTest: ALL PASSED");
    }

    private static void assertTrue(boolean cond, String message) {
        if (!cond) throw new AssertionError(message);
    }

    private static byte[] fromHex(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }
}
