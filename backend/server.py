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


#Message-type handlers

def _require_auth(conn) -> str | None:
    with clients_lock:
        username = clients.get(conn, {}).get("username")
    if not username:
        send_json(conn, {"type": "error", "content": "you must log in before doing that"})
    return username

def handle_message(conn, addr, msg: dict) -> None:
    sender = _require_auth(conn)
    if not sender:
        return

    receiver = (msg.get("receiver") or "").strip()
    content = msg.get("content", "")

    if not receiver:
        send_json(conn, {"type": "error", "action": "message", "content": "receiver is required"})
        return
    if not content:
        send_json(conn, {"type": "error", "action": "message", "content": "message content cannot be empty"})
        return
    if receiver == sender:
        send_json(conn, {"type": "error", "action": "message", "content": "you cannot send a message to yourself"})
        return
    if not database.user_exists(receiver):
        send_json(conn, {"type": "error", "action": "message", "content": f"user '{receiver}' does not exist"})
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


MESSAGE_HANDLERS = {
    #auth
    "register": handle_register,
    "login": handle_login, 

    #chat
    "message": handle_message,
    "typing": handle_typing,
    "online_users": handle_online_users,
    "list_users": handle_list_users,
    "history": handle_history,
}

#Per-client thread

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
    except (ConnectionResetError, ConnectionAbortedError):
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
        log(f"[DISCONNECT] {addr[0]}:{addr[1]} (never sent hello)")


#Server loop

def start_server() -> None:
    database.init_db() # Initialize the database before starting the server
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