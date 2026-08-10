"""
Chirp — auth handlers: `register` and `login` message types.
"""

import database
import security
from connection import clients, clients_lock, send_json, broadcast, broadcast_online_users, kick_connection, log

MIN_PASSWORD_LENGTH = 4


def handle_register(conn, addr, msg: dict) -> None:
    username = (msg.get("username") or "").strip()
    password = msg.get("password") or ""
    profile_pic = msg.get("profile_pic")  # optional, per spec

    if not username or not password:
        send_json(conn, {"type": "error", "action": "register", "content": "username and password are required"})
        return
    if len(password) < MIN_PASSWORD_LENGTH:
        send_json(conn, {
            "type": "error", "action": "register",
            "content": f"password must be at least {MIN_PASSWORD_LENGTH} characters",
        })
        return
    if database.user_exists(username):
        send_json(conn, {"type": "error", "action": "register", "content": "username already taken"})
        return

    password_hash = security.hash_password(password)
    created = database.create_user(username, password_hash, profile_pic=profile_pic)
    if not created:
        send_json(conn, {"type": "error", "action": "register", "content": "username already taken"})
        return

    log(f"[REGISTER] {username} ({addr[0]}:{addr[1]})")
    _authenticate_connection(conn, addr, username, role="user")


def handle_login(conn, addr, msg: dict) -> None:
    username = (msg.get("username") or "").strip()
    password = msg.get("password") or ""

    user = database.get_user_by_username(username)
    if not user or not security.verify_password(password, user["password_hash"]):
        send_json(conn, {"type": "error", "action": "login", "content": "invalid username or password"})
        return

    if user["is_banned"]:
        send_json(conn, {"type": "error", "action": "login", "content": "this account has been banned"})
        return

    with clients_lock:
        existing_conn = next(
            (c for c, info in clients.items() if info.get("username") == username and c is not conn),
            None,
        )
    if existing_conn:
        kick_connection(existing_conn, "You were logged out because this account signed in elsewhere.")

    log(f"[LOGIN] {username} ({addr[0]}:{addr[1]})")
    _authenticate_connection(conn, addr, username, role=user["role"])


def _authenticate_connection(conn, addr, username: str, role: str) -> None:
    """Shared post-auth wiring for both register and login."""
    with clients_lock:
        clients[conn]["username"] = username
        clients[conn]["role"] = role

    send_json(conn, {"type": "auth_success", "username": username, "role": role})
    broadcast({"type": "system", "content": f"{username} joined the chat"}, exclude_conn=conn)
    broadcast_online_users()