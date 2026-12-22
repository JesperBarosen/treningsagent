"""Evals write to the database they connect to, so by default they only accept
one on this machine (session 5, E15): the .env database is production.

Called before any connection is made. The message never holds the URL or the
host, because either can carry a password or name the project.

A tunnel (such as ssh -L) from a port on this machine to a remote database looks
local and cannot be seen here: never open one to production while evals run.
"""

import os

import psycopg
from psycopg.conninfo import conninfo_to_dict

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}

REFUSED = ("refusing to run: DATABASE_URL is not a database on this machine. Set DATABASE_URL to a local "
           "Supabase database (supabase db start), or pass --allow-remote if you really mean the other one")
MISSING = "refusing to run: DATABASE_URL is not set"


class NotLocal(Exception):
    pass


def is_local(url: str) -> bool:
    """True only when every host the URL names is this machine. libpq takes a
    comma-separated list of hosts, and `hostaddr` (also from PGHOSTADDR) or a
    service file can send the connection elsewhere than `host` says."""
    try:
        parts = conninfo_to_dict(url)
    except psycopg.Error:
        return False
    if parts.get("service") or os.environ.get("PGSERVICE"):
        return False
    hosts = str(parts.get("host") or "").split(",")
    addresses = str(parts.get("hostaddr") or os.environ.get("PGHOSTADDR") or "")
    if addresses:
        hosts += addresses.split(",")
    return all(h.strip().lower() in LOCAL_HOSTS for h in hosts)


def require_local(allow_remote: bool = False, url: str | None = None) -> None:
    """Raises NotLocal unless DATABASE_URL is local or the caller passed
    --allow-remote. A missing URL is refused either way."""
    url = url if url is not None else os.environ.get("DATABASE_URL")
    if not url:
        raise NotLocal(MISSING)
    if not allow_remote and not is_local(url):
        raise NotLocal(REFUSED)


def add_flag(parser) -> None:
    parser.add_argument("--allow-remote", action="store_true",
                        help="run against a DATABASE_URL that is not on this machine (default: refuse)")
