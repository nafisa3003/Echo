import threading
import json

# Active connections
clients = {}  # conn -> {"username": ..., "addr": ...}
# Thread safety
clients_lock = threading.Lock()

def log(msg):
    print(msg)

def send_json(conn, payload):
    message = json.dumps(payload) + "\n"
    conn.sendall(message.encode("utf-8"))

def broadcast(payload, exclude_conn=None):
    with clients_lock:
        targets = [c for c in clients if c is not exclude_conn]
    for conn in targets:
        try:
            send_json(conn, payload)
        except OSError:
            pass