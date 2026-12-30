# ruff: noqa: E501
"""Android App Links (assetlinks.json) and public HTML legal/account-deletion pages.

Google Play requires:
1. Digital Asset Links (`/.well-known/assetlinks.json`) for verified App Links
   and Android Credential Manager Passkeys.
2. A live, public, crawlable HTML Privacy Policy URL (not a PDF or hash-only SPA route).
3. A public web Account Deletion request page usable without installing the app.
"""

from __future__ import annotations

import html
import json
import logging

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.http import HttpRequest, HttpResponse
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.http import require_GET, require_http_methods

from apps.accounts.models import User
from apps.accounts.services import (
    auth_attempt_fingerprint,
    auth_attempt_is_limited,
    normalize_email,
    record_auth_attempt,
    request_account_deletion,
)
from platform_core.network import client_ip

logger = logging.getLogger(__name__)


def _render_legal_shell(
    *,
    title: str,
    lang: str,
    body_html: str,
    canonical_path: str,
    alt_path: str,
    alt_label: str,
) -> HttpResponse:
    direction = "rtl" if lang == "ar" else "ltr"
    support_email = html.escape(
        str(getattr(settings, "PUBLIC_SITE_SUPPORT_EMAIL", "lockin.support.team@gmail.com"))
    )
    doc = f"""<!doctype html>
<html lang="{html.escape(lang)}" dir="{direction}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{html.escape(title)} — Lock-in</title>
  <link rel="canonical" href="https://lockin.ly{html.escape(canonical_path)}" />
  <style>
    :root {{ color-scheme: light dark; }}
    body {{ font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; line-height: 1.75; margin: 0; padding: 24px 16px; background: #0b1020; color: #eef2ff; }}
    main {{ max-width: 780px; margin: 0 auto; background: #121a30; border: 1px solid rgba(255,255,255,0.1); border-radius: 16px; padding: 28px 24px; }}
    header {{ display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 16px; margin-bottom: 20px; }}
    h1 {{ font-size: 1.6rem; margin: 0; }}
    h2 {{ font-size: 1.15rem; margin-top: 24px; color: #93c5fd; }}
    a {{ color: #60a5fa; }}
    .nav {{ display: flex; gap: 12px; flex-wrap: wrap; font-size: 0.92rem; }}
    .card {{ background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 16px; margin: 16px 0; }}
    label {{ display: block; font-weight: 600; margin-bottom: 6px; }}
    input[type="email"] {{ width: 100%; box-sizing: border-box; padding: 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.2); background: #0b1020; color: #fff; font-size: 1rem; }}
    button {{ margin-top: 12px; padding: 12px 20px; border-radius: 10px; border: 0; background: #3b82f6; color: #fff; font-weight: 600; font-size: 1rem; cursor: pointer; }}
    .notice {{ padding: 14px; border-radius: 10px; margin: 16px 0; background: rgba(34,197,94,0.14); border: 1px solid rgba(34,197,94,0.4); }}
    .error {{ padding: 14px; border-radius: 10px; margin: 16px 0; background: rgba(239,68,68,0.14); border: 1px solid rgba(239,68,68,0.4); }}
    footer {{ margin-top: 28px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,0.1); font-size: 0.88rem; color: #94a3b8; }}
  </style>
</head>
<body>
  <main>
    <header>
      <div><strong>Lock-in</strong></div>
      <nav class="nav">
        <a href="/privacy/">سياسة الخصوصية</a>
        <a href="/terms/">الشروط والأحكام</a>
        <a href="/delete-account/">حذف الحساب</a>
        <a href="{html.escape(alt_path)}">{html.escape(alt_label)}</a>
      </nav>
    </header>
    {body_html}
    <footer>
      Lock-in Educational Platform · Support: <a href="mailto:{support_email}">{support_email}</a>
    </footer>
  </main>
</body>
</html>"""
    response = HttpResponse(doc, content_type="text/html; charset=utf-8")
    response.headers["X-Robots-Tag"] = "index, follow"
    response.headers["Cache-Control"] = "public, max-age=300"
    return response


