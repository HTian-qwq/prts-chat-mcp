"""Bundle the existing Terrarchive engine, without DSH, UI assets or corpus data."""

from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class CustomBuildHook(BuildHookInterface):
    def initialize(self, version, build_data):
        root = Path(self.root)
        source = root / "_terrarchive_src"
        if not source.is_dir():
            source = root.parent / "agent/terrarchive"  # Original PRTS monorepo.
        if not source.is_dir():
            raise RuntimeError("Terrarchive source missing; use a complete prts-chat-mcp checkout or source distribution")
        files = [source / p for p in (
            "package.json", "LICENSE", "THIRD_PARTY_NOTICES.md", "GAME_ASSETS.md",
            "src/store.js", "src/installer.js", "src/release-compatibility.js",
            "resources/entity-routing.json",
        )]
        files.extend(sorted((source / "shared").rglob("*.js")))
        target = "prts_chat_mcp/_terrarchive" if self.target_name == "wheel" else "_terrarchive_src"
        for path in files:
            build_data["force_include"][str(path)] = f"{target}/{path.relative_to(source).as_posix()}"
