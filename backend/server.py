"""
Chirp — TCP socket chat server.

Thin transport layer: socket setup, accept loop, framing
(read_json_lines), and dispatch. Auth logic lives in
handlers/auth_handler.py. Chat logic (private 1-to-1 routing,
persistence, presence) lives right here for now since it's still
small — split it into handlers/chat_handler.py later if it grows.
"""

import json
import socket
import threading
from datetime import datetime, timezone

import database
from handlers.auth_handler import handle_login, handle_register
from connection import (
    clients,
    clients_lock,
    send_json,
    broadcast,
    broadcast_online_users,
    get_conn_by_username,
    get_online_usernames,
    kick_connection,
    log,
)

HOST = "127.0.0.1"
PORT = 5050


def read_json_lines(buffer: str):
    """Splits a raw recv() buffer into complete JSON messages + leftover partial packet."""
    messages = []
    *lines, remainder = buffer.split("\n")
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            messages.append(json.loads(line))
        except json.JSONDecodeError:
            log(f"[WARN] Dropped malformed JSON: {line!r}")
    return messages, remainder


# Chat handlers (require an authenticated connection)

def _require_auth(conn) -> str | None:
    """Returns the connection's username, or sends an error and returns None
    if the client hasn't completed login/register yet."""
    with clients_lock:
        username = clients.get(conn, {}).get("username")
    if not username:
        send_json(conn, {"type": "error", "content": "you must log in before doing that"})
    return username


def handle_message(conn, addr, msg: dict) -> None:
    """Step 6: private 1-to-1 messaging.

    Every message is persisted regardless of whether the receiver is
    currently online (so chat history is complete when they next log
    in), and is forwarded live only if they have an open connection.
    The sender also gets the payload echoed back with the
    server-assigned timestamp, so their UI has one source of truth
    for message ordering instead of trusting client clocks.
    """
    sender = _require_auth(conn)
    if not sender:
        return

    receiver = (msg.get("receiver") or "").strip()
    content = msg.get("content", "")

    if not receiver:
        send_json(conn, {"type": "error", "content": "receiver is required"})
        return
    if not content:
        send_json(conn, {"type": "error", "content": "content is required"})
        return
    if receiver == sender:
        send_json(conn, {"type": "error", "content": "cannot message yourself"})
        return
    if not database.user_exists(receiver):
        send_json(conn, {"type": "error", "content": f"user '{receiver}' does not exist"})
        return

    timestamp = datetime.now(timezone.utc).isoformat()
    database.save_message(sender, receiver, content, timestamp)
    log(f"[MESSAGE] {sender} -> {receiver}: {content}")

    payload = {
        "type": "message",
        "sender": sender,
        "receiver": receiver,
        "content": content,
        "timestamp": timestamp,
    }

    receiver_conn = get_conn_by_username(receiver)
    if receiver_conn:
        send_json(receiver_conn, payload)
    else:
        log(f"[OFFLINE] {receiver} is offline — message saved for later delivery")

    send_json(conn, payload)  # echo to sender with server timestamp


def handle_typing(conn, addr, msg: dict) -> None:
    """Directed typing indicator — only the named receiver sees it."""
    sender = _require_auth(conn)
    if not sender:
        return

    receiver = (msg.get("receiver") or "").strip()
    if not receiver:
        return

    receiver_conn = get_conn_by_username(receiver)
    if receiver_conn:
        send_json(receiver_conn, {"type": "typing", "sender": sender})


def handle_online_users(conn, addr, msg: dict) -> None:
    """On-demand snapshot of who's online (also pushed automatically on join/leave)."""
    sender = _require_auth(conn)
    if not sender:
        return
    send_json(conn, {"type": "online_users", "users": get_online_usernames()})


def handle_list_users(conn, addr, msg: dict) -> None:
    """Every registered user (not just currently-online ones), each tagged
    with live online status. Lets the sidebar show offline contacts too,
    instead of only whoever happens to be connected right now."""
    sender = _require_auth(conn)
    if not sender:
        return
    online_set = set(get_online_usernames())
    users = [
        {"username": u, "online": u in online_set}
        for u in database.get_all_usernames(exclude_username=sender)
    ]
    send_json(conn, {"type": "contacts", "users": users})


def handle_history(conn, addr, msg: dict) -> None:
    """Past messages between the caller and `with` (both directions,
    oldest first) — lets the frontend restore a conversation after a
    page reload instead of only showing messages received live."""
    sender = _require_auth(conn)
    if not sender:
        return

    other = (msg.get("with") or "").strip()
    if not other:
        send_json(conn, {"type": "error", "content": "'with' is required"})
        return

    history = database.get_chat_history(sender, other)
    send_json(conn, {"type": "history", "with": other, "messages": history})


