import ctypes
import gc
import multiprocessing
import os
import threading
from typing import Any


def _positive_int(name: str, default: int) -> int:
    try:
        value = int(os.environ.get(name, str(default)))
    except ValueError as error:
        raise RuntimeError(f"{name} must be an integer.") from error
    if value <= 0:
        raise RuntimeError(f"{name} must be positive.")
    return value


def _non_negative_int(name: str, default: int) -> int:
    try:
        value = int(os.environ.get(name, str(default)))
    except ValueError as error:
        raise RuntimeError(f"{name} must be an integer.") from error
    if value < 0:
        raise RuntimeError(f"{name} must be zero or positive.")
    return value


def _bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name, str(default)).strip().lower()
    if raw in {"1", "true", "yes", "on"}:
        return True
    if raw in {"0", "false", "no", "off"}:
        return False
    raise RuntimeError(f"{name} must be a boolean value.")


bind = "0.0.0.0:8000"
workers = _positive_int("GUNICORN_WORKERS", min(4, multiprocessing.cpu_count() * 2 + 1))
threads = _positive_int("GUNICORN_THREADS", 2)
worker_class = "gthread"
timeout = _positive_int("GUNICORN_TIMEOUT_SECONDS", 60)
graceful_timeout = _positive_int("GUNICORN_GRACEFUL_TIMEOUT_SECONDS", 30)
keepalive = _positive_int("GUNICORN_KEEPALIVE_SECONDS", 5)
max_requests = _positive_int("GUNICORN_MAX_REQUESTS", 5_000)
max_requests_jitter = _positive_int("GUNICORN_MAX_REQUESTS_JITTER", 500)
# Import the application once in the master and fork workers from it. This is
# safe here because nothing is opened before the fork: Django's setup only
# imports, database connections are created lazily per request, the S3 storage
# handle is a lazy object that no start-up path touches, and the StatsD sink
# builds a fresh socket per metric rather than holding one. Recycling through
# max_requests still applies. The trade-off is that a code change needs a
# restart rather than a HUP reload, which is how the containers deploy anyway.
preload_app = _bool("GUNICORN_PRELOAD_APP", True)
accesslog = "-"
errorlog = "-"
capture_output = True
forwarded_allow_ips = os.environ.get("GUNICORN_FORWARDED_ALLOW_IPS", "127.0.0.1")

_MALLOC_TRIM_INTERVAL = _non_negative_int("GUNICORN_MALLOC_TRIM_INTERVAL", 50)
_trim_lock = threading.Lock()
_trim_counter = 0
_libc_resolved = False
_libc_malloc_trim: Any = None


def _resolve_malloc_trim() -> Any:
    global _libc_resolved, _libc_malloc_trim
    if not _libc_resolved:
        _libc_resolved = True
        try:
            libc = ctypes.CDLL("libc.so.6")
            trim = getattr(libc, "malloc_trim", None)
            if trim is not None:
                trim.argtypes = [ctypes.c_size_t]
                trim.restype = ctypes.c_int
                _libc_malloc_trim = trim
        except OSError:
            _libc_malloc_trim = None
    return _libc_malloc_trim


def when_ready(server: Any) -> None:
    """Pre-resolve URLConf and freeze preloaded objects before workers fork.

    Without URLConf resolution, each forked worker imports ~50 MiB of views and
    serializers privately on its first request. Without ``gc.freeze()``, the
    first Gen-2 GC in every worker rewrites ``gc_refs`` across all preloaded
    modules and breaks Copy-on-Write sharing with the master process.
    """
    if not preload_app:
        return
    try:
        from django.db import connections
        from django.urls import get_resolver

        _ = get_resolver().url_patterns
        connections.close_all()
    except Exception:  # noqa: BLE001 - never block boot if settings are non-Django
        server.log.debug("Skipping Django URLConf preload warmup", exc_info=True)
    gc.collect()
    gc.freeze()
    trim = _resolve_malloc_trim()
    if trim is not None:
        trim(0)


def post_fork(server: Any, worker: Any) -> None:
    """Ensure forked workers never inherit an open database handle."""
    try:
        from django.db import connections

        connections.close_all()
    except Exception:  # noqa: BLE001
        server.log.debug("Skipping post_fork DB close", exc_info=True)


def post_request(worker: Any, req: Any, environ: Any, resp: Any) -> None:
    """Periodically return freed glibc heap arenas to the OS kernel."""
    global _trim_counter
    if _MALLOC_TRIM_INTERVAL <= 0:
        return
    should_trim = False
    with _trim_lock:
        _trim_counter += 1
        if _trim_counter >= _MALLOC_TRIM_INTERVAL:
            _trim_counter = 0
            should_trim = True
    if should_trim:
        trim = _resolve_malloc_trim()
        if trim is not None:
            trim(0)