@require_GET
def android_assetlinks(_: HttpRequest) -> HttpResponse:
    """Serve /.well-known/assetlinks.json for Android App Links & Credential Manager."""
    package_name = str(getattr(settings, "ANDROID_APP_PACKAGE_NAME", "ly.lockin.app") or "").strip()
    fingerprints = [
        str(fp).strip().upper()
        for fp in getattr(settings, "ANDROID_APP_SHA256_CERT_FINGERPRINTS", [])
        if str(fp).strip()
    ]
    payload: list[dict[str, object]] = []
    if package_name and fingerprints:
        payload.append(
            {
                "relation": [
                    "delegate_permission/common.handle_all_urls",
                    "delegate_permission/common.get_login_creds",
                ],
                "target": {
                    "namespace": "android_app",
                    "package_name": package_name,
                    "sha256_cert_fingerprints": fingerprints,
                },
            }
        )
    response = HttpResponse(
        json.dumps(payload, indent=2),
        content_type="application/json; charset=utf-8",
    )
    response.headers["Cache-Control"] = "public, max-age=300"
    response.headers["Access-Control-Allow-Origin"] = "*"
    return response


@require_GET
def public_privacy_policy(_: HttpRequest, language: str = "ar") -> HttpResponse:
    lang = "en" if language == "en" else "ar"
    support_email = html.escape(
        str(getattr(settings, "PUBLIC_SITE_SUPPORT_EMAIL", "lockin.support.team@gmail.com"))
    )
    policy_version = html.escape(str(getattr(settings, "ACCOUNT_POLICY_VERSION", "2026.10")))
    if lang == "ar":
        body = f"""
        <h1>سياسة الخصوصية — منصة Lock-in</h1>
        <p>الإصدار المعتمد: <strong>{policy_version}</strong>. تنطبق هذه السياسة على موقع Lock-in وتطبيق Android وجميع الخدمات المرتبطة بالحساب.</p>
        <h2>1. البيانات التي نجمعها</h2>
        <ul>
          <li>بيانات الحساب الأساسية: البريد الإلكتروني، الاسم، اسم المستخدم، الجامعة، التخصص، والدفعة الدراسية.</li>
          <li>البيانات التعليمية: الشيتات الشخصية، الملاحظات والتعليقات (Annotations)، التقدم الدراسي، نتائج الأسئلة والامتحانات الكتابية، وخطط الدراسة.</li>
          <li>بيانات الأمان والجهاز: سجلات الجلسات النشطة، مفاتيح Passkeys، ورموز الإشعارات الفورية (FCM / Web Push) عند التفعيل الاختياري فقط.</li>
          <li>بيانات الاشتراكات والفواتير: حالة الاشتراك وسجلات الفوترة المعمّاة للأغراض المحاسبية والتنظيمية.</li>
        </ul>
        <h2>2. كيفية استخدام البيانات وحمايتها</h2>
        <p>تُستخدم البيانات حصراً لتقديم الخدمات التعليمية ومزامنة تقدمك بين الموقع والتطبيق وحماية حسابك. تُنقل جميع البيانات عبر تشفير HTTPS/TLS، وتُحفظ كلمات المرور ورموز الجلسات بصيغ مجزأة ومشفّرة.</p>
        <h2>3. المشاركة مع أطراف ثالثة</h2>
        <p>لا نبيع بيانات الطلاب. قد تُعالج بعض البيانات التقنية بواسطة مزودي البنية التحتية (الاستضافة السحابية وتخزين الملفات، وتسليم البريد، والإشعارات عبر Firebase Cloud Messaging، وتصحيح الامتحانات الكتابية بالذكاء الاصطناعي عند اختيار الطالب ذلك صراحة).</p>
        <h2>4. الاحتفاظ بالبيانات وحذف الحساب</h2>
        <p>يمكنك تصدير بياناتك أو طلب حذف حسابك في أي وقت من داخل التطبيق (الإعدادات ← الخصوصية ← حذف الحساب) أو مباشرة عبر الويب من خلال <a href="/delete-account/">صفحة طلب حذف الحساب</a>. عند اكتمال الحذف، تُزال البيانات التعليمية الشخصية والملفات والبيانات التعريفية المباشرة، بينما يُحتفظ بسجلات الفوترة والتدقيق الأمني المعمّاة للوفاء بالالتزامات القانونية والمحاسبية.</p>
        <h2>5. التواصل</h2>
        <p>للاستفسارات المتعلقة بالخصوصية: <a href="mailto:{support_email}">{support_email}</a> · <a href="/policies/Lockin_User_Policies_2026.pdf">نسخة PDF الكاملة للسياسات</a>.</p>
        """
        return _render_legal_shell(
            title="سياسة الخصوصية",
            lang="ar",
            body_html=body,
            canonical_path="/privacy/",
            alt_path="/en/privacy/",
            alt_label="English",
        )
    body = f"""
    <h1>Privacy Policy — Lock-in</h1>
    <p>Approved policy version: <strong>{policy_version}</strong>. This policy applies to the Lock-in web platform and Android application.</p>
    <h2>1. Information We Collect</h2>
    <ul>
      <li>Account details: email address, full name, username, university, specialty, and academic cohort.</li>
      <li>Learning records: personal sheets, PDF annotations and notes, study progress, question/written-exam attempts, and study plans.</li>
      <li>Security and device data: active session metadata, WebAuthn Passkeys, and opt-in push tokens (FCM / Web Push).</li>
      <li>Subscription and billing records: entitlement state and masked payment/invoice history for accounting compliance.</li>
    </ul>
    <h2>2. How We Use &amp; Protect Data</h2>
    <p>Data is used exclusively to deliver educational features, synchronize study progress across web and Android, and secure accounts. All data in transit is encrypted with HTTPS/TLS, and credentials and mobile session tokens are stored hashed/encrypted.</p>
    <h2>3. Third-Party Processors</h2>
    <p>We do not sell student data. Infrastructure providers process data solely to deliver Lock-in services (cloud storage, email delivery, Firebase Cloud Messaging for opt-in notifications, and opt-in AI written-exam grading).</p>
    <h2>4. Data Retention &amp; Account Deletion</h2>
    <p>You may export your data or request account deletion anytime in-app (Settings &rarr; Privacy &rarr; Delete Account) or directly on the web via the <a href="/en/delete-account/">Account Deletion Request page</a>. Verified erasure removes personal study records, files, and direct identity while retaining pseudonymized financial and security audit records required by law.</p>
    <h2>5. Contact</h2>
    <p>Privacy inquiries: <a href="mailto:{support_email}">{support_email}</a> · <a href="/policies/Lockin_User_Policies_2026.pdf">Full Policy PDF</a>.</p>
    """
    return _render_legal_shell(
        title="Privacy Policy",
        lang="en",
        body_html=body,
        canonical_path="/en/privacy/",
        alt_path="/privacy/",
        alt_label="العربية",
    )


