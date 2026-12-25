"""Settings come from the environment, so the server's unit file is the only place to look."""

import ipaddress
import os
from dataclasses import dataclass
from pathlib import Path


PAGE_DIR = Path(__file__).parent / "dist"    # `npm run build:hub` in frontend/ writes it

LOOPBACK = ("127.0.0.1", "localhost", "::1")
HOME_NETWORKS = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]


class SettingsError(Exception):
    pass


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    secure: bool      # HTTPS in front: Secure cookies and an https Origin
    host: str
    port: int
    wifi: str = ""    # this computer's address at home; the hub answers there as well, without HTTPS
    max_package_bytes: int = 4096 * 2**20
    page_dir: Path = PAGE_DIR    # the built page for relatives
    # Originals that wait on the hub, per link. Everybody at a gathering shares one.
    event_quota_bytes: int = 20480 * 2**20
    member_quota_bytes: int = 5120 * 2**20
    min_free_bytes: int = 256 * 2**20    # below this no contribution with a file is taken


def megabytes(name: str, default: int) -> int:
    raw = os.environ.get(name, str(default))
    if not raw.isdigit():
        raise SettingsError(f"{name} is not a number: {raw}")
    return int(raw) * 2**20


def home_address(raw: str) -> str:
    """Only an address that cannot be reached from the internet: 0.0.0.0 would be every network."""
    try:
        address = ipaddress.IPv4Address(raw)
    except ValueError:
        address = None
    if address is None or not any(address in network for network in HOME_NETWORKS):
        raise SettingsError(f"HUB_WIFI is not an address of a home network: {raw}")
    return str(address)


def load_settings() -> Settings:
    raw = os.environ.get("HUB_DATA_DIR", "").strip()
    if not raw:
        raise SettingsError("HUB_DATA_DIR is not set; it names the folder that holds the hub's data")
    data_dir = Path(raw)
    # Not created here: a mistyped path must not turn into a new, empty hub.
    if not data_dir.is_dir():
        raise SettingsError(f"HUB_DATA_DIR is not an existing folder: {data_dir}")
    port = os.environ.get("HUB_PORT", "8100")
    if not port.isdigit():
        raise SettingsError(f"HUB_PORT is not a number: {port}")
    secure, host = os.environ.get("HUB_DEV_INSECURE") != "1", os.environ.get("HUB_HOST", "127.0.0.1")
    wifi = os.environ.get("HUB_WIFI", "").strip()
    if not secure and host not in LOOPBACK:
        raise SettingsError(f"without HTTPS the hub answers only this computer, not on {host}")
    if wifi and secure:     # on a server a stray HUB_WIFI stops the hub instead of weakening it
        raise SettingsError("HUB_WIFI is for a hub at home, see scripts/hub-local.sh")
    return Settings(
        data_dir=data_dir,
        secure=secure,
        host=host,
        port=int(port),
        wifi=home_address(wifi) if wifi else "",
        max_package_bytes=megabytes("HUB_MAX_PACKAGE_MB", 4096),
        page_dir=Path(os.environ.get("HUB_PAGE_DIR", "").strip() or PAGE_DIR),
        event_quota_bytes=megabytes("HUB_EVENT_QUOTA_MB", 20480),
        member_quota_bytes=megabytes("HUB_MEMBER_QUOTA_MB", 5120),
        min_free_bytes=megabytes("HUB_MIN_FREE_MB", 256),
    )
