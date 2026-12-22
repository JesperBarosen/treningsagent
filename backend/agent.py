"""Terminal chat with the training agent, as the test user.

    cd backend && uv run python agent.py          # the local database
    cd backend && uv run python agent.py --prod   # production
"""

import argparse
import logging
import sys
import uuid

import anthropic

import chat
import db
import db_target
import env


def main(argv: list[str]) -> None:
    parser = argparse.ArgumentParser(prog="agent.py", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    db_target.add_flag(parser)
    args = parser.parse_args(argv)
    env.load()  # ANTHROPIC_API_KEY and DATABASE_URL from the root .env
    logging.basicConfig(format="  [%(name)s] %(message)s")
    logging.getLogger("chat").setLevel(logging.INFO)  # show tool calls
    client = anthropic.Anthropic()
    conn = db_target.connect(args.prod)
    db.ensure_auth_user(conn, db.TEST_USER_ID)  # the terminal chat runs as the test user
    store = db.PostgresStore(conn, db.TEST_USER_ID)
    messages: list = []  # the whole conversation, kept across turns
    conversation_id = str(uuid.uuid4())  # groups model_calls rows for cost reporting

    print("Training agent. Describe a session or ask about your history. Ctrl+C to quit.")
    try:
        while True:
            user_input = input("\nyou> ").strip()
            if not user_input:
                continue
            messages.append({"role": "user", "content": user_input})
            print(f"agent> {chat.run_turn(client, store, messages, conversation_id)}")
    except (KeyboardInterrupt, EOFError):
        print()
    finally:
        conn.close()


if __name__ == "__main__":
    main(sys.argv[1:])
