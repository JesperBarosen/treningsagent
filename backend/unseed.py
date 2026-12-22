"""Delete exactly the rows seed.py inserted, and nothing else.

    cd backend && uv run python unseed.py [--prod]

Reads the session ids from seed.SEED_IDS_FILE. Climbs go with their session
(on delete cascade). The app's role may not delete, so this runs as the
connection's own role, limited to those ids and the test user. It refuses when
the seed file is for the other database: the ids there belong to other rows.
"""

import argparse
import json
import sys


import db
import db_target
import env
from seed import SEED_IDS_FILE


def unseed(conn, user_id: str, session_ids: list[int]) -> int:
    """Delete these sessions (and their climbs) if they belong to the test user."""
    if user_id != db.TEST_USER_ID:
        raise RuntimeError("seed file is for another user; refusing to delete")
    with conn.transaction():
        cur = conn.execute("delete from public.sessions where user_id = %s and id = any(%s)",
                           (user_id, session_ids))
    return cur.rowcount


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="unseed.py", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    db_target.add_flag(parser)
    args = parser.parse_args(argv)
    env.load()
    if not SEED_IDS_FILE.exists():
        print("Nothing to unseed (no seed file).")
        return 0
    seeded = json.loads(SEED_IDS_FILE.read_text())
    # A file without the key is from before --prod, when seed.py always used .env.
    if seeded.get("prod", True) != args.prod:
        print("The seed file is for " + ("production: pass --prod." if not args.prod else "the local database: leave out --prod."))
        return 1
    conn = db_target.connect(args.prod)
    try:
        deleted = unseed(conn, seeded["user_id"], seeded["session_ids"])
    finally:
        conn.close()
    SEED_IDS_FILE.unlink()
    print(f"Deleted {deleted} of {len(seeded['session_ids'])} seeded sessions.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
