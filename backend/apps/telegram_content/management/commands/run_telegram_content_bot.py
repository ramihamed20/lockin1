import re
import time
from typing import Any
from urllib.parse import urlsplit

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import OperationalError, close_old_connections

from config.settings.env import env, secret_env

from ...bot import ContentBot, handle_update
from ...telegram import TelegramClient, TelegramError


class Command(BaseCommand):
    help = "Run the Lock-in Telegram content bot with long polling."
    requires_migrations_checks = True

    def handle(self, *args: Any, **options: Any) -> None:
        token = secret_env("LOCKIN_CONTENT_BOT_TOKEN")
        if not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", token):
            raise CommandError("Set a valid LOCKIN_CONTENT_BOT_TOKEN or its _FILE equivalent.")
        app_url = env("LOCKIN_CONTENT_BOT_APP_URL", getattr(settings, "PUBLIC_APP_URL", ""))
        url = urlsplit(app_url)
        if url.scheme != "https" or not url.hostname or url.username or url.query or url.fragment:
            raise CommandError("Set LOCKIN_CONTENT_BOT_APP_URL to the HTTPS Lock-in site URL.")

        api = TelegramClient(token)
        bot = ContentBot(app_url)
        offset: int | None = None
        delay = 1
        self.stdout.write("Lock-in content bot is listening.")
        try:
            while True:
                try:
                    payload: dict[str, Any] = {
                        "timeout": 25,
                        "allowed_updates": ["message", "callback_query"],
                    }
                    if offset is not None:
                        payload["offset"] = offset
                    for update in api.call("getUpdates", payload):
                        close_old_connections()
                        try:
                            handle_update(api, bot, update)
                        except TelegramError as error:
                            if error.code not in {400, 403}:
                                raise
                        finally:
                            close_old_connections()
                        offset = update["update_id"] + 1
                    delay = 1
                except TelegramError as error:
                    if error.code == 409:
                        raise CommandError(
                            "Disable the webhook or stop the other bot worker."
                        ) from None
                    if 400 <= error.code < 500 and error.code != 429:
                        raise CommandError(str(error)) from None
                    self.stderr.write(f"{error}. Retrying.")
                    time.sleep(max(delay, error.retry_after))
                    delay = min(delay * 2, 30)
                except OperationalError:
                    self.stderr.write("Catalog database temporarily unavailable. Retrying.")
                    time.sleep(delay)
                    delay = min(delay * 2, 30)
        except KeyboardInterrupt:
            self.stdout.write("Lock-in content bot stopped.")
