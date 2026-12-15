package com.lockin.gateway;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Narrow incoming Libyana balance-transfer SMS parser.
 * Supports Arabic-Indic, Eastern Arabic, and ASCII digits plus harmless formatting
 * variations. Parsing never proves financial settlement.
 */
public final class LibyanaParser {
    private static final int MIN_MILLIMES = 1000;
    private static final int MAX_MILLIMES = 50000;
    private static final Pattern BIDI_MARKS =
        Pattern.compile("[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069\\u061c\\ufeff]");
    private static final Pattern TEMPLATE = Pattern.compile(
        "تم تحويل ([0-9]{1,3})(?:\\.([0-9]{1,3}))? دينار من الرقم "
            + "((?:\\+|00)?218\\s*0?9[24][0-9]{7}|0?9[24][0-9]{7}) "
            + "[إا]لى رصيدك بنجاح\\.?"
            + "(?:\\s*(?:رقم العملية|المرجع|رقم المرجع|Ref|Reference)\\s*[:：#]?\\s*"
            + "([A-Za-z0-9][A-Za-z0-9._-]{3,63})\\.?)?");
    private static final Pattern NORMALIZED_PHONE = Pattern.compile("09[24][0-9]{7}");

    private LibyanaParser() {}

    public static final class Transfer {
        public final int millimes;
        public final String senderPhone;
        public final String maskedSender;
        public final String carrierReference;

        private Transfer(int amount, String phone, String carrierRef) {
            millimes = amount;
            senderPhone = phone;
            maskedSender = phone.substring(0, 3) + "•••••" + phone.substring(8);
            carrierReference = carrierRef;
        }
    }

    static String normalizeDigits(String input) {
        String cleaned = BIDI_MARKS.matcher(input).replaceAll("");
        StringBuilder out = new StringBuilder(cleaned.length());
        for (int i = 0; i < cleaned.length(); i++) {
            char c = cleaned.charAt(i);
            if (c >= '\u0660' && c <= '\u0669') {
                out.append((char) ('0' + (c - '\u0660')));
            } else if (c >= '\u06f0' && c <= '\u06f9') {
                out.append((char) ('0' + (c - '\u06f0')));
            } else if (c == '\u066b') {
                out.append('.');
            } else {
                out.append(c);
            }
        }
        return out.toString();
    }

    static String normalizePhone(String raw) {
        if (raw == null) return null;
        String digits = normalizeDigits(raw).replaceAll("[\\s\\-()]+", "");
        if (digits.startsWith("+218")) digits = digits.substring(4);
        else if (digits.startsWith("00218")) digits = digits.substring(5);
        else if (digits.startsWith("218") && (digits.length() == 12 || digits.length() == 13)) {
            digits = digits.substring(3);
        }
        if (digits.length() == 9 && (digits.startsWith("92") || digits.startsWith("94"))) {
            digits = "0" + digits;
        }
        return NORMALIZED_PHONE.matcher(digits).matches() ? digits : null;
    }

    public static Transfer parse(String origin, String body) {
        if (origin == null || body == null || body.length() > 512) return null;
        String cleanedOrigin = BIDI_MARKS.matcher(origin).replaceAll("").trim();
        if (!"Libyana".equals(cleanedOrigin)) return null;
        String normalized = normalizeDigits(body)
            .replace('\n', ' ').replace('\r', ' ').replace('\t', ' ')
            .replaceAll(" +", " ").trim();
        Matcher m = TEMPLATE.matcher(normalized);
        if (!m.matches()) return null;
        int whole = Integer.parseInt(m.group(1));
        String fracGroup = m.group(2);
        int frac = 0;
        if (fracGroup != null) {
            while (fracGroup.length() < 3) fracGroup = fracGroup + "0";
            frac = Integer.parseInt(fracGroup);
        }
        int amount = whole * 1000 + frac;
        if (amount < MIN_MILLIMES || amount > MAX_MILLIMES) return null;
        String phone = normalizePhone(m.group(3));
        if (phone == null) return null;
        String carrierRef = m.group(4);
        return new Transfer(amount, phone, carrierRef);
    }
}
