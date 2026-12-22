"""Which database a script that you start by hand talks to: the one on this
machine, unless you pass --prod.

The DATABASE_URL in .env is production, so a script that just connects writes
there. On 22 December 2026 `research_load.py --help` did that: it had no --help,
ignored the word and synced the library to production. So each script reads its
arguments with argparse (help, and no unknown flag) and connects through here.

The evals have their own, stricter rule (evals/local_db.py): they refuse, and
have no local default.
"""

import argparse
import os

import psycopg

import db
from evals.local_db import is_local

# `supabase db start`: the port in supabase/config.toml, the CLI's fixed local password.
LOCAL_URL = "postgresql://postgres:postgres@127.0.0.1:55322/postgres"


def add_flag(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--prod", action="store_true",
                        help="use the production database (DATABASE_URL in .env); without it, the local one")


def choose(prod: bool) -> str:
    """The URL to use. A DATABASE_URL that is not local counts only with --prod;
    a local one counts only without it. Call env.load() first."""
    url = os.environ.get("DATABASE_URL")
    if not prod:
        return url if url and is_local(url) else LOCAL_URL
    if not url:
        raise SystemExit("error: --prod needs DATABASE_URL (see .env.example)")
    if is_local(url):
        raise SystemExit("error: --prod was given, but DATABASE_URL is a database on this machine")
    return url


def connect(prod: bool) -> psycopg.Connection:
    """Says which database it is, then connects. A failure never prints the
    driver's text: it can hold the host name."""
    url = choose(prod)
    print(f"Database: {'PRODUCTION' if prod else 'local'}")
    try:
        return db.connect(url)
    except psycopg.OperationalError as e:
        hint = "" if prod else ". Start the local one with `supabase db start`, or pass --prod for production"
        raise SystemExit(f"error: could not connect ({type(e).__name__}){hint}") from None
