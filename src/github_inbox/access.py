"""Who may use the app: one-time tickets that sign a browser in, and the page's key.

The app acts with a GitHub login that can do far more than read notifications, so
being able to reach its port must not be enough.

- The launcher puts a ticket in the address that it opens. Other users of the computer
  may see that address in the list of running programs, and the browser may keep it in
  its history, so a ticket works once and only for a few minutes.
- The page trades the ticket for a key and sends the key with every request. It isn't a
  cookie, because browsers send a cookie to every port on a host: any other local web
  server the person visited would be given it.
- The key and the secret that signs tickets are both new each time the app starts, so
  old ones are worth nothing. When the app restarts itself after a git pull, the key
  stays, so that open pages keep working. reloader.py says why that is safe.
"""

import hashlib
import hmac
import secrets
import threading
import time

TICKET_LIFE = 600  # seconds


def _sign(secret: str, text: str) -> str:
    return hmac.new(secret.encode(), text.encode(), hashlib.sha256).hexdigest()


def make_key() -> str:
    return secrets.token_urlsafe(32)


def make_ticket(secret: str) -> str:
    """A ticket for the running app that holds this secret."""
    text = f"{int(time.time()) + TICKET_LIFE}.{secrets.token_hex(16)}"
    return f"{text}.{_sign(secret, text)}"


class Access:
    def __init__(self, key: str | None = None) -> None:
        # Always new, because this copy can't know which tickets another has seen.
        self.secret = make_key()
        self._key = key or make_key()
        self._used: dict[str, int] = {}  # ticket: when it expires
        self._lock = threading.Lock()

    def redeem(self, ticket: str) -> str | None:
        """The key, for a ticket that is genuine, fresh and unused. Otherwise None."""
        text, _, signature = ticket.rpartition(".")
        # JSON can hold half of a surrogate pair, which has no UTF-8 form
        if not ticket.isascii() or not hmac.compare_digest(
            signature, _sign(self.secret, text)
        ):
            return None
        now, expires = time.time(), int(text.split(".")[0])
        with self._lock:
            self._used = {t: end for t, end in self._used.items() if end > now}
            if expires <= now or ticket in self._used:
                return None
            self._used[ticket] = expires
        return self._key

    def allows(self, header: str | None) -> bool:
        """Whether an Authorization header carries the key."""
        return hmac.compare_digest(
            (header or "").encode(), f"Bearer {self._key}".encode()
        )
