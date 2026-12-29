"""Localized, deliverability-hardened transactional email templates for Lock-in.

Design principles for Gmail, Outlook, Yahoo, iCloud, iOS Mail, and Android Gboard:
- Place the 6-digit OTP code in both the subject line and the first line of the
  plain-text body so iOS Mail and Android notification previews trigger keyboard
  OTP autofill (`autocomplete="one-time-code"`).
- Send lightweight multipart/alternative (plain text + inline-styled HTML) with
  zero external images or tracking pixels so transactional mail stays in Primary.
- Respect `user.preferred_language` (`ar` RTL / `en` LTR) while keeping numeric
  codes explicitly `dir="ltr"` with `tabular-nums`.
"""

from dataclasses import dataclass
from html import escape


@dataclass(frozen=True, slots=True)
class RenderedEmail:
    subject: str
    text_body: str
    html_body: str


def _is_arabic(language: str) -> bool:
    return (language or "").strip().lower().startswith("ar")


def _wrap_html(
    *,
    lang: str,
    title: str,
    intro: str,
    code: str = "",
    action_url: str = "",
    action_label: str = "",
    details: str = "",
    footer: str = "",
) -> str:
    is_ar = _is_arabic(lang)
    direction = "rtl" if is_ar else "ltr"
    align = "right" if is_ar else "left"
    code_block = ""
    if code:
        code_block = (
            '<div style="margin:24px 0;padding:18px 20px;border-radius:14px;'
            'background:#141822;border:1px solid #2a3142;text-align:center;">'
            f'<span dir="ltr" style="display:inline-block;font-family:ui-monospace,SFMono-Regular,'
            f"Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;"
            f'color:#f1c04f;">{escape(code)}</span>'
            "</div>"
        )
    action_block = ""
    if action_url and action_label:
        safe_url = escape(action_url, quote=True)
        action_block = (
            f'<div style="margin:20px 0;text-align:{align};">'
            f'<a href="{safe_url}" style="display:inline-block;padding:12px 22px;'
            "border-radius:999px;background:#f1c04f;color:#1b1506;font-weight:700;"
            f'text-decoration:none;font-size:15px;">{escape(action_label)}</a>'
            "</div>"
            f'<p style="margin:8px 0 0;font-size:12px;color:#8a93a5;word-break:break-all;" '
            f'dir="ltr">{safe_url}</p>'
        )
    details_block = (
        f'<p style="margin:14px 0 0;font-size:14px;line-height:1.6;color:#a8b0c0;">'
        f"{escape(details)}</p>"
        if details
        else ""
    )
    footer_block = (
        f'<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #2a3142;'
        f'font-size:12px;line-height:1.5;color:#8a93a5;">{escape(footer)}</p>'
        if footer
        else ""
    )
    return (
        f'<!doctype html><html lang="{"ar" if is_ar else "en"}" dir="{direction}">'
        '<body style="margin:0;padding:24px 12px;background:#080a10;color:#eef1f7;'
        "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,"
        'Arial,sans-serif;">'
        f'<div dir="{direction}" style="max-width:480px;margin:0 auto;padding:28px 24px;'
        f'border-radius:18px;background:#10141c;border:1px solid #2a3142;text-align:{align};">'
        '<div style="font-size:16px;font-weight:700;color:#f1c04f;'
        'margin-bottom:14px;">Lock-in</div>'
        f'<h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;color:#eef1f7;">'
        f"{escape(title)}</h1>"
        f'<p style="margin:0;font-size:15px;line-height:1.6;color:#c3c9d5;">{escape(intro)}</p>'
        f"{code_block}{action_block}{details_block}{footer_block}"
        "</div></body></html>"
    )


def verification_code_email(*, code: str, language: str = "ar") -> RenderedEmail:
    if _is_arabic(language):
        subject = f"{code} — رمز التحقق من Lock-in"
        text_body = (
            f"رمز التحقق الخاص بك في Lock-in هو {code}\n\n"
            "أدخل هذا الرمز داخل التطبيق لإكمال إنشاء حسابك. "
            "ينتهي الرمز خلال 10 دقائق ويُستخدم مرة واحدة فقط.\n\n"
            "إذا لم تطلب هذا الرمز، يمكنك تجاهل هذه الرسالة بأمان."
        )
        html_body = _wrap_html(
            lang="ar",
            title="رمز التحقق من بريدك الإلكتروني",
            intro="أدخل هذا الرمز داخل تطبيق Lock-in لإكمال إنشاء حسابك:",
            code=code,
            details="ينتهي الرمز خلال 10 دقائق ويُستخدم مرة واحدة فقط.",
            footer="إذا لم تطلب هذا الرمز، يمكنك تجاهل هذه الرسالة بأمان.",
        )
        return RenderedEmail(subject=subject, text_body=text_body, html_body=html_body)

    subject = f"{code} is your Lock-in verification code"
    text_body = (
        f"Your Lock-in verification code is {code}\n\n"
        "Enter it in the app to finish creating your account. "
        "It expires in 10 minutes and can be used once.\n\n"
        "If you did not ask for this code, you can ignore this email."
    )
    html_body = _wrap_html(
        lang="en",
        title="Verify your email address",
        intro="Enter this 6-digit code in Lock-in to finish creating your account:",
        code=code,
        details="This code expires in 10 minutes and can only be used once.",
        footer="If you did not ask for this code, you can safely ignore this email.",
    )
    return RenderedEmail(subject=subject, text_body=text_body, html_body=html_body)


