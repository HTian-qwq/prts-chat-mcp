import argparse
import asyncio
import json
import logging
import os
from pathlib import Path

from prts_chat_mcp.config import Settings
from prts_chat_mcp.local import LocalClient, LocalError, worker_command, worker_environment
from prts_chat_mcp.server import create_http_app, create_server


async def manage_corpus(args):
    defaults = Settings()
    settings = Settings(mode="local", corpus_dir=args.directory or os.getenv("PRTS_CORPUS_DIR") or defaults.corpus_dir,
                        node_command=os.getenv("PRTS_NODE", "node"))
    if args.action == "status":
        local = LocalClient(settings)
        try:
            print(json.dumps(await local.call("corpus_status"), ensure_ascii=False, indent=2))
        finally:
            await local.close()
        return 0
    # Downloads/activation are a user-invoked CLI action, never an MCP tool.
    command = worker_command(settings, args.action, *([args.release_id] if args.release_id else []))
    process = await asyncio.create_subprocess_exec(*command, env=worker_environment())
    try:
        return await process.wait()
    except (asyncio.CancelledError, KeyboardInterrupt):
        if process.returncode is None:
            process.terminate()
            try:
                await asyncio.wait_for(process.wait(), 10)
            except TimeoutError:
                process.kill()
                await process.wait()
        raise


def main():
    parser = argparse.ArgumentParser(description="PRTS local corpus and optional cloud MCP tools")
    commands = parser.add_subparsers(dest="command")
    corpus = commands.add_parser("corpus", help="Manage local data; no model/API key required")
    corpus.add_argument("action", choices=["install", "update", "status"])
    corpus.add_argument("--directory", type=Path, help="Terrarchive releases directory")
    corpus.add_argument("--release-id", help="Optional current release pin")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING)
    if args.command == "corpus":
        try:
            raise SystemExit(asyncio.run(manage_corpus(args)))
        except (LocalError, FileNotFoundError) as exc:
            parser.exit(1, str(exc) + "\n")
    settings = Settings.from_env()
    if settings.transport == "stdio":
        server, _ = create_server(settings)
        server.run(transport="stdio")
    else:
        import uvicorn
        uvicorn.run(create_http_app(settings), host=settings.host, port=settings.port,
                    forwarded_allow_ips=settings.trusted_proxy_ips,
                    access_log=False, log_level="warning", limit_concurrency=64,
                    backlog=64, timeout_keep_alive=5)


if __name__ == "__main__":
    main()
