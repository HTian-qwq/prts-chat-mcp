import asyncio
import json
import subprocess

import httpx
from mcp import Client
import pytest

from prts_chat_mcp.backend import BackendClient
from prts_chat_mcp.config import Settings
from prts_chat_mcp.local import LocalClient, LocalError, engine_directory, worker_command, worker_environment
from prts_chat_mcp.server import create_server
from corpus_fixture import make_release


@pytest.fixture
def corpus(tmp_path):
    root = tmp_path / "releases"
    make_release(root)
    return root


def config(node, corpus):
    return Settings(mode="local", node_command=node, corpus_dir=corpus)


@pytest.mark.asyncio
async def test_local_no_keys_tools_search_read_pagination_and_timeline(node, corpus):
    server, backend = create_server(config(node, corpus))
    assert backend is None
    async with Client(server) as client:
        tools = (await client.list_tools()).tools
        assert {t.name for t in tools} == {"corpus_status", "corpus_search", "corpus_read", "timeline_search"}
        assert all(t.annotations.read_only_hint and not t.annotations.open_world_hint for t in tools)
        status = (await client.call_tool("corpus_status")).structured_content
        assert status["installed"] and not status["loaded"] and not status["network_access"]
        response = await client.call_tool("corpus_search", {"query": "共同目标", "games": ["endfield"]})
        assert not response.is_error, response
        result = response.structured_content
        assert result["documents"] and all(d["game"] == "endfield" for d in result["documents"])
        document = result["documents"][0]
        locator = {"document_uid": document["document_uid"]} if document.get("document_uid") else {"title": document["title"]}
        read = await client.call_tool("corpus_read", {**locator, "mode": "document", "max_lines": 2})
        assert not read.is_error, read
        first = read.structured_content
        assert [line["line"] for line in first["primary"]["lines"]] == [1, 2]
        second = await client.call_tool("corpus_read", first["page"]["continuation"])
        assert not second.is_error, second
        assert second.structured_content["primary"]["lines"][0]["line"] == 3
        timeline = await client.call_tool("timeline_search", {"query": "共同目标"})
        assert not timeline.is_error, timeline
        assert "凯尔希" in json.dumps(timeline.structured_content, ensure_ascii=False)
        warm = (await client.call_tool("corpus_status")).structured_content
        assert warm["loaded"] and warm["cache"]["body_bytes"] > 0


@pytest.mark.asyncio
async def test_schema_matches_shared_plugin_surface(node, corpus):
    local = LocalClient(config(node, corpus))
    try:
        source = await local.call("describe")
    finally:
        await local.close()
    server, _ = create_server(config(node, corpus))
    async with Client(server) as client:
        for tool in (await client.list_tools()).tools:
            if tool.name in source:
                assert set(tool.input_schema["properties"]) == set(source[tool.name]["properties"])
                # Enum restrictions must agree; Python adds null for optional arguments.
                for key, shared in source[tool.name]["properties"].items():
                    current = tool.input_schema["properties"][key]
                    current = next((s for s in current.get("anyOf", []) if s.get("type") != "null"), current)
                    if "enum" in shared:
                        assert current["enum"] == shared["enum"]
                    if "enum" in shared.get("items", {}):
                        assert current["items"]["enum"] == shared["items"]["enum"]


@pytest.mark.asyncio
async def test_warm_worker_version_change_rejects_old_continuation(node, corpus):
    local = LocalClient(config(node, corpus))
    try:
        search = await local.call("corpus_search", {"query": "共同目标", "games": ["arknights"], "resource_types": ["story"]})
        pid = local._process.pid
        page = search["page"]
        assert page["next_after"] is not None
        seen = [d["title"] for d in search["documents"]]
        while page["next_after"]:
            search = await local.call("corpus_search", {"query": "共同目标", "games": ["arknights"], "resource_types": ["story"], "after": page["next_after"]})
            seen.extend(d["title"] for d in search["documents"])
            page = search["page"]
        assert len(seen) == len(set(seen)) == 18
        assert local._process.pid == pid
        first = await local.call("corpus_read", {"title": seen[0], "mode": "document", "max_lines": 2})
        old = first["page"]["continuation"]
        make_release(corpus, "fixture-two", "新版")
        with pytest.raises(LocalError, match="PACKAGE_VERSION_MISMATCH"):
            await local.call("corpus_read", old)
        fresh = await local.call("corpus_search", {"query": "新版", "games": ["arknights"]})
        assert fresh["documents"]
        assert local._process.pid == pid
    finally:
        await local.close()


