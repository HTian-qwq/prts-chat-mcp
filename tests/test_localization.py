"""New Endfield attachments must participate in download, hashes and activation."""
import json
import subprocess

import pytest

from corpus_fixture import make_release
from prts_chat_mcp.local import LocalClient, LocalError, engine_directory, worker_environment
from prts_chat_mcp.config import Settings


def install_fixture(node, source, target, *, corrupt=False):
    script = """
      import { readFile } from 'node:fs/promises'
      import { join } from 'node:path'
      const { ensureCorpusRelease } = await import(process.argv[1])
      const [source, target, corrupt] = process.argv.slice(2)
      const pointer = JSON.parse(await readFile(join(source, 'current.json'), 'utf8'))
      const manifest = JSON.parse(await readFile(join(source, pointer.release_id, 'release-manifest.json'), 'utf8'))
      const requests = []
      const fetchImpl = async (url) => {
        const u = new URL(String(url))
        if (u.origin !== 'https://prts.chat') throw new Error('unexpected network origin')
        const prefix = '/api/agent/data/releases/'
        if (!u.pathname.startsWith(prefix)) throw new Error('unexpected request')
        const path = u.pathname.slice(prefix.length)
        requests.push(path)
        if (path === 'current') return Response.json({code: 200, data: {...manifest, mirrors: []}})
        const body = await readFile(join(source, path))
        if (corrupt === 'true' && path.endsWith('/localization/EN.jsonl.gz')) body[body.length - 1] ^= 1
        return new Response(body)
      }
      let result, error, current
      try { result = await ensureCorpusRelease({ releasesDir: target, order: ['site'], fetchImpl }) }
      catch (e) { error = { code: e.code, message: e.message } }
      try { current = JSON.parse(await readFile(join(target, 'current.json'), 'utf8')) } catch {}
      console.log(JSON.stringify({result, error, current, requests}))
    """
    process = subprocess.run(
        [node, "--input-type=module", "-e", script, (engine_directory() / "src/installer.js").as_uri(),
         str(source), str(target), str(corrupt).lower()],
        env=worker_environment(), capture_output=True, text=True, timeout=15,
    )
    assert process.returncode == 0, process.stderr
    return json.loads(process.stdout)


@pytest.mark.asyncio
async def test_localization_download_integrity_and_base_text(node, tmp_path):
    source, target = tmp_path / "source", tmp_path / "installed"
    make_release(source, localization=True)
    outcome = install_fixture(node, source, target)
    assert "error" not in outcome, outcome
    assert outcome["result"]["status"] == "downloaded"
    assert outcome["current"]["release_id"] == "fixture-one"
    for language in ("catalog", "CN", "EN"):
        path = f"fixture-one/endfield_official_game/localization/{language}.jsonl.gz"
        assert path in outcome["requests"]
        assert (target / path).read_bytes() == (source / path).read_bytes()
    local = LocalClient(Settings(mode="local", node_command=node, corpus_dir=target))
    try:
        result = await local.call("corpus_search", {"query": "共同目标", "games": ["endfield"]})
        assert result["documents"]
    finally:
        await local.close()
    # Even attachments unused by CN search must pass full verification on load.
    asset = target / "fixture-one/endfield_official_game/localization/EN.jsonl.gz"
    data = bytearray(asset.read_bytes())
    data[-1] ^= 1
    asset.write_bytes(data)
    local = LocalClient(Settings(mode="local", node_command=node, corpus_dir=target))
    try:
        with pytest.raises(LocalError, match="INVALID_RELEASE"):
            await local.call("corpus_search", {"query": "共同目标"})
    finally:
        await local.close()


@pytest.mark.parametrize("fault", ["bytes", "metadata", "path", "language", "future_version"])
def test_localization_rejects_corruption_without_activating(node, tmp_path, fault):
    source, target = tmp_path / "source", tmp_path / "installed"
    make_release(source, "fixture-new", localization=True)
    old = make_release(target, "fixture-old")
    manifest_path = source / "fixture-new/endfield_official_game/pack-manifest.json"
    pack = json.loads(manifest_path.read_text())
    if fault == "metadata":
        pack["localization"]["text_count"] += 1  # Valid format, incorrect bound content root.
    elif fault == "path":
        pack["localization"]["languages"]["EN"]["path"] = "../../private.jsonl.gz"
    elif fault == "language":
        pack["localization"]["languages"]["ZZ"] = pack["localization"]["languages"].pop("EN")
    elif fault == "future_version":
        release_path = source / "fixture-new/release-manifest.json"
        manifest = json.loads(release_path.read_text())
        manifest["minimum_agent_version"] = "99.0.0"
        release_path.write_text(json.dumps(manifest))
    manifest_path.write_text(json.dumps(pack))
    outcome = install_fixture(node, source, target, corrupt=fault == "bytes")
    assert "error" in outcome and "result" not in outcome, outcome
    if fault in {"metadata", "path", "language"}:
        assert outcome["error"]["code"] == "INVALID_MANIFEST", outcome
    if fault == "future_version":
        assert outcome["error"]["code"] == "INCOMPATIBLE_RELEASE", outcome
    assert outcome["current"] == {"release_id": "fixture-old", "data_version": old["data_version"]}
