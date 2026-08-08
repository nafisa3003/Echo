"""
Echo — TCP socket chat server.
multi-client, thread-per-client TCP server speaking a newline-delimited JSON protocol.
"""

import json
import socket
import threading
from database import init_db

HOST = "127.0.0.1"
PORT = 5050

# clients = { conn: {"username": str | None, "addr": (ip, port)} }
clients = {}
clients_lock = threading.Lock()


#Utility functions

def send_json(conn, data: dict) -> None:
    try:
        payload = (json.dumps(data) + "\n").encode("utf-8")
        conn.sendall(payload)
    except OSError:
        pass


def broadcast(data: dict, exclude_conn=None) -> None:
    with clients_lock:
        targets = [c for c in clients if c is not exclude_conn]
    for conn in targets:
        send_json(conn, data)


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


def log(message: str) -> None:
    print(message)


#Message-type handlers

def handle_hello(conn, addr, msg: dict) -> None:
    username = (msg.get("username") or "").strip()
    if not username:
        send_json(conn, {"type": "error", "content": "username required"})
        return
    with clients_lock:
        clients[conn]["username"] = username
    log(f"[JOIN] {username} ({addr[0]}:{addr[1]})")
    broadcast({"type": "system", "content": f"{username} joined the chat"}, exclude_conn=conn)


def handle_message(conn, addr, msg: dict) -> None:
    with clients_lock:
        sender = clients.get(conn, {}).get("username") or "unknown"
    content = msg.get("content", "")
    log(f"[MESSAGE] {sender}: {content}")
    broadcast({"type": "message", "sender": sender, "content": content}, exclude_conn=conn)


def handle_typing(conn, addr, msg: dict) -> None:
    with clients_lock:
        sender = clients.get(conn, {}).get("username") or "unknown"
    broadcast({"type": "typing", "sender": sender}, exclude_conn=conn)


MESSAGE_HANDLERS = {
    "hello": handle_hello,
    "message": handle_message,
    "typing": handle_typing,
}


#Per-client thread

def handle_client(conn, addr) -> None:
    with clients_lock:
        clients[conn] = {"username": None, "addr": addr}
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
    else:
        log(f"[DISCONNECT] {addr[0]}:{addr[1]} (never sent hello)")


#Server loop

def start_server() -> None:
    init_db() # Initialize the database before starting the server
    server_socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server_socket.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server_socket.bind((HOST, PORT))
    server_socket.listen()
    log(f"[STARTED] Echo server listening on {HOST}:{PORT}")
    try:
        while True:
            conn, addr = server_socket.accept()
            threading.Thread(target=handle_client, args=(conn, addr), daemon=True).start()
            log(f"[THREADS] {threading.active_count() - 1} client thread(s) active")
    except KeyboardInterrupt:
        log("\n[STOPPED] Shutting down Echo server")
    finally:
        server_socket.close()


if __name__ == "__main__":
    start_server()