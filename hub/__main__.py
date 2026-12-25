"""`HUB_DATA_DIR=<folder> python3 -m hub` starts the hub."""

import socket
import sys

import uvicorn

from .app import asgi
from .settings import Settings, SettingsError, load_settings


def main() -> None:
    try:
        settings = load_settings()
    except SettingsError as error:
        sys.exit(f"hub: {error}")
    # One process only: the attempt limit is counted in memory. uvicorn believes
    # X-Forwarded-For from 127.0.0.1 alone, which is where the reverse proxy runs.
    if settings.wifi:
        return run_at_home(settings)
    uvicorn.run(asgi, factory=True, host=settings.host, port=settings.port, server_header=False)


def run_at_home(settings: Settings) -> None:
    """Two addresses and not 0.0.0.0, which would be the VPN and every other network as well."""
    try:
        sockets = [socket.create_server((host, settings.port), backlog=2048)
                   for host in (settings.host, settings.wifi)]
    except OSError as error:
        sys.exit(f"hub: port {settings.port} cannot be used: {error}")
    uvicorn.Server(uvicorn.Config(asgi, factory=True, server_header=False)).run(sockets=sockets)


if __name__ == "__main__":
    main()
