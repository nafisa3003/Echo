# DEV TOOL: terminal client for testing server manually
# Not used in production

import socket
import json
import threading
import sys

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
        print(f"\nLogged in as {msg.get('username')} ({msg.get('role')})")

    elif msg_type == "message":
        print(f"\n{msg.get('sender')}: {msg.get('content')}")

    elif msg_type == "system":
        print(f"\n{msg.get('content')}")

    elif msg_type == "error":
        print(f"\n{msg.get('action')}: {msg.get('content')}")

    else:
        print("\n[Server]:", msg)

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
    print("  /msg USER MESSAGE  → private message (future)")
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

            #Basic broadcast message
            send_json(sock, {
                "type": "message",
                "content": text
            })

    except KeyboardInterrupt:
        print("\nExiting...")
        
    finally:
        sock.close()

if __name__ == "__main__":
    main()