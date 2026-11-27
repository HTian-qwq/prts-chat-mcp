from __future__ import annotations

import json
import re

import httpx


HEADERS = ("authorization",)
FORWARD_HEADERS = ("x-prts-client-ip", "x-prts-client-time", "x-prts-client-signature")


class BackendError(Exception):
    def __init__(self, code, status=503, retry_after=None):
        super().__init__(code)
        self.code, self.status, self.retry_after = code, status, retry_after


def credentials(headers):
    result = {key: headers.get(key, "") for key in HEADERS}
    if not all(result.values()):
        raise BackendError("PRTS_CREDENTIALS_REQUIRED", 401)
    if (not result["authorization"].lower().startswith("bearer ")
            or not result["authorization"][7:].strip()
            or any(len(v) > 4096 or any(ord(c) < 32 or ord(c) > 126 for c in v)
                   for v in result.values())):
        raise BackendError("PRTS_CREDENTIALS_INVALID", 401)
    if all(headers.get(key) for key in FORWARD_HEADERS):
        forwarded = {key: headers[key] for key in FORWARD_HEADERS}
        if all(len(v) <= 128 and all(32 <= ord(c) <= 126 for c in v) for v in forwarded.values()):
            result.update(forwarded)
    return result


class BackendClient:
    def __init__(self, base_url, *, transport=None):
        self.base_url = base_url.rstrip("/") + "/api/external/v1"
        self.http = httpx.AsyncClient(
            transport=transport, timeout=httpx.Timeout(270, connect=5, pool=5),
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
            trust_env=False, follow_redirects=False,
        )

    async def call(self, endpoint, headers, payload=None):
        headers = credentials(headers)
        try:
            async with self.http.stream(
                "GET" if payload is None else "POST", self.base_url + "/" + endpoint,
                headers=headers, json=payload,
                timeout=5 if endpoint == "access" else 270,
            ) as response:
                raw = bytearray()
                async for chunk in response.aiter_bytes():
                    raw.extend(chunk)
                    if len(raw) > 1024 * 1024:
                        raise BackendError("PRTS_RESPONSE_TOO_LARGE", 502)
                try:
                    value = json.loads(raw)
                except ValueError:
                    value = {}
                if response.status_code != 200:
                    detail = value.get("detail") if isinstance(value, dict) else None
                    code = detail if isinstance(detail, str) and re.fullmatch(
                        r"(?:PRTS|AUDIT)_[A-Z_]{1,80}", detail,
                    ) else "PRTS_BACKEND_REJECTED"
                    retry = response.headers.get("retry-after", "")
                    raise BackendError(code, response.status_code, int(retry) if retry.isdigit() else None)
                if not isinstance(value, dict) or not value:
                    raise BackendError("PRTS_INVALID_RESPONSE", 502)
                return value
        except BackendError:
            raise
        except httpx.TimeoutException:
            raise BackendError("PRTS_BACKEND_TIMEOUT", 504) from None
        except Exception:
            raise BackendError("PRTS_BACKEND_UNAVAILABLE", 503) from None

    async def close(self):
        await self.http.aclose()
