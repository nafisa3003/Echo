import threading
import json

# Active connections
# clients = { conn: {"username": str | None, "role": str | None, "addr": (ip, port)}
clients = {}  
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

def get_conn_by_username(username):
    with clients_lock:
        for conn, info in clients.items():
            if info.get("username") == username:
                return conn
    return None

def get_online_usernames():
    with clients_lock:
        return [info.get("username") for info in clients.values() if info.get("username")]
    
def broadcast_online_users():
    broadcast({"type": "online_users", "users": get_online_usernames()})