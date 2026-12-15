"""Voucher format helper only. Does not create, fund or activate a voucher."""

import base64
import secrets


def generate_code() -> str:
    """128 random bits, Base32 without padding; never log the result."""
    return "LK-" + base64.b32encode(secrets.token_bytes(16)).decode("ascii").rstrip("=")
