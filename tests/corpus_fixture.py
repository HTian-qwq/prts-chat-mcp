"""Small real-format, checksum-bound releases; never use production data in unit tests."""
import gzip
import hashlib
import json
from pathlib import Path


def canonical(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()


def digest(value):
    return hashlib.sha256(value).hexdigest()


def make_release(root: Path, release_id="fixture-one", text="初版", *, localization=False):
    packs = {}
    for game, pack_id in (("arknights", "official_game"), ("endfield", "endfield_official_game")):
        records = []
        for number in range(18 if game == "arknights" else 2):
            title = f"本地{game}剧情{number}"
            prefix = f"official_game:story:test-{number}" if game == "arknights" else f"prts:endfield:story/test-{number}"
            lines = [{"line_number": i + 1, "line_type": "dialogue", "speaker_raw": speaker, "text": body}
                     for i, (speaker, body) in enumerate([
                         ("", "开场"), ("凯尔希", f"罗德岛的共同目标，{text}"),
                         ("博士", "继续前进"), ("", "尾声"),
                     ])]
            records.append({"document": {
                "game": game, "document_id": f"{game}:story:{number}",
                "document_type": "story", "document_kind": "story", "document_category": "main" if game == "arknights" else "endfield_original",
                "resource_type": "story" if game == "arknights" else "original_story", "content_type": "dialogue",
                "activity_id": "test", "activity_name": "测试活动", "collection_name": "测试任务",
                "display_title": title, "story_name": title, "story_code": f"T-{number}",
                "source_ref_prefix": prefix, "line_count": len(lines), "sequence_index": number,
            }, "lines": lines, "speakers": ["凯尔希", "博士"],
                "local_integrity": {"algorithm": "sha256:joined-lines-v1", "sha256": digest("\n".join(line["text"] for line in lines).encode())}})
        packs[pack_id] = records
    timeline = {"activity_id": "test", "activity_name": "测试活动", "events": [{
        "event_id": "tle_" + "a" * 24, "time": {"year_start": 1097, "year_end": 1097, "display": "1097年"},
        "event": "凯尔希与博士开始新的共同目标", "sources": [{"title": "原文出处"}],
    }], "source": "PRTS Wiki《泰拉年表》"}
    text_line = json.dumps(timeline, ensure_ascii=False)
    packs["references"] = [{"document": {
        "document_id": "client:references:timeline", "document_type": "reference", "document_kind": "reference",
        "display_title": "活动时间线", "path": "activity_timelines.jsonl", "line_count": 1,
        "source_ref_prefix": "client_data:references:" + "c" * 24,
    }, "lines": [{"line_number": 1, "line_type": "narration", "speaker_raw": "", "text": text_line}],
        "speakers": [], "local_integrity": {"sha256": digest(text_line.encode())}}]
    summaries, bindings = [], []
    for pack_id, records in packs.items():
        raw = b"".join(json.dumps(r, ensure_ascii=False).encode() + b"\n" for r in records)
        zipped = gzip.compress(raw, mtime=0)
        directory = root / release_id / pack_id
        (directory / "shards").mkdir(parents=True)
        (directory / "shards/00000.jsonl.gz").write_bytes(zipped)
        asset = {"path": "shards/00000.jsonl.gz", "sha256": digest(zipped),
                 "compressed_size": len(zipped), "uncompressed_size": len(raw)}
        pack = {"algorithm": "prts-browser-corpus-pack-v1", "schema_version": 1, "pack_id": pack_id,
                "data_version": digest(raw), "document_count": len(records),
                "line_count": sum(len(r["lines"]) for r in records), "compressed_size": len(zipped),
                "uncompressed_size": len(raw), "shards": [asset], "search_index": {"shards": []}}
        localized_assets = []
        if localization and pack_id == "endfield_official_game":
            (directory / "localization").mkdir()
            for language, body in (("catalog", {"id": "test-text", "source": "CN"}),
                                   ("CN", {"id": "test-text", "text": "共同目标"}),
                                   ("EN", {"id": "test-text", "text": "A common goal"})):
                raw_language = json.dumps(body, ensure_ascii=False).encode() + b"\n"
                compressed = gzip.compress(raw_language, mtime=0)
                path = f"localization/{language}.jsonl.gz"
                (directory / path).write_bytes(compressed)
                localized_assets.append({"path": path, "sha256": digest(compressed),
                                         "compressed_size": len(compressed), "uncompressed_size": len(raw_language)})
            pack["localization"] = {"algorithm": "prts-official-localization-v1", "schema_version": 1,
                                    "game": "endfield", "source_language": "CN", "text_count": 1,
                                    "catalog": localized_assets[0],
                                    "languages": dict(zip(("CN", "EN"), localized_assets[1:]))}
            for size in ("compressed_size", "uncompressed_size"):
                pack[size] += sum(item[size] for item in localized_assets)
        (directory / "pack-manifest.json").write_text(json.dumps(pack))
        summaries.append({k: pack[k] for k in ("pack_id", "data_version", "document_count", "line_count",
                                               "compressed_size", "uncompressed_size")})
        summaries[-1].update(manifest_path=f"{pack_id}/pack-manifest.json", authority="official", shard_count=1 + len(localized_assets))
        bindings.append({"pack_id": pack_id, "data_version": pack["data_version"], "authority": "official",
                         "shards": [{"path": asset["path"], "sha256": asset["sha256"]}], "search_index_shards": []})
        if "localization" in pack:
            bindings[-1]["localization"] = pack["localization"]
    version = digest(canonical({"compiler_version": "test-v1", "source_snapshot": "test-v1", "packs": bindings}))
    manifest = {"algorithm": "prts-browser-corpus-release-v1", "release_id": release_id,
                "schema_version": 1, "minimum_agent_version": "0.2.0" if localization else "0.1.0", "compiler_version": "test-v1",
                "source_update_id": "local-snapshot:test-v1", "data_version": version, "corpus_version": version,
                "content_tree_sha256": version, "required_packs": list(packs), "packs": summaries}
    manifest.update({k: sum(s[k] for s in summaries) for k in ("document_count", "line_count", "compressed_size", "uncompressed_size")})
    (root / release_id / "release-manifest.json").write_text(json.dumps(manifest))
    (root / "current.json").write_text(json.dumps({"release_id": release_id, "data_version": version}))
    return manifest
