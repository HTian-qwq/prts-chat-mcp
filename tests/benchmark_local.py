"""Read-only local corpus probe. No network, model calls, download or activation.

PRTS_NODE=/path/to/node python tests/benchmark_local.py /path/to/releases
"""
import asyncio
import json
from pathlib import Path
import os
import sys
import time

from prts_chat_mcp.config import Settings
from prts_chat_mcp.local import LocalClient


async def main():
    client = LocalClient(Settings(mode="local", corpus_dir=Path(sys.argv[1]),
                                  node_command=os.getenv("PRTS_NODE", "node")))
    rows = []
    try:
        initial = await client.call("corpus_status")
        queries = [
            {"query": "凯尔希", "resource_types": ["character_profile"], "games": ["arknights"]},
            {"query": "管理员", "resource_types": ["original_story"], "games": ["endfield"]},
            {"resource_types": ["character_bundle"], "character_names": ["阿米娅"]},
        ]
        for query in queries:
            measurements = []
            for _ in range(2):
                started = time.perf_counter()
                result = await client.call("corpus_search", query)
                measurements.append(round((time.perf_counter() - started) * 1000, 1))
            document = result["documents"][0]
            locator = {"document_uid": document["document_uid"]} if document.get("document_uid") else {"title": document["title"]}
            started = time.perf_counter()
            read = await client.call("corpus_read", {**locator, "mode": "document", "max_lines": 8})
            rows.append({"query": query, "first_ms": measurements[0], "repeat_ms": measurements[1],
                         "read_ms": round((time.perf_counter() - started) * 1000, 1),
                         "documents": len(result["documents"]), "read_lines": len(read["primary"]["lines"])})
        final = await client.call("corpus_status")
        print(json.dumps({"release_id": initial["release_id"], "documents": initial["document_count"],
                          "measurements": rows, "cache": final["cache"], "memory": final["memory"]},
                         ensure_ascii=False, indent=2))
    finally:
        await client.close()


if __name__ == "__main__":
    asyncio.run(main())
