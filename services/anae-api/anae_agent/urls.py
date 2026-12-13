"""Base URL normalisation and target-scope validation.

Studio users type endpoints by hand, so the same service must accept
``http://127.0.0.1:11434``, ``.../v1``, ``.../v1/`` and
``.../v1/chat/completions`` and always resolve to one canonical base. It also
must refuse to send a cloud key anywhere that is not the configured target:
credentials are attached only to the normalised origin+path and redirects are
never followed.
"""

from __future__ import annotations

import ipaddress
import urllib.parse
from typing import Optional

from .errors import AgentError

LOCAL_SUFFIXES = (".local", ".localhost", ".internal", ".lan")


def _error(message: str, detail: Optional[str] = None) -> AgentError:
    return AgentError("URL_NOT_ALLOWED", message, detail=detail)


def canonical_base_url(raw: object) -> str:
    """Return the canonical base URL used by every provider request.

    Rules (documented in ``docs/contracts/agent-model-provider.md``):

    - only ``http`` and ``https``;
    - no credentials, query string or fragment;
    - a trailing ``/`` is dropped;
    - ``.../<anything>/chat/completions`` is reduced to its base;
    - an empty path becomes ``/v1`` (the common OpenAI-compatible convention);
    - the path is kept verbatim otherwise, so ``/api/v1`` and ``/compatible-mode/v1``
      are not mangled into ``/v1/v1``.
    """

    if not isinstance(raw, str) or not raw.strip():
        raise AgentError("INVALID_REQUEST", "请填写模型服务的 Base URL。")
    text = raw.strip()
    parsed = urllib.parse.urlsplit(text)
    if parsed.scheme.lower() not in ("http", "https"):
        raise _error("Base URL 必须以 http:// 或 https:// 开头。")
    if parsed.username or parsed.password:
        raise _error("Base URL 不能包含用户名或密码。")
    if parsed.query or parsed.fragment:
        raise _error("Base URL 不能包含查询参数或锚点。")
    try:
        host = parsed.hostname or ""
        port = parsed.port
    except ValueError:
        raise _error("Base URL 的端口不合法。")
    if not host:
        raise _error("Base URL 缺少主机名。")
    if port is not None and not (1 <= port <= 65535):
        raise _error("Base URL 的端口超出 1-65535。")

    path = parsed.path.rstrip("/")
    lowered = path.lower()
    # Users often paste the full endpoint they found in a provider's sample
    # code. Reduce the documented suffixes back to the base instead of calling
    # ".../models/chat/completions".
    for suffix in ("/chat/completions", "/models"):
        if path.lower().endswith(suffix):
            path = path[: -len(suffix)].rstrip("/")
    if path == "":
        path = "/v1"
    # Collapse accidental duplicate separators without touching segment names.
    path = "/".join(segment for segment in path.split("/") if segment != "")
    path = "/" + path
    if "//" in path:
        raise _error("Base URL 的路径格式不合法。")

    netloc = parsed.netloc.lower()
    if parsed.hostname and parsed.hostname != parsed.hostname.lower():
        netloc = netloc.replace(parsed.hostname, parsed.hostname.lower(), 1)
    return urllib.parse.urlunsplit((parsed.scheme.lower(), netloc, path, "", ""))


def host_of(url: str) -> str:
    return (urllib.parse.urlsplit(url).hostname or "").lower()


def is_loopback(host: str) -> bool:
    if host in ("localhost", "::1"):
        return True
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return host.endswith(".localhost")
    return address.is_loopback


def is_private_host(host: str) -> bool:
    """Loopback or an explicitly private (RFC1918/ULA) address."""

    if is_loopback(host):
        return True
    if host.endswith(LOCAL_SUFFIXES):
        return True
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return address.is_private or address.is_link_local


def validate_target(kind: str, base_url: str) -> None:
    """Reject targets that do not match the profile kind.

    - ``local``: loopback or private-network host only, ``http`` or ``https``.
    - ``cloud``: ``https`` required for anything that is not loopback; a local
      gateway (an OpenAI-compatible proxy on the same machine) may use ``http``.
    - ``mock``: no network target at all.
    """

    host = host_of(base_url)
    scheme = urllib.parse.urlsplit(base_url).scheme
    if kind == "mock":
        return
    if kind == "local":
        if not is_private_host(host):
            raise _error(
                "本地 Provider 只允许回环地址或已授权的局域网地址，例如 "
                "http://127.0.0.1:11434/v1。",
                detail=f"host={host}",
            )
        return
    if kind != "cloud":
        raise AgentError("INVALID_REQUEST", "未知的 Provider 类型。")
    if scheme != "https" and not is_loopback(host):
        raise _error(
            "云端 Provider 必须使用 https；本机回环地址可以使用 http。",
            detail=f"scheme={scheme}",
        )


def endpoint(base_url: str, suffix: str) -> str:
    """Join one documented suffix (``/chat/completions``, ``/models``)."""

    return base_url.rstrip("/") + "/" + suffix.lstrip("/")
