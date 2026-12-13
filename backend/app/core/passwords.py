"""Password hashing with scrypt (Python standard library, no extra package).

Stored format:  scrypt$<n>$<r>$<p>$<salt hex>$<hash hex>
scrypt is deliberately slow and memory-hard, so a leaked database can't be cracked quickly.
"""
import hashlib
import hmac
import os
import time
from collections import defaultdict, deque

N, R, P, DKLEN = 2**14, 8, 1, 32


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=N, r=R, p=P, dklen=DKLEN)
    return f"scrypt${N}${R}${P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored:
        # still do the work, so "no such user" and "wrong password" take the same time
        hashlib.scrypt(password.encode(), salt=b"0" * 16, n=N, r=R, p=P, dklen=DKLEN)
        return False
    try:
        algo, n, r, p, salt, digest = stored.split("$")
        if algo != "scrypt":
            return False
        test = hashlib.scrypt(
            password.encode(), salt=bytes.fromhex(salt), n=int(n), r=int(r), p=int(p), dklen=len(digest) // 2
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(test.hex(), digest)


class LoginThrottle:
    """Blocks password guessing: at most `limit` failed logins per account per `window_s` seconds.

    Kept in memory (the Render setup runs one worker). Resets when the server restarts.
    """

    def __init__(self, limit: int = 8, window_s: float = 15 * 60):
        self.limit, self.window_s = limit, window_s
        self._fails: dict[str, deque[float]] = defaultdict(deque)

    def _trim(self, key: str, now: float) -> deque[float]:
        q = self._fails[key]
        while q and now - q[0] > self.window_s:
            q.popleft()
        return q

    def blocked_for(self, key: str) -> int:
        """Seconds until the next attempt is allowed (0 = allowed now)."""
        now = time.monotonic()
        q = self._trim(key, now)
        if len(q) < self.limit:
            return 0
        return int(self.window_s - (now - q[0])) + 1

    def failed(self, key: str) -> None:
        self._trim(key, time.monotonic()).append(time.monotonic())

    def succeeded(self, key: str) -> None:
        self._fails.pop(key, None)
