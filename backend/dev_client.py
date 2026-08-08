# DEV TOOL: terminal client for testing server manually
# Not used in production

import socket
import json
import threading
import sys

HOST = "127.0.0.1"
PORT = 5050

def send_json(sock, data):
    payload = (json.dumps(data) + "\n").encode("utf-8")
    sock.sendall(payload)

def receive_loop(sock):
    buffer = ""
    try:
        while True:
            data = sock.recv(4096)
            if not data:
                break

            buffer += data.decode("utf-8")

            *lines, buffer = buffer.split("\n")
            for line in lines:
                if not line.strip():
                    continue
                try:
                    msg = json.loads(line)
                    print(f"\n{msg}")
                except json.JSONDecodeError:
                    print(f"\nBad JSON: {line}")
    except ConnectionResetError:
        print("\n[Disconnected from server]")

def main():
    if len(sys.argv) < 2:
        print("Usage: python dev_client.py <username>")
        return

    username = sys.argv[1]

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.connect((HOST, PORT))

    # send hello
    send_json(sock, {"type": "hello", "username": username})

    # start receiving thread
    threading.Thread(target=receive_loop, args=(sock,), daemon=True).start()

    print(f"Connected as {username}")
    print("Type messages and press enter...\n")

    try:
        while True:
            text = input("> ")
            if not text.strip():
                continue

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