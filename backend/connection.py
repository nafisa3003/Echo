#Chirp — shared connection state.

import json
import socket
import threading

# clients = { conn: {"username": str | None, "role": str | None, "addr": (ip, port)} }
clients = {}
clients_lock = threading.Lock()


def log(msg):
    print(msg)


def send_json(conn, payload):
    """Send one JSON message, newline-delimited."""
    message = json.dumps(payload) + "\n"
    conn.sendall(message.encode("utf-8"))


def broadcast(payload, exclude_conn=None):
    """Send `payload` to every connected client except `exclude_conn`.

    Catches OSError specifically (a dead/closed socket) rather than a
    bare except, so a real bug elsewhere doesn't get silently eaten.
    """
    with clients_lock:
        targets = [c for c in clients if c is not exclude_conn]
    for conn in targets:
        try:
            send_json(conn, payload)
        except OSError:
            pass


def get_conn_by_username(username):
    """Return the live connection for `username`, or None if they're offline.

    Used for Step 6 private routing — a message to an offline user is
    still persisted to the database, just not forwarded live.
    """
    with clients_lock:
        for conn, info in clients.items():
            if info.get("username") == username:
                return conn
    return None


def get_online_usernames():
    """Usernames for every currently authenticated connection."""
    with clients_lock:
        return [info["username"] for info in clients.values() if info.get("username")]


def broadcast_online_users():
    """Push the current online-users list to every connected client.

    Called after a successful login/register and after a disconnect,
    so every client's user list stays live without polling.
    """
    broadcast({"type": "online_users", "users": get_online_usernames()})


def kick_connection(conn, reason="You have been disconnected by an admin."):
    """Force-disconnect a client: notify them why, then close their socket.

    Used by Step 10's admin kick/ban. The notice is sent BEFORE the
    shutdown/close, so it reliably reaches the client first — TCP
    delivers already-queued data even after the sending side calls
    shutdown(). Their own handle_client loop then hits a closed/reset
    socket on its next recv() and runs the normal disconnect_client
    cleanup (removed from `clients`, "left the chat" broadcast, etc.) —
    this function doesn't duplicate that cleanup itself.
    """
    send_json(conn, {"type": "kicked", "reason": reason})
    try:
        conn.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass
    conn.close()