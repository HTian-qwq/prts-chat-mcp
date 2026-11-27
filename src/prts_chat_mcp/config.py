from __future__ import annotations

from dataclasses import dataclass, field
import os
from pathlib import Path
from urllib.parse import urlsplit


@dataclass(frozen=True)
class Settings:
    backend_url: str = "https://prts.chat"
    transport: str = "stdio"
    host: str = "127.0.0.1"
    port: int = 5570
    allowed_hosts: tuple[str, ...] = ("127.0.0.1:*", "localhost:*")
    allowed_origins: tuple[str, ...] = ()
    api_key: str = field(default="", repr=False)
    forwarding_secret: str = field(default="", repr=False)
    trusted_proxy_ips: str = "127.0.0.1,::1"
    mode: str = "auto"
    corpus_dir: Path = field(default_factory=lambda: Path(
        os.getenv("XDG_DATA_HOME", str(Path.home() / ".local/share"))
    ) / "prts-chat-mcp/corpus/releases")
    node_command: str = "node"

    def __post_init__(self):
        url = urlsplit(self.backend_url)
        if (url.scheme not in {"http", "https"} or not url.hostname
                or url.username or url.password or url.query or url.fragment):
            raise ValueError("PRTS_BACKEND_URL must be a trusted HTTP(S) base URL")
        if self.transport not in {"stdio", "streamable-http"}:
            raise ValueError("PRTS_MCP_TRANSPORT must be stdio or streamable-http")
        complete = bool(self.api_key.strip())
        if self.mode == "auto":
            mode = "cloud" if self.transport == "streamable-http" else "hybrid" if complete else "local"
            object.__setattr__(self, "mode", mode)
        if self.mode not in {"local", "hybrid", "cloud"}:
            raise ValueError("PRTS_MCP_MODE must be local, hybrid or cloud")
        if self.transport == "streamable-http" and self.mode != "cloud":
            raise ValueError("local corpus tools run on the caller's machine via stdio; HTTP uses cloud mode")
        if self.transport == "stdio" and self.mode != "local" and not complete:
            raise ValueError("cloud/hybrid requires PRTS_API_KEY")
        object.__setattr__(self, "corpus_dir", Path(self.corpus_dir).expanduser().resolve())

    @property
    def local_enabled(self):
        return self.mode in {"local", "hybrid"}

    @property
    def cloud_enabled(self):
        return self.mode in {"cloud", "hybrid"}

    @classmethod
    def from_env(cls):
        def csv(name, default):
            return tuple(v.strip() for v in os.getenv(name, default).split(",") if v.strip())
        return cls(
            backend_url=os.getenv("PRTS_BACKEND_URL", "https://prts.chat").rstrip("/"),
            transport=os.getenv("PRTS_MCP_TRANSPORT", "stdio"),
            host=os.getenv("PRTS_MCP_HOST", "127.0.0.1"),
            port=int(os.getenv("PRTS_MCP_PORT", "5570")),
            allowed_hosts=csv("PRTS_MCP_ALLOWED_HOSTS", "127.0.0.1:*,localhost:*"),
            allowed_origins=csv("PRTS_MCP_ALLOWED_ORIGINS", ""),
            api_key=os.getenv("PRTS_API_KEY", ""),
            forwarding_secret=os.getenv("PRTS_MCP_IP_FORWARDING_SECRET", ""),
            trusted_proxy_ips=os.getenv("PRTS_MCP_TRUSTED_PROXY_IPS", "127.0.0.1,::1"),
            mode=os.getenv("PRTS_MCP_MODE", "auto"),
            corpus_dir=Path(os.getenv("PRTS_CORPUS_DIR", str(
                Path(os.getenv("XDG_DATA_HOME", str(Path.home() / ".local/share")))
                / "prts-chat-mcp/corpus/releases"
            ))),
            node_command=os.getenv("PRTS_NODE", "node"),
        )

    def stdio_headers(self):
        return {"authorization": "Bearer " + self.api_key}
