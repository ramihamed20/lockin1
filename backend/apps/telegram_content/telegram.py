import json
from collections.abc import Mapping
from http.client import HTTPException, HTTPSConnection
from typing import Any


class TelegramError(Exception):
    def __init__(self, code: int, retry_after: int = 0):
        super().__init__(f"Telegram Bot API status {code}")
        self.code = code
        self.retry_after = retry_after


class TelegramClient:
    def __init__(self, token: str):
        self.token = token

    def call(self, method: str, payload: Mapping[str, Any]) -> Any:
        connection = HTTPSConnection("api.telegram.org", timeout=40)
        try:
            connection.request(
                "POST",
                f"/bot{self.token}/{method}",
                body=json.dumps(dict(payload)).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            response = connection.getresponse()
            try:
                data = json.loads(response.read())
            except ValueError:
                raise TelegramError(response.status if response.status >= 400 else 503) from None
        except (OSError, HTTPException):
            raise TelegramError(503) from None
        finally:
            connection.close()
        if response.status != 200 or not data.get("ok"):
            raise TelegramError(
                data.get("error_code", response.status),
                (data.get("parameters") or {}).get("retry_after", 0),
            )
        return data["result"]
