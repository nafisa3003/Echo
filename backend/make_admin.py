"""
Chirp — one-off admin promotion utility.
"""

import sys

import database


def main() -> None:
    if len(sys.argv) != 2:
        print("Usage: python3 make_admin.py <username>")
        sys.exit(1)

    username = sys.argv[1]
    database.init_db()

    if not database.user_exists(username):
        print(f"No such user: {username!r}. They need to register first.")
        sys.exit(1)

    database.set_user_role(username, "admin")
    print(f"'{username}' is now an admin. They'll need to log out and back in for it to take effect.")


if __name__ == "__main__":
    main()