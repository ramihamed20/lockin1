package com.lockin.gateway;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Narrow observed template only. Parsing does not prove settlement. */
public final class LibyanaParser {
    private static final Pattern TEMPLATE = Pattern.compile(
        "تم تحويل ([0-9]{1,2})\\.([0-9]{3}) دينار من الرقم (0?9[24][0-9]{7}) إلى رصيدك بنجاح\\.");
    private LibyanaParser() {}
    public static final class Transfer {
        public final int millimes;
        public final String maskedSender;
        private Transfer(int amount, String phone) {
            millimes = amount;
            maskedSender = phone.substring(0, 3) + "•••••" + phone.substring(8);
        }
    }
    public static Transfer parse(String origin, String body) {
        if (!"Libyana".equals(origin) || body == null || body.length() > 512) return null;
        String normalized = body.replace('\n', ' ').replace('\r', ' ').replace('\t', ' ')
            .replaceAll(" +", " ").replaceAll("^ | $", "");
        Matcher m = TEMPLATE.matcher(normalized);
        if (!m.matches()) return null;
        int amount = Integer.parseInt(m.group(1)) * 1000 + Integer.parseInt(m.group(2));
        if (amount < 1000 || amount > 50000) return null;
        String phone = m.group(3);
        if (!phone.startsWith("0")) phone = "0" + phone;
        return new Transfer(amount, phone);
    }
}
