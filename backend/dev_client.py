# DEV TOOL: terminal client for testing server manually
# Not used in production

import socket
import json
import threading

HOST = "127.0.0.1"
PORT = 5050
BUFFER_SIZE = 4096

def send_json(sock, data: dict):
    payload = (json.dumps(data) + "\n").encode("utf-8")
    sock.sendall(payload)

def receive_loop(sock):
    buffer = ""
    try:
        while True:
            data = sock.recv(BUFFER_SIZE)
            if not data:
                print("\n[Disconnected from server]")
                break

            buffer += data.decode("utf-8")

            while "\n" in buffer:
                line, buffer = buffer.split("\n", 1)
                try:
                    msg = json.loads(line)
                    handle_server_message(msg)
                except json.JSONDecodeError:
                    print(f"\nInvalid JSON from server: {line}")
    except Exception as e:
        print(f"[Receive error] {e}")
    finally:
        sock.close()
    
def handle_server_message(msg: dict):
    msg_type = msg.get("type")

    if msg_type == "auth_success":
        print(f"\nLogged in as {msg.get('username')} ({msg.get('role')})\n> ", end="", flush=True)

    elif msg_type == "message":
        print(f"\n[{msg.get('sender')} -> {msg.get('receiver')}] {msg.get('content')}\n> ", end="", flush=True)

    elif msg_type == "typing":
        print(f"\n* {msg.get('sender')} is typing... *\n> ", end="", flush=True)

    elif msg_type == "online_users":
        users = msg.get("users", [])
        print(f"\n[online]: {', '.join(users) if users else '(nobody else)'}\n> ", end="", flush=True)

    elif msg_type == "system":
        print(f"\n{msg.get('content')} *\n> ", end="", flush=True)

    elif msg_type == "error":
        print(f"\n{msg.get('action')}: {msg.get('content')}\n> ", end="", flush=True)

    else:
        print("\n[Server]:", msg, "\n> ", end="", flush=True)

def main():
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.connect((HOST, PORT))

    print("Connected to server")

    #Auth Flow
    while True:
        choice = input("Do you want to (l)ogin or (r)egister? ").strip().lower()
        if choice in ("l", "r"):
            break

    username = input("Username: ").strip()
    password = input("Password: ").strip()

    msg_type = "login" if choice == "l" else "register"

    send_json(sock, {
        "type": msg_type,
        "username": username,
        "password": password
    })

    # start receiving thread
    threading.Thread(target=receive_loop, args=(sock,), daemon=True).start()

    print("\nType messages. Use:")
    print("  /msg USER MESSAGE  → send a private message to USER")
    print(" /who                → list online users")
    print("  /quit              → exit\n")

    #Message loop
    try:
        while True:
            text = input("> ").strip()

            if not text:
                continue

            if text == "/quit":
                print("Exiting...")
                break

            if text == "/who":
                send_json(sock, {"type": "online_users"})
                continue


            if text.startswith("/msg "):
                try:
                    _, rest = text.split(" ", 1)
                    receiver, content = rest.split(" ", 1)
                except ValueError:
                    print("Usage: /msg USERNAME message text")
                    continue
                send_json(sock, {"type": "message", "receiver": receiver, "content": content})
                continue

            print("Unrecognized input. Use /msg USER text, /who, or /quit.")

    except KeyboardInterrupt:
        print("\nExiting...")
        
    finally:
        sock.close()

if __name__ == "__main__":
    main()