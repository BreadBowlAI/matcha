"""pretalx with its own settings, but for two: it remembers things in files, so that it needs no Redis next to it, and its
database stays open, waits for its turn when many write at once, and does not wait for the disk, as a bigger one would."""

from pretalx.settings import *  # noqa: F403
from pretalx.settings import DATA_DIR, DATABASES

CACHES = {
    "default": {"BACKEND": "django.core.cache.backends.filebased.FileBasedCache", "LOCATION": str(DATA_DIR / "cache")},
}
SESSION_ENGINE = "django.contrib.sessions.backends.db"
DATABASES["default"]["OPTIONS"] = {
    "timeout": 60,
    "transaction_mode": "IMMEDIATE",
    "init_command": "PRAGMA journal_mode=WAL; PRAGMA synchronous=OFF;",
}
DATABASES["default"]["CONN_MAX_AGE"] = None
