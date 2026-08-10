"""
Chirp — WebSocket <-> TCP bridge.
"""

import asyncio

import websockets

TCP_HOST = "127.0.0.1"
TCP_PORT = 5050

WS_HOST = "127.0.0.1"
WS_PORT = 8765


def log(message: str) -> None:
    print(message)


async def relay(websocket) -> None:
    """One browser connection <-> one TCP connection to server.py, for its lifetime."""
    peer = websocket.remote_address
    log(f"[WS CONNECT] {peer}")

    try:
        reader, writer = await asyncio.open_connection(TCP_HOST, TCP_PORT)
    except ConnectionRefusedError:
        log(f"[WS ERROR] Could not reach TCP server at {TCP_HOST}:{TCP_PORT} — is server.py running?")
        await websocket.close(code=1011, reason="backend unreachable")
        return

    async def ws_to_tcp():
        """Browser -> bridge -> TCP server."""
        try:
            async for message in websocket:
                data = message.encode("utf-8") if isinstance(message, str) else message
                writer.write(data)
                await writer.drain()
        except websockets.exceptions.ConnectionClosed:
            pass
        finally:
            writer.close()
            await writer.wait_closed()

    async def tcp_to_ws():
        """TCP server -> bridge -> browser."""
        try:
            while True:
                chunk = await reader.read(4096)
                if not chunk:
                    break
                await websocket.send(chunk.decode("utf-8"))
        except (ConnectionResetError, websockets.exceptions.ConnectionClosed):
            pass
        finally:
            await websocket.close()

    # Whichever direction dies first (browser closed tab, or TCP server
    # dropped the connection) tears down the other side too.
    await asyncio.gather(ws_to_tcp(), tcp_to_ws())
    log(f"[WS DISCONNECT] {peer}")


async def main() -> None:
    async with websockets.serve(relay, WS_HOST, WS_PORT):
        log(f"[BRIDGE STARTED] ws://{WS_HOST}:{WS_PORT}  <->  tcp://{TCP_HOST}:{TCP_PORT}")
        await asyncio.Future()  # run forever


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        log("\n[BRIDGE STOPPED]")