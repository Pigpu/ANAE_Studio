"""Windows DPAPI credential protection.

The service never writes a plaintext API key to disk. On Windows the key is
wrapped with ``CryptProtectData`` for the current user and stored as base64;
only this process (and this Windows user) can unprotect it. On other platforms,
or when protection is unavailable, the store degrades to session-only keys and
says so in the redacted status — it never falls back to plaintext storage.

Set ``ANAE_AGENT_DISABLE_CREDENTIAL_PROTECTION=1`` to exercise the session-only
path in tests.
"""

from __future__ import annotations

import base64
import ctypes
import ctypes.wintypes as wintypes
import os
import sys
from typing import Optional

CRYPTPROTECT_UI_FORBIDDEN = 0x01

#: Environment switch used by the test suite; not a user-facing setting.
DISABLE_ENV = "ANAE_AGENT_DISABLE_CREDENTIAL_PROTECTION"


class _DataBlob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _make_blob(data: bytes):
    buffer = ctypes.create_string_buffer(data, len(data))
    blob = _DataBlob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char)))
    return blob, buffer


def _free_blob(blob: _DataBlob) -> None:
    if blob.pbData:
        ctypes.windll.kernel32.LocalFree(blob.pbData)


class CredentialProtector:
    """Interface: wrap and unwrap one secret; ``None`` means "unavailable"."""

    available = False

    def protect(self, plaintext: str) -> Optional[str]:  # pragma: no cover - interface
        raise NotImplementedError

    def unprotect(self, token: str) -> Optional[str]:  # pragma: no cover - interface
        raise NotImplementedError


class DpapiProtector(CredentialProtector):
    available = True

    def protect(self, plaintext: str) -> Optional[str]:
        try:
            in_blob, _keep = _make_blob(plaintext.encode("utf-8"))
            out_blob = _DataBlob()
            if not ctypes.windll.crypt32.CryptProtectData(
                ctypes.byref(in_blob), None, None, None, None,
                CRYPTPROTECT_UI_FORBIDDEN, ctypes.byref(out_blob),
            ):
                return None
            try:
                protected = ctypes.string_at(out_blob.pbData, out_blob.cbData)
            finally:
                _free_blob(out_blob)
            return base64.b64encode(protected).decode("ascii")
        except OSError:
            return None

    def unprotect(self, token: str) -> Optional[str]:
        try:
            raw = base64.b64decode(token.encode("ascii"), validate=True)
        except (ValueError, UnicodeEncodeError):
            return None
        if not raw:
            return None
        try:
            in_blob, _keep = _make_blob(raw)
            out_blob = _DataBlob()
            if not ctypes.windll.crypt32.CryptUnprotectData(
                ctypes.byref(in_blob), None, None, None, None,
                CRYPTPROTECT_UI_FORBIDDEN, ctypes.byref(out_blob),
            ):
                return None
            try:
                plain = ctypes.string_at(out_blob.pbData, out_blob.cbData)
            finally:
                _free_blob(out_blob)
            return plain.decode("utf-8", errors="strict")
        except (OSError, UnicodeDecodeError):
            return None


class UnavailableProtector(CredentialProtector):
    """Explicit "no protection here" instance, used by tests and by callers."""

    available = False

    def protect(self, plaintext: str) -> Optional[str]:
        return None

    def unprotect(self, token: str) -> Optional[str]:
        return None


def default_protector() -> Optional[CredentialProtector]:
    if os.environ.get(DISABLE_ENV, "").strip() not in ("", "0", "false", "False"):
        return None
    if sys.platform != "win32":
        return None
    return DpapiProtector()