@require_GET
def public_terms_of_service(_: HttpRequest, language: str = "ar") -> HttpResponse:
    lang = "en" if language == "en" else "ar"
    policy_version = html.escape(str(getattr(settings, "ACCOUNT_POLICY_VERSION", "2026.10")))
    if lang == "ar":
        body = f"""
        <h1>الشروط والأحكام — منصة Lock-in</h1>
        <p>الإصدار المعتمد: <strong>{policy_version}</strong>. باستخدامك لمنصة Lock-in عبر الموقع أو تطبيق Android فإنك توافق على شروط الاستخدام المعتمدة.</p>
        <ul>
          <li>الحساب شخصي ولا يجوز مشاركته أو استخراج المحتوى المحمي أو إعادة توزيعه دون إذن.</li>
          <li>المحتوى التعليمي مخصص لدعم الدراسة الجامعية وفق المسار والدفعة المصرح بها.</li>
          <li>تخضع سياسات الخصوصية والاسترداد وحذف الحساب للوثيقة الرسمية: <a href="/policies/Lockin_User_Policies_2026.pdf">وثيقة سياسات مستخدمي Lock-in</a>.</li>
        </ul>
        <p><a href="/privacy/">سياسة الخصوصية</a> · <a href="/delete-account/">طلب حذف الحساب</a></p>
        """
        return _render_legal_shell(
            title="الشروط والأحكام",
            lang="ar",
            body_html=body,
            canonical_path="/terms/",
            alt_path="/en/terms/",
            alt_label="English",
        )
    body = f"""
    <h1>Terms of Service — Lock-in</h1>
    <p>Approved policy version: <strong>{policy_version}</strong>. By using Lock-in on web or Android, you agree to the Lock-in User Policies.</p>
    <ul>
      <li>Accounts are personal and non-transferable; unauthorized redistribution or scraping of protected educational content is prohibited.</li>
      <li>Educational content and cohort access follow server-authoritative academic permissions.</li>
      <li>Full binding Arabic terms and refund rules are published in <a href="/policies/Lockin_User_Policies_2026.pdf">Lock-in User Policies PDF</a>.</li>
    </ul>
    <p><a href="/en/privacy/">Privacy Policy</a> · <a href="/en/delete-account/">Account Deletion</a></p>
    """
    return _render_legal_shell(
        title="Terms of Service",
        lang="en",
        body_html=body,
        canonical_path="/en/terms/",
        alt_path="/terms/",
        alt_label="العربية",
    )