@pytest.mark.asyncio
async def test_missing_corrupt_and_unsafe_requests_never_call_cloud(node, tmp_path):
    calls = []
    async def forbidden(request):
        calls.append(request)
        raise AssertionError("local requests must not use cloud")
    settings = Settings(mode="hybrid", corpus_dir=tmp_path / "missing", node_command=node,
                        api_key="key")
    backend = BackendClient("http://backend", transport=httpx.MockTransport(forbidden))
    server, _ = create_server(settings, backend=backend)
    async with Client(server) as client:
        status = (await client.call_tool("corpus_status")).structured_content
        assert not status["installed"]
        response = await client.call_tool("corpus_search", {"query": "不存在"})
        assert response.is_error and "CORPUS_NOT_INSTALLED" in response.content[0].text
        assert not calls
    make_release(settings.corpus_dir)
    file = settings.corpus_dir / "fixture-one/official_game/shards/00000.jsonl.gz"
    data = bytearray(file.read_bytes())
    data[-1] ^= 1
    file.write_bytes(data)
    local = LocalClient(settings)
    try:
        with pytest.raises(LocalError, match="INVALID_RELEASE"):
            await local.call("corpus_search", {"query": "共同目标"})
    finally:
        await local.close()


@pytest.mark.asyncio
async def test_invalid_regex_and_missing_files_are_model_errors(node, corpus):
    local = LocalClient(config(node, corpus))
    try:
        with pytest.raises(LocalError, match="INVALID_REQUEST"):
            await local.call("corpus_read", {"path": "/etc/passwd"})
        with pytest.raises(LocalError):
            await local.call("corpus_search", {"query": "(a+)+$", "match_mode": "regex"})
        with pytest.raises(LocalError):
            await local.call("corpus_read", {"title": "../private", "mode": "document"})
        missing = await local.call("corpus_search", {"query": "完全不存在的词组"})
        assert missing["documents"] == []
    finally:
        await local.close()


@pytest.mark.asyncio
async def test_worker_timeout_cancellation_and_queue_cleanup(node, corpus, monkeypatch):
    import prts_chat_mcp.local as module
    script = corpus.parent / "slow.mjs"
    script.write_text("process.stdin.resume(); setInterval(() => {}, 1000)")
    real_command = module.worker_command
    monkeypatch.setattr(module, "worker_command", lambda settings: [node, str(script)])
    local = LocalClient(config(node, corpus), timeout=0.05)
    with pytest.raises(LocalError, match="LOCAL_TIMEOUT"):
        await local.call("corpus_status")
    assert local._process is None and local._pending == 0
    local.timeout = 10
    local.queue_timeout = 0.02
    pending = asyncio.create_task(local.call("corpus_status"))
    while local._process is None:
        await asyncio.sleep(0.001)
    process = local._process
    with pytest.raises(LocalError, match="LOCAL_BUSY"):
        await local.call("corpus_status")
    pending.cancel()
    with pytest.raises(asyncio.CancelledError):
        await pending
    assert process.returncode is not None and local._pending == 0
    monkeypatch.setattr(module, "worker_command", real_command)
    assert (await local.call("corpus_status"))["installed"]
    await local.close()


def test_offline_install_reuses_plugin_release(node, corpus):
    result = subprocess.run(worker_command(config(node, corpus), "install"),
                            env=worker_environment(), capture_output=True, text=True, timeout=10)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["status"] == "present"
    assert engine_directory().joinpath("shared/search.js").is_file()


def test_config_defaults_and_credentials_not_forwarded(monkeypatch):
    assert Settings().mode == "local"
    assert Settings(transport="streamable-http").mode == "cloud"
    with pytest.raises(ValueError, match="stdio"):
        Settings(transport="streamable-http", mode="local")
    monkeypatch.setenv("PRTS_API_KEY", "secret1")
    monkeypatch.setenv("PRTS_AUDIT_KEY", "secret2")
    monkeypatch.setenv("OPENAI_API_KEY", "secret3")
    assert all(key not in worker_environment() for key in ("PRTS_API_KEY", "PRTS_AUDIT_KEY", "OPENAI_API_KEY"))

@pytest.mark.asyncio
async def test_actual_local_stdio_process_without_keys(node, corpus):
    import sys
    from pathlib import Path
    from mcp import StdioServerParameters
    env = {**worker_environment(),
           "PYTHONPATH": str(Path(__file__).resolve().parents[1] / "src"),
           "PRTS_MCP_TRANSPORT": "stdio", "PRTS_MCP_MODE": "local",
           "PRTS_NODE": node, "PRTS_CORPUS_DIR": str(corpus)}
    async with Client(StdioServerParameters(command=sys.executable,
                                           args=["-m", "prts_chat_mcp"], env=env),
                      read_timeout_seconds=10) as client:
        assert {t.name for t in (await client.list_tools()).tools} == {
            "corpus_status", "corpus_search", "corpus_read", "timeline_search",
        }
        result = await client.call_tool("corpus_search", {"query": "共同目标", "games": ["endfield"]})
        assert not result.is_error and result.structured_content["documents"], result
        resource = await client.read_resource("prts://retrieval-guide")
        assert "corpus_search" in resource.contents[0].text