def _require_admin(conn) -> str | None:
    """Like _require_auth, but also requires role == 'admin'.
    Returns the admin's username, or sends an error and returns None."""
    with clients_lock:
        info = clients.get(conn, {})
        username = info.get("username")
        role = info.get("role")
    if not username:
        send_json(conn, {"type": "error", "content": "you must log in before doing that"})
        return None
    if role != "admin":
        send_json(conn, {"type": "error", "content": "admin only"})
        return None
    return username


def handle_admin_action(conn, addr, msg: dict) -> None:
    """Step 10: admin kick/ban.

    kick — disconnect the target if they're currently online. Doesn't
    touch their ability to log back in.
    ban  — sets is_banned in the DB (blocks future logins, per
    auth_handler.handle_login) AND disconnects them immediately if
    they're currently online, so a ban takes effect right away instead
    of waiting for their next reconnect attempt to be rejected.
    unban — reverses a ban. Not in the original spec, but trivial
    given set_user_banned already takes a bool, and useful for testing.
    """
    admin_username = _require_admin(conn)
    if not admin_username:
        return

    action = (msg.get("action") or "").strip()
    target = (msg.get("target") or "").strip()

    if not target:
        send_json(conn, {"type": "error", "content": "target is required"})
        return
    if target == admin_username:
        send_json(conn, {"type": "error", "content": "you can't target yourself"})
        return
    if not database.user_exists(target):
        send_json(conn, {"type": "error", "content": f"user '{target}' does not exist"})
        return

    if action == "kick":
        target_conn = get_conn_by_username(target)
        if target_conn:
            kick_connection(target_conn, f"You were disconnected by admin {admin_username}.")
            log(f"[ADMIN] {admin_username} kicked {target}")
            send_json(conn, {"type": "admin_result", "action": "kick", "target": target, "success": True})
        else:
            send_json(conn, {
                "type": "admin_result", "action": "kick", "target": target,
                "success": False, "content": f"{target} is not online",
            })

    elif action == "ban":
        database.set_user_banned(target, True)
        log(f"[ADMIN] {admin_username} banned {target}")
        target_conn = get_conn_by_username(target)
        if target_conn:
            kick_connection(target_conn, f"You have been banned by admin {admin_username}.")
        send_json(conn, {"type": "admin_result", "action": "ban", "target": target, "success": True})

    elif action == "unban":
        database.set_user_banned(target, False)
        log(f"[ADMIN] {admin_username} unbanned {target}")
        send_json(conn, {"type": "admin_result", "action": "unban", "target": target, "success": True})

    else:
        send_json(conn, {"type": "error", "content": f"unknown admin action: {action!r}"})


MESSAGE_HANDLERS = {
    # auth
    "register": handle_register,
    "login": handle_login,
    # chat
    "message": handle_message,
    "typing": handle_typing,
    "online_users": handle_online_users,
    "list_users": handle_list_users,
    "history": handle_history,
    # admin
    "admin_action": handle_admin_action,
}


# Per-client thread

def handle_client(conn, addr) -> None:
    with clients_lock:
        clients[conn] = {"username": None, "role": None, "addr": addr}
    log(f"[CONNECT] {addr[0]}:{addr[1]}")
    buffer = ""
    try:
        while True:
            chunk = conn.recv(4096)
            if not chunk:
                break
            buffer += chunk.decode("utf-8")
            messages, buffer = read_json_lines(buffer)
            for msg in messages:
                handler = MESSAGE_HANDLERS.get(msg.get("type"))
                if handler:
                    handler(conn, addr, msg)
                else:
                    log(f"[WARN] Unknown message type: {msg.get('type')!r}")
                    send_json(conn, {"type": "error", "content": f"unknown message type: {msg.get('type')!r}"})
    except (ConnectionResetError, ConnectionAbortedError, OSError):
        # OSError covers a socket that was shut down from another thread
        # (admin kick/ban) — recv() on it raises rather than cleanly
        # returning b"", so it needs to be caught here too.
        pass
    finally:
        disconnect_client(conn, addr)


def disconnect_client(conn, addr) -> None:
    with clients_lock:
        info = clients.pop(conn, None)
    username = info.get("username") if info else None
    conn.close()
    if username:
        log(f"[LEAVE] {username} ({addr[0]}:{addr[1]})")
        broadcast({"type": "system", "content": f"{username} left the chat"})
        broadcast_online_users()
    else:
        log(f"[DISCONNECT] {addr[0]}:{addr[1]} (never authenticated)")


# Server loop

def start_server() -> None:
    database.init_db()
    log("[DB] Schema ready")

    server_socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server_socket.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server_socket.bind((HOST, PORT))
    server_socket.listen()
    log(f"[STARTED] Chirp server listening on {HOST}:{PORT}")
    try:
        while True:
            conn, addr = server_socket.accept()
            threading.Thread(target=handle_client, args=(conn, addr), daemon=True).start()
            log(f"[THREADS] {threading.active_count() - 1} client thread(s) active")
    except KeyboardInterrupt:
        log("\n[STOPPED] Shutting down Chirp server")
    finally:
        server_socket.close()


if __name__ == "__main__":
    start_server()