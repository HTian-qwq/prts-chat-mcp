"""One persistent Node worker; shared plugin indexes stay warm across MCP calls."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path

from prts_chat_mcp.config import Settings

MAX_RESPONSE = 2 * 1024 * 1024


class LocalError(Exception):
    def __init__(self, code, message=""):
        self.code = code
        super().__init__(code + (": " + message if message else ""))


def engine_directory() -> Path:
    package = Path(__file__).resolve().parent
    bundled = package / "_terrarchive"
    if bundled.is_dir():
        return bundled
    standalone = package.parents[1] / "_terrarchive_src"
    if standalone.is_dir():
        return standalone
    source = package.parents[2] / "agent/terrarchive"
    if source.is_dir():
        return source
    raise LocalError("LOCAL_ENGINE_MISSING", "Reinstall prts-chat-mcp from a complete wheel.")


def worker_command(settings: Settings, *args: str) -> list[str]:
    return [
        settings.node_command, "--max-old-space-size=512",
        str(Path(__file__).with_name("node_bridge.mjs")),
        str(engine_directory()), str(settings.corpus_dir), *args,
    ]


def worker_environment():
    # The local engine has no use for any model or PRTS credentials.
    allowed = {"PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE",
               "LANG", "LC_ALL", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"}
    return {k: v for k, v in os.environ.items() if k.upper() in allowed}


class LocalClient:
    def __init__(self, settings: Settings, *, timeout=120, queue_timeout=5):
        self.settings = settings
        self.timeout, self.queue_timeout = timeout, queue_timeout
        self._process = None
        self._lock = asyncio.Lock()
        self._pending = 0
        self._sequence = 0
        self._closed = False

    async def _start(self):
        if self._process is not None and self._process.returncode is None:
            return
        try:
            self._process = await asyncio.create_subprocess_exec(
                *worker_command(self.settings),
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL, env=worker_environment(),
                limit=MAX_RESPONSE + 1,
            )
        except FileNotFoundError:
            raise LocalError("NODE_NOT_FOUND", "Install Node.js >= 22.19 or set PRTS_NODE.") from None

    async def _stop(self):
        process, self._process = self._process, None
        if process is None:
            return
        if process.returncode is None:
            try:
                process.terminate()
            except ProcessLookupError:
                pass
        try:
            await asyncio.wait_for(process.wait(), 2)
        except TimeoutError:
            process.kill()
            await process.wait()

    async def call(self, method, arguments=None):
        if self._closed:
            raise LocalError("LOCAL_CLOSED")
        if self._pending >= 9:
            raise LocalError("LOCAL_BUSY", "One local operation is active; retry later.")
        self._pending += 1
        acquired = False
        try:
            try:
                await asyncio.wait_for(self._lock.acquire(), self.queue_timeout)
                acquired = True
            except TimeoutError:
                raise LocalError("LOCAL_BUSY", "Local queue wait exceeded five seconds.") from None
            if self._closed:
                raise LocalError("LOCAL_CLOSED")
            self._sequence += 1
            payload = json.dumps({"id": self._sequence, "method": method, "arguments": arguments or {}},
                                 ensure_ascii=False).encode() + b"\n"
            if len(payload) > 65536:
                raise LocalError("INVALID_REQUEST", "Tool arguments exceed 64 KiB.")
            try:
                async with asyncio.timeout(self.timeout):
                    await self._start()
                    self._process.stdin.write(payload)
                    await self._process.stdin.drain()
                    line = await self._process.stdout.readline()
                    if not line or len(line) > MAX_RESPONSE:
                        raise LocalError("LOCAL_WORKER_FAILED", "Local engine stopped or returned too much data.")
                    value = json.loads(line)
                    if value.get("id") != self._sequence:
                        if value.get("error", {}).get("code") == "NODE_VERSION_REQUIRED":
                            raise LocalError("NODE_VERSION_REQUIRED", value["error"]["message"])
                        raise LocalError("LOCAL_PROTOCOL_ERROR")
                    if value.get("error"):
                        raise LocalError(value["error"]["code"], value["error"].get("message", ""))
                    return value["result"]
            except (TimeoutError, asyncio.CancelledError) as exc:
                # No background search survives cancellation; the next call starts a fresh worker.
                await self._stop()
                if isinstance(exc, asyncio.CancelledError):
                    raise
                raise LocalError("LOCAL_TIMEOUT", "Local worker stopped; narrow the query and retry.") from None
            except LocalError as exc:
                if exc.code in {"LOCAL_WORKER_FAILED", "LOCAL_PROTOCOL_ERROR", "NODE_VERSION_REQUIRED"}:
                    await self._stop()
                raise
            except Exception:
                await self._stop()
                raise LocalError("LOCAL_WORKER_FAILED", "Unable to communicate with the local engine.") from None
        finally:
            self._pending -= 1
            if acquired:
                self._lock.release()

    async def close(self):
        self._closed = True
        async with self._lock:
            await self._stop()