def password_reset_code_email(*, code: str, link: str = "", language: str = "ar") -> RenderedEmail:
    if _is_arabic(language):
        subject = f"{code} — رمز استعادة كلمة مرور Lock-in"
        link_section = (
            f"\n\nأو يمكنك فتح الرابط المباشر للاستخدام مرة واحدة:\n{link}" if link else ""
        )
        text_body = (
            f"رمز استعادة كلمة مرور Lock-in هو {code}\n\n"
            "أدخل هذا الرمز داخل التطبيق لاختيار كلمة مرور جديدة. "
            "ينتهي الرمز خلال 10 دقائق ويُستخدم مرة واحدة فقط."
            f"{link_section}\n\n"
            "إذا لم تطلب استعادة كلمة المرور، يمكنك تجاهل هذه الرسالة."
        )
        html_body = _wrap_html(
            lang="ar",
            title="استعادة كلمة المرور",
            intro="أدخل هذا الرمز داخل تطبيق Lock-in لاختيار كلمة مرور جديدة:",
            code=code,
            action_url=link,
            action_label="أو افتح رابط الاستعادة المباشر" if link else "",
            details="ينتهي الرمز خلال 10 دقائق ويُستخدم مرة واحدة فقط.",
            footer="إذا لم تطلب استعادة كلمة المرور، يمكنك تجاهل هذه الرسالة بأمان.",
        )
        return RenderedEmail(subject=subject, text_body=text_body, html_body=html_body)

    subject = f"{code} is your Lock-in password reset code"
    link_section = f"\n\nOr open this single-use reset link:\n{link}" if link else ""
    text_body = (
        f"Your Lock-in password reset code is {code}\n\n"
        "Enter this code in the app to choose a new password. "
        "It expires in 10 minutes and can be used once."
        f"{link_section}\n\n"
        "If you did not request a password reset, you can ignore this email."
    )
    html_body = _wrap_html(
        lang="en",
        title="Reset your Lock-in password",
        intro="Enter this 6-digit code in Lock-in to choose a new password:",
        code=code,
        action_url=link,
        action_label="Or open the reset link" if link else "",
        details="This code expires in 10 minutes and can only be used once.",
        footer="If you did not request a password reset, you can safely ignore this email.",
    )
    return RenderedEmail(subject=subject, text_body=text_body, html_body=html_body)


def existing_account_notice_email(*, link: str, language: str = "ar") -> RenderedEmail:
    if _is_arabic(language):
        subject = "لديك حساب بالفعل في Lock-in"
        text_body = (
            "حاول شخص ما (ربما أنت) إنشاء حساب جديد في Lock-in بهذا البريد، "
            "ولكن هذا البريد مسجّل لدينا بالفعل.\n\n"
            "سجّل الدخول بكلمة مرورك، أو اختر كلمة مرور جديدة عبر هذا الرابط:\n\n"
            f"{link}\n\n"
            "إذا لم تكن أنت، يمكنك تجاهل هذه الرسالة بأمان."
        )
        html_body = _wrap_html(
            lang="ar",
            title="لديك حساب بالفعل في Lock-in",
            intro="حاول شخص ما إنشاء حساب بهذا البريد الإلكتروني، لكنه مسجّل لدينا بالفعل.",
            action_url=link,
            action_label="اختيار كلمة مرور جديدة",
            details=(
                "يمكنك تسجيل الدخول بكلمة مرورك الحالية، أو استخدام الزر أعلاه "
                "لتعيين كلمة مرور جديدة."
            ),
            footer="إذا لم تكن أنت، يمكنك تجاهل هذه الرسالة بأمان.",
        )
        return RenderedEmail(subject=subject, text_body=text_body, html_body=html_body)

    subject = "You already have a Lock-in account"
    text_body = (
        "Someone, probably you, tried to create a Lock-in account with this email, "
        "but it already has one.\n\n"
        "Sign in with your password, or choose a new one with this single-use link:\n\n"
        f"{link}\n\n"
        "If this was not you, you can ignore this email."
    )
    html_body = _wrap_html(
        lang="en",
        title="You already have a Lock-in account",
        intro="Someone tried to create a Lock-in account with this email, but it already exists.",
        action_url=link,
        action_label="Choose a new password",
        details="Sign in with your existing password, or use the button above to reset it.",
        footer="If this was not you, you can safely ignore this email.",
    )
    return RenderedEmail(subject=subject, text_body=text_body, html_body=html_body)


def email_change_email(*, link: str, language: str = "ar") -> RenderedEmail:
    if _is_arabic(language):
        subject = "تأكيد بريدك الإلكتروني الجديد في Lock-in"
        text_body = (
            "أكّد بريدك الإلكتروني الجديد في Lock-in عبر هذا الرابط (يُستخدم مرة واحدة):\n\n"
            f"{link}\n\n"
            "إذا لم تطلب تغيير بريدك الإلكتروني، يمكنك تجاهل هذه الرسالة."
        )
        html_body = _wrap_html(
            lang="ar",
            title="تأكيد البريد الإلكتروني الجديد",
            intro="اضغط على الزر أدناه لتأكيد بريدك الإلكتروني الجديد في Lock-in:",
            action_url=link,
            action_label="تأكيد البريد الإلكتروني",
            details="الرابط صالح للاستخدام مرة واحدة فقط.",
            footer="إذا لم تطلب هذا التغيير، يمكنك تجاهل هذه الرسالة بأمان.",
        )
        return RenderedEmail(subject=subject, text_body=text_body, html_body=html_body)

    subject = "Confirm your new Lock-in email"
    text_body = f"Confirm your new email using this single-use link:\n\n{link}"
    html_body = _wrap_html(
        lang="en",
        title="Confirm your new email address",
        intro="Use the button below to confirm your new Lock-in email address:",
        action_url=link,
        action_label="Confirm new email",
        details="This link can only be used once.",
        footer="If you did not request this change, you can safely ignore this email.",
    )
    return RenderedEmail(subject=subject, text_body=text_body, html_body=html_body)
