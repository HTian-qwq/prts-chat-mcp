import asyncio
import json

import httpx
from mcp import Client
import pytest

from prts_chat_mcp.backend import BackendClient
from prts_chat_mcp.config import Settings
from prts_chat_mcp.server import create_http_app, create_server


def settings(**kwargs):
    kwargs.setdefault("mode", "cloud")
    return Settings(api_key="prts-test", **kwargs)


def backend(handler):
    return BackendClient("http://backend", transport=httpx.MockTransport(handler))


def headers(name="one"):
    return {"Authorization": "Bearer key-" + name,
            "Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18"}


@pytest.mark.asyncio
async def test_discovery_schemas_and_stdio_tool_calls():
    seen = []
    async def respond(request):
        seen.append(request)
        return httpx.Response(200, json={"request_id": "ext_" + "1" * 32, "sources": []})
    server, client = create_server(settings(), backend=backend(respond))
    async with Client(server) as mcp:
        tools = (await mcp.list_tools()).tools
        assert {t.name for t in tools} == {"cloud_search", "cloud_inspect", "source_read"}
        schemas = json.dumps([t.input_schema for t in tools])
        assert "api_key" not in schemas and "audit_key" not in schemas and '"ctx"' not in schemas
        result = await mcp.call_tool("cloud_search", {"query": "终末地剧情", "games": ["endfield"]})
        assert not result.is_error
        assert result.structured_content["request_id"].startswith("ext_")
        assert seen[0].headers["authorization"] == "Bearer prts-test"
        assert not any(h.startswith("x-prts-audit-") for h in seen[0].headers)
        assert "secret-test" not in seen[0].content.decode()
        await mcp.call_tool("cloud_inspect", {"request_id": "ext_" + "1" * 32})
        await mcp.call_tool("source_read", {"request_id": "ext_" + "1" * 32,
                                            "evidence_id": "evi_" + "2" * 24})
        assert [r.url.path for r in seen] == ["/api/external/v1/search", "/api/external/v1/inspect", "/api/external/v1/source"]
        invalid = await mcp.call_tool("source_read", {"request_id": "ext_" + "1" * 32,
                                                     "evidence_id": "evi_" + "2" * 24, "max_chars": 20001})
        assert invalid.is_error and len(seen) == 3
    assert client.http.is_closed


@pytest.mark.asyncio
async def test_errors_redacted_and_never_retried():
    calls = []
    async def respond(request):
        calls.append(request)
        return httpx.Response(429, json={"detail": "PRTS_RATE_LIMITED"}, headers={"Retry-After": "30"})
    server, _ = create_server(settings(), backend=backend(respond))
    async with Client(server) as mcp:
        result = await mcp.call_tool("cloud_search", {"query": "剧情"})
        assert result.is_error
        assert "PRTS_RATE_LIMITED; retry_after=30s" in result.content[0].text
        assert len(calls) == 1
    server, _ = create_server(settings(), backend=backend(lambda request: httpx.Response(
        500, json={"detail": "sensitive database address and secret-test"},
    )))
    async with Client(server) as mcp:
        result = await mcp.call_tool("cloud_search", {"query": "剧情"})
        assert result.is_error
        assert "secret-test" not in result.content[0].text
        assert "PRTS_BACKEND_REJECTED" in result.content[0].text


@pytest.mark.asyncio
async def test_http_protocol_auth_per_request_isolation_and_origins():
    calls = []
    async def respond(request):
        await asyncio.sleep(0)
        calls.append(request)
        if request.url.path.endswith("/access"):
            return httpx.Response(200, json={"client_id": "ok"})
        return httpx.Response(200, json={"caller": request.headers["authorization"]})
    app = create_http_app(settings(transport="streamable-http", allowed_hosts=("test",),
                                   forwarding_secret="test-forwarding-secret"), backend=backend(respond))
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://test") as http:
            listing = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
            denied = await http.post("/mcp", json=listing)
            assert denied.status_code == 401
            assert not calls  # Server-wide stdio credentials cannot authenticate HTTP users.
            initialized = await http.post("/mcp", headers={**headers(),
                "X-PRTS-Client-IP": "203.0.113.123", "X-PRTS-Client-Time": "1",
                "X-PRTS-Client-Signature": "caller-forgery"}, json={
                "jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {
                    "protocolVersion": "2025-06-18", "capabilities": {},
                    "clientInfo": {"name": "integration-test", "version": "1"},
                },
            })
            assert initialized.status_code == 200, initialized.text
            listed = await http.post("/mcp", headers=headers(), json=listing)
            assert len(listed.json()["result"]["tools"]) == 3
            malicious = await http.post("/mcp", headers={**headers(), "Origin": "https://evil.example"}, json=listing)
            assert malicious.status_code == 403
            malicious_host = await http.post("/mcp", headers={**headers(), "Host": "evil.example"}, json=listing)
            assert malicious_host.status_code == 421
            invocation = {"jsonrpc": "2.0", "id": 2, "method": "tools/call",
                          "params": {"name": "cloud_search", "arguments": {"query": "原文"}}}
            responses = await asyncio.gather(*(http.post("/mcp", headers=headers(n), json=invocation)
                                               for n in ("one", "two")))
            for name, response in zip(("one", "two"), responses):
                assert response.status_code == 200, response.text
                assert response.json()["result"]["structuredContent"]["caller"] == "Bearer key-" + name
            searches = [r for r in calls if r.url.path.endswith("/search")]
            assert {r.headers["authorization"] for r in searches} == {"Bearer key-one", "Bearer key-two"}
            assert all(r.headers["x-prts-client-ip"] == "127.0.0.1" for r in calls)
            assert all(r.headers["x-prts-client-signature"] != "caller-forgery" for r in calls)
            assert all(not any(h.startswith("x-prts-audit-") for h in r.headers) for r in searches)
            oversized = await http.post("/mcp", headers=headers(), content=b"x" * 65537)
            assert oversized.status_code == 413


