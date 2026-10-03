# Terrarchive engine source

This directory contains the engine files used by prts-chat-mcp, copied from
`agent/terrarchive` in the PRTS.chat workspace. The upstream project is
[prts-terrarchive](https://github.com/HTian-qwq/prts-terrarchive).

`../terrarchive-source.json` records the upstream engine version and SHA-256 of
each copied file. This is the same engine subset included by the existing
wheel/sdist build; corpus data, DSH, UI and game assets are distributed separately.

The build and source checkout use this snapshot so they work independently of
the original workspace. When updating the engine, refresh the files listed in
`hatch_build.py`, update `terrarchive-source.json`, and rerun the MCP tests and
sdist-to-wheel build.

The existing upstream license and notices are preserved in `LICENSE`,
`THIRD_PARTY_NOTICES.md`, and `GAME_ASSETS.md`.
