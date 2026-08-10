# Chirp 🐦

A real-time chat app with a soft, rounded aesthetic UI.

Built as a 3-tier system:

- **Presentation** — HTML + Tailwind CSS + DaisyUI + vanilla JS
- **Logic** — Python TCP socket server, thread-per-client, JSON protocol
- **Data** — SQLite

## Status

🚧 Work in progress — built step-by-step. See commit history for the build log.

## Project structure
```
chirp-chat/
├── backend/
│   ├── server.py        # TCP socket server entrypoint (transport + dispatch)
│   ├── connection.py    # Shared client registry, send/broadcast, presence helpers
│   ├── database.py      # SQLite schema + data access
│   ├── security.py      # Password hashing
│   ├── ws_bridge.py     # WebSocket <-> TCP relay, so the browser can reach server.py
│   ├── dev_client.py    # Terminal test client (not part of the shipped app)
│   ├── requirements.txt # Only needed for ws_bridge.py — the server itself is stdlib-only
│   └── handlers/
│       └── auth_handler.py # register / login
├── frontend/
│   ├── index.html       # Main chat UI
│   ├── login.html       # Auth (login/register) UI
│   ├── app.js           # Chat UI logic & websocket event handlers
│   └── assets/
│       ├── logo.svg     # Full Chirp logo SVG asset
│       ├── logo-compact.svg # Compact logo mark SVG asset
│       ├── theme.css    # Color tokens (dark/light), glow + bubble utilities
│       └── theme.js     # Theme toggle logic
├── database/
│   └── chat.db          # SQLite file (gitignored, generated at runtime)
└── README.md
```

## Running

Three processes, in order:

```bash
# 1. Install the one dependency (only needed for the bridge)
pip install -r backend/requirements.txt

# 2. Start the TCP chat server
python3 backend/server.py

# 3. Start the WebSocket <-> TCP bridge (separate terminal)
python3 backend/ws_bridge.py

# 4. Serve the frontend (separate terminal, from frontend/)
python3 -m http.server 8080
```

Then open `http://localhost:8080/login.html`. The frontend connects to `ws://127.0.0.1:8765`, which the bridge relays to the TCP server on port 5050.

For quick manual testing without a browser: `python3 backend/dev_client.py`.

## Build log

- **Step 1** — Project scaffold
- **Step 2+3** — Multi-client threaded TCP server, JSON protocol, broadcast
- **Step 4** — SQLite schema + data access layer
- **Step 5** — Register/login auth, salted password hashing
- **Step 6** — Private 1-to-1 messaging, persistence, live online_users presence
- **Step 7** — Aesthetic UI layout (login/register + main chat), sample data
- **Step 7.5** — WebSocket <-> TCP bridge, so the browser can actually reach server.py