@pytest.mark.asyncio
async def test_backend_size_timeouts_and_redirects():
    from prts_chat_mcp.backend import BackendError
    client = backend(lambda request: httpx.Response(200, content=b"x" * (1024 * 1024 + 1)))
    with pytest.raises(BackendError, match="PRTS_RESPONSE_TOO_LARGE"):
        await client.call("search", {k.lower(): v for k, v in headers().items()}, {"query": "原文"})
    await client.close()
    seen = []
    def redirect(request):
        seen.append(request)
        return httpx.Response(302, headers={"location": "https://evil.example"})
    client = backend(redirect)
    with pytest.raises(BackendError, match="PRTS_BACKEND_REJECTED"):
        await client.call("access", {k.lower(): v for k, v in headers().items()})
    assert len(seen) == 1
    await client.close()
    def timeout(request):
        raise httpx.ReadTimeout("private info")
    client = backend(timeout)
    with pytest.raises(BackendError, match="PRTS_BACKEND_TIMEOUT"):
        await client.call("access", {k.lower(): v for k, v in headers().items()})
    await client.close()


def test_settings_require_prts_key_and_hide_secrets():
    with pytest.raises(ValueError, match="cloud/hybrid requires"):
        Settings(mode="cloud")
    assert "prts-test" not in repr(settings())
    assert Settings(transport="streamable-http").transport == "streamable-http"


@pytest.mark.asyncio
async def test_actual_stdio_process_discovery():
    import os
    from pathlib import Path
    import sys
    from mcp import StdioServerParameters
    env = {**os.environ, "PYTHONPATH": str(Path(__file__).resolve().parents[1] / "src"),
           "PRTS_MCP_TRANSPORT": "stdio", "PRTS_MCP_MODE": "cloud", "PRTS_API_KEY": "test"}
    env = {name: value for name, value in env.items() if not name.startswith("PRTS_AUDIT_")}
    async with Client(StdioServerParameters(command=sys.executable,
                                           args=["-m", "prts_chat_mcp"], env=env),
                      read_timeout_seconds=5) as client:
        assert {t.name for t in (await client.list_tools()).tools} == {
            "cloud_search", "cloud_inspect", "source_read",
        }


def test_prts_key_alone_enables_hybrid_and_old_audit_env_is_ignored(monkeypatch):
    monkeypatch.setenv("PRTS_MCP_MODE", "auto")
    monkeypatch.setenv("PRTS_MCP_TRANSPORT", "stdio")
    monkeypatch.delenv("PRTS_API_KEY", raising=False)
    for name in ("PRTS_AUDIT_BASE_URL", "PRTS_AUDIT_MODEL", "PRTS_AUDIT_KEY"):
        monkeypatch.setenv(name, "obsolete-secret")
    assert Settings.from_env().mode == "local"
    monkeypatch.setenv("PRTS_API_KEY", "prts-test")
    config = Settings.from_env()
    assert config.mode == "hybrid"
    assert config.stdio_headers() == {"authorization": "Bearer prts-test"}
    assert "obsolete-secret" not in repr(config)


@pytest.mark.asyncio
async def test_http_backend_drops_obsolete_audit_headers():
    seen = []

    def respond(request):
        seen.append(request)
        return httpx.Response(200, json={"client_id": "ok"})

    client = backend(respond)
    try:
        await client.call("access", {
            "authorization": "Bearer key-one", "x-prts-audit-base-url": "https://caller.example",
            "x-prts-audit-model": "old-model", "x-prts-audit-key": "obsolete-secret",
        })
        assert seen[0].headers["authorization"] == "Bearer key-one"
        assert not any(h.startswith("x-prts-audit-") for h in seen[0].headers)
        assert "obsolete-secret" not in str(seen[0].headers)
    finally:
        await client.close()
