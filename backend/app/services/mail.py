"""Email through Brevo (free: 300 emails a day). Without BREVO_API_KEY the email is printed to the server log
("DEV EMAIL"), so sign-up, verification and password reset still work while developing. A failing mail service
never breaks a request."""
import logging
from dataclasses import dataclass, field

import httpx

from ..core.config import get_settings

log = logging.getLogger("ovalo.mail")
BREVO_URL = "https://api.brevo.com/v3/smtp/email"


class BrevoMailer:
    async def send(self, to: str, subject: str, text: str, html: str) -> bool:
        s = get_settings()
        payload = {
            "sender": {"email": s.mail_from, "name": s.mail_from_name},
            "to": [{"email": to}],
            "subject": subject,
            "textContent": text,
            "htmlContent": html,
        }
        try:
            async with httpx.AsyncClient(timeout=15) as client:
                r = await client.post(BREVO_URL, json=payload,
                                      headers={"api-key": s.brevo_api_key, "accept": "application/json"})
            if r.status_code >= 300:
                log.warning("brevo refused the email (%s): %s", r.status_code, r.text[:300])
                return False
            return True
        except Exception:  # noqa: BLE001
            log.exception("brevo request failed")
            return False


@dataclass
class LogMailer:
    """No API key (or tests): remember and log the email instead of sending it."""
    sent: list[dict] = field(default_factory=list)

    async def send(self, to: str, subject: str, text: str, html: str) -> bool:
        self.sent.append({"to": to, "subject": subject, "text": text})
        log.warning("DEV EMAIL to %s | %s\n%s", to, subject, text)
        return True


def make_mailer():
    s = get_settings()
    return BrevoMailer() if s.brevo_api_key and s.mail_from else LogMailer()


def code_email(code: str, purpose: str) -> tuple[str, str, str]:
    if purpose == "reset":
        subject = f"{code} is your Ovalo password reset code"
        line = "Use this code to set a new password in the Ovalo app"
        foot = "If you didn't ask for this, ignore this email: your password stays the same."
    else:
        subject = f"{code} is your Ovalo verification code"
        line = "Use this code to verify your email in the Ovalo app"
        foot = "If you didn't sign up for Ovalo, ignore this email."
    text = f"{line}:\n\n    {code}\n\nIt works for 15 minutes.\n\n{foot}\n\n- Ovalo, Panjab University ground"
    html = (
        '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#13233F">'
        '<h2 style="margin:0 0 8px">Ovalo</h2>'
        f'<p>{line}:</p>'
        f'<p style="font-size:32px;letter-spacing:8px;font-weight:bold;background:#f6f8fb;'
        f'padding:16px;text-align:center;border-radius:12px;color:#FF5B2E">{code}</p>'
        '<p>It works for 15 minutes.</p>'
        f'<p style="color:#718096;font-size:13px">{foot}</p></div>'
    )
    return subject, text, html
