import os
import sqlite3
import threading

DB_PATH = os.path.join(os.path.dirname(__file__), "..", "database", "chat.db")

_connection = None
_db_lock = threading.Lock()


def get_connection() -> sqlite3.Connection:
    """Lazily create the single shared connection."""
    global _connection
    if _connection is None:
        os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
        _connection = sqlite3.connect(DB_PATH, check_same_thread=False)
        _connection.row_factory = sqlite3.Row
        _connection.execute("PRAGMA foreign_keys = ON")
    return _connection


def init_db() -> None:
    """Create tables if they don't exist yet. Safe to call every startup."""
    conn = get_connection()
    with _db_lock:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                username      TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                profile_pic   TEXT,
                role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
                is_banned     INTEGER NOT NULL DEFAULT 0 CHECK (is_banned IN (0, 1))
            );

            CREATE TABLE IF NOT EXISTS messages (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                sender    TEXT NOT NULL,
                receiver  TEXT NOT NULL,
                content   TEXT NOT NULL,
                timestamp TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_messages_participants
                ON messages (sender, receiver);
            """
        )
        conn.commit()



# Users


def create_user(username: str, password_hash: str, profile_pic: str | None = None, role: str = "user") -> bool:
    """Insert a new user. Returns False if the username is already taken."""
    conn = get_connection()
    try:
        with _db_lock:
            conn.execute(
                "INSERT INTO users (username, password_hash, profile_pic, role) VALUES (?, ?, ?, ?)",
                (username, password_hash, profile_pic, role),
            )
            conn.commit()
        return True
    except sqlite3.IntegrityError:
        return False  # UNIQUE constraint on username


def get_user_by_username(username: str) -> dict | None:
    conn = get_connection()
    with _db_lock:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    return dict(row) if row else None


def user_exists(username: str) -> bool:
    return get_user_by_username(username) is not None


def get_all_usernames(exclude_username: str | None = None) -> list[str]:
    """All registered usernames, alphabetical, optionally excluding one
    (used to build a contact list without listing yourself)."""
    conn = get_connection()
    with _db_lock:
        if exclude_username:
            rows = conn.execute(
                "SELECT username FROM users WHERE username != ? ORDER BY username COLLATE NOCASE",
                (exclude_username,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT username FROM users ORDER BY username COLLATE NOCASE"
            ).fetchall()
    return [row["username"] for row in rows]


def set_user_banned(username: str, is_banned: bool) -> bool:
    """Returns False if the user doesn't exist."""
    conn = get_connection()
    with _db_lock:
        cur = conn.execute(
            "UPDATE users SET is_banned = ? WHERE username = ?",
            (1 if is_banned else 0, username),
        )
        conn.commit()
    return cur.rowcount > 0


def is_user_banned(username: str) -> bool:
    user = get_user_by_username(username)
    return bool(user and user["is_banned"])


def set_user_role(username: str, role: str) -> bool:
    """Returns False if the user doesn't exist. Used by make_admin.py to
    designate the app's one admin account — nothing in the running
    server calls this itself."""
    if role not in ("user", "admin"):
        raise ValueError("role must be 'user' or 'admin'")
    conn = get_connection()
    with _db_lock:
        cur = conn.execute(
            "UPDATE users SET role = ? WHERE username = ?",
            (role, username),
        )
        conn.commit()
    return cur.rowcount > 0

# Messages

def save_message(sender: str, receiver: str, content: str, timestamp: str) -> int:
    """Persist a message and return its new row id."""
    conn = get_connection()
    with _db_lock:
        cur = conn.execute(
            "INSERT INTO messages (sender, receiver, content, timestamp) VALUES (?, ?, ?, ?)",
            (sender, receiver, content, timestamp),
        )
        conn.commit()
    return cur.lastrowid


def get_chat_history(user_a: str, user_b: str, limit: int = 100) -> list[dict]:
    """All messages between two users (both directions), oldest first."""
    conn = get_connection()
    with _db_lock:
        rows = conn.execute(
            """
            SELECT * FROM messages
            WHERE (sender = ? AND receiver = ?) OR (sender = ? AND receiver = ?)
            ORDER BY timestamp ASC
            LIMIT ?
            """,
            (user_a, user_b, user_b, user_a, limit),
        ).fetchall()
    return [dict(row) for row in rows]