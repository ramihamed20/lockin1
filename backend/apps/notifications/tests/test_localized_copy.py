from django.test import SimpleTestCase

from apps.notifications.localized_copy import localized_notification_copy


class LocalizedNotificationCopyTests(SimpleTestCase):
    def test_payment_copy_respects_account_language(self):
        self.assertEqual(
            localized_notification_copy("billing.payment.succeeded", "ar", "old", "old")[0],
            "تم تأكيد الدفع",
        )
        self.assertEqual(
            localized_notification_copy("billing.payment.succeeded", "en", "old", "old")[0],
            "Payment confirmed",
        )

    def test_custom_and_dynamic_content_is_preserved(self):
        self.assertEqual(
            localized_notification_copy("platform.custom", "ar", "Title", "Body"),
            ("Title", "Body"),
        )
        self.assertEqual(
            localized_notification_copy("content.sheet_published", "ar", "old", "Anatomy"),
            ("شيت جديد متاح", "Anatomy"),
        )

    def test_new_study_notifications_have_both_languages(self):
        for key in ("study.plan_ready", "study.streak.3", "study.streak.14", "study.streak.30"):
            with self.subTest(key=key):
                ar = localized_notification_copy(key, "ar", "", "")
                en = localized_notification_copy(key, "en", "", "")
                self.assertTrue(all(ar))
                self.assertTrue(all(en))
                self.assertNotEqual(ar, en)
                self.assertLessEqual(len(ar[0]), 160)
                self.assertLessEqual(len(ar[1]), 320)
                self.assertLessEqual(len(en[0]), 160)
                self.assertLessEqual(len(en[1]), 320)
