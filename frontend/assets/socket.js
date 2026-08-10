//Chirp — WebSocket client helper.

const CHIRP_WS_URL = "ws://127.0.0.1:8765";

function connectChirp({ onMessage, onOpen, onClose, onError } = {}) {
  const socket = new WebSocket(CHIRP_WS_URL);
  let buffer = "";

  socket.addEventListener("open", () => onOpen && onOpen());
  socket.addEventListener("close", (event) => onClose && onClose(event));
  socket.addEventListener("error", (event) => onError && onError(event));

  socket.addEventListener("message", (event) => {
    buffer += event.data;
    const lines = buffer.split("\n");
    buffer = lines.pop(); // last element is the partial/incomplete line — keep for next chunk

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        onMessage && onMessage(JSON.parse(line));
      } catch (err) {
        console.error("Chirp: failed to parse server message", line, err);
      }
    }
  });

  function send(payload) {
    socket.send(JSON.stringify(payload) + "\n");
  }

  return { socket, send };
}