@csrf_protect
@require_http_methods(["GET", "POST"])
def public_account_deletion(request: HttpRequest, language: str = "ar") -> HttpResponse:
    """Public web account deletion request page (Google Play Data Safety requirement)."""
    lang = "en" if language == "en" else "ar"
    support_email = html.escape(
        str(getattr(settings, "PUBLIC_SITE_SUPPORT_EMAIL", "lockin.support.team@gmail.com"))
    )
    notice_html = ""
    if request.method == "POST":
        raw_email = str(request.POST.get("email") or "").strip()
        source = client_ip(request)
        fp = auth_attempt_fingerprint(
            scope="public_deletion_web", identifier="web", remote_address=source
        )
        if auth_attempt_is_limited(
            key_hash=fp, scope="public_deletion_web", window_seconds=3600, limit=5
        ):
            notice_html = (
                '<div class="error">تم تجاوز عدد المحاولات المسموح بها مؤقتاً. يرجى المحاولة لاحقاً أو مراسلة الدعم.</div>'
                if lang == "ar"
                else '<div class="error">Too many requests. Please try again later or contact support.</div>'
            )
        else:
            record_auth_attempt(key_hash=fp, scope="public_deletion_web")
            try:
                validate_email(raw_email)
                normalized = normalize_email(raw_email)
            except ValidationError:
                notice_html = (
                    '<div class="error">يرجى إدخال بريد إلكتروني صحيح.</div>'
                    if lang == "ar"
                    else '<div class="error">Please enter a valid email address.</div>'
                )
            else:
                user = User.objects.filter(
                    email=normalized, is_active=True, status=User.Status.ACTIVE
                ).first()
                if user is not None:
                    try:
                        request_account_deletion(user=user)
                    except Exception:
                        # Do not leak account state or existing pending request status.
                        logger.debug("Ignored public account deletion request error", exc_info=True)
                notice_html = (
                    '<div class="notice">إذا كان هناك حساب نشط مرتبط بهذا البريد الإلكتروني، فقد أرسلنا رسالة تأكيد تحتوي على رابط تأكيد حذف الحساب (صالح لمدة 24 ساعة). تستغرق معالجة الحذف المعتمد حتى 30 يوماً.</div>'
                    if lang == "ar"
                    else '<div class="notice">If an active Lock-in account is associated with this email address, we have sent a confirmation link (valid for 24 hours). Confirmed deletion requests are processed within 30 days.</div>'
                )

    from django.middleware.csrf import get_token

    csrf_token = html.escape(get_token(request))
    if lang == "ar":
        body = f"""
        <h1>طلب حذف حساب Lock-in والبيانات المرتبطة به</h1>
        <p>تتيح لك هذه الصفحة طلب حذف حسابك على منصة <strong>Lock-in</strong> عبر الويب مباشرة دون الحاجة لإعادة تثبيت التطبيق.</p>
        {notice_html}
        <div class="card">
          <form method="post" action="/delete-account/">
            <input type="hidden" name="csrfmiddlewaretoken" value="{csrf_token}" />
            <label for="email">البريد الإلكتروني المسجّل في الحساب</label>
            <input id="email" name="email" type="email" required autocomplete="email" placeholder="student@example.com" />
            <button type="submit">إرسال رابط تأكيد حذف الحساب</button>
          </form>
        </div>
        <h2>ماذا يُحذف وماذا يُحتفظ به؟</h2>
        <ul>
          <li><strong>البيانات التي تُحذف:</strong> الملف الشخصي والهوية المباشرة، الشيتات الشخصية، الملاحظات والتعليقات (Annotations)، التقدم الدراسي، نتائج الأسئلة والامتحانات، خطط الدراسة، الإشعارات، الجلسات النشطة، والملفات الشخصية المخزّنة.</li>
          <li><strong>البيانات المحتفظ بها لأغراض قانونية/أمنية (بصورة معمّاة):</strong> سجلات الفواتير والمدفوعات والاستردادات وسجلات التدقيق الأمني لفترة الاحتفاظ القانونية المحددة.</li>
          <li><strong>المدة المستهدفة:</strong> حتى 30 يوماً من تاريخ تأكيد الرابط المرسل لبريدك الإلكتروني.</li>
        </ul>
        <p>يمكنك أيضاً تقديم الطلب من داخل التطبيق عبر <strong>الإعدادات ← الخصوصية ← حذف الحساب</strong>، أو التواصل معنا عبر <a href="mailto:{support_email}">{support_email}</a>.</p>
        """
        return _render_legal_shell(
            title="طلب حذف الحساب",
            lang="ar",
            body_html=body,
            canonical_path="/delete-account/",
            alt_path="/en/delete-account/",
            alt_label="English",
        )
    body = f"""
    <h1>Request Lock-in Account &amp; Data Deletion</h1>
    <p>Use this web page to request deletion of your <strong>Lock-in</strong> account and associated personal data without needing to reinstall the Android app.</p>
    {notice_html}
    <div class="card">
      <form method="post" action="/en/delete-account/">
        <input type="hidden" name="csrfmiddlewaretoken" value="{csrf_token}" />
        <label for="email">Account Email Address</label>
        <input id="email" name="email" type="email" required autocomplete="email" placeholder="student@example.com" />
        <button type="submit">Send Account Deletion Confirmation Link</button>
      </form>
    </div>
    <h2>What Is Deleted vs. Retained</h2>
    <ul>
      <li><strong>Deleted:</strong> Direct account identity, personal sheets, PDF annotations and notes, study progress, question/exam history, study plans, notifications, active sessions, and personal uploaded files.</li>
      <li><strong>Retained (pseudonymized for legal &amp; security compliance):</strong> Billing, payment/refund records, and security audit logs for statutory retention periods.</li>
      <li><strong>Processing timeline:</strong> Up to 30 days after confirming the email verification link.</li>
    </ul>
    <p>You can also request deletion directly inside the app via <strong>Settings &rarr; Privacy &rarr; Delete Account</strong>, or contact <a href="mailto:{support_email}">{support_email}</a>.</p>
    """
    return _render_legal_shell(
        title="Account Deletion",
        lang="en",
        body_html=body,
        canonical_path="/en/delete-account/",
        alt_path="/delete-account/",
        alt_label="العربية",
    )
