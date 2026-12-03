"""Synthetic phone numbers only; template based on observed recipient SMS."""
import unittest

from apps.payments.libyana_sms import ParsedTransfer, parse_recipient_sms


def sms(amount="50.000", sender="940000001"):
    return f"تم تحويل {amount} دينار من الرقم {sender} إلى رصيدك بنجاح."


class LibyanaSmsTests(unittest.TestCase):
    def test_observed_amounts(self):
        self.assertEqual(parse_recipient_sms(sms()), ParsedTransfer(50000, "0940000001"))
        self.assertEqual(parse_recipient_sms(sms("10.000")), ParsedTransfer(10000, "0940000001"))

    def test_line_wraps(self):
        self.assertEqual(parse_recipient_sms(sms().replace(" من ", " من\n")), ParsedTransfer(50000, "0940000001"))

    def test_millimes_no_float(self):
        self.assertEqual(parse_recipient_sms(sms("1.005")), ParsedTransfer(1005, "0940000001"))

    def test_local_phone(self):
        self.assertEqual(parse_recipient_sms(sms("10.000", "0920000001")), ParsedTransfer(10000, "0920000001"))

    def test_invalid_amounts(self):
        for amount in ("0.999", "50.001", "51.000", "10", "10.00", "١٠.٠٠٠", "-10.000", "10,000"):
            with self.subTest(amount=amount):
                self.assertIsNone(parse_recipient_sms(sms(amount)))

    def test_invalid_phone(self):
        for phone in ("910000001", "94000001", "9400000011", "+218940000001"):
            self.assertIsNone(parse_recipient_sms(sms(sender=phone)))

    def test_unrelated_messages(self):
        for body in ("عزيزي المشترك لقد تم توقيف حسابك، الرجاء إعادة الشحن.", "رمز التأكيد 123456",
                     sms().replace("إلى رصيدك", "من رصيدك"), sms().replace("بنجاح", "بالفشل")):
            self.assertIsNone(parse_recipient_sms(body))

    def test_injected_content(self):
        for body in (sms() + " رسالة أخرى", "Fake " + sms(), sms() + "\n" + sms(),
                     sms().replace("50.000", "50.\u200b000"), " " * 513, None):
            self.assertIsNone(parse_recipient_sms(body))
