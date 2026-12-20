"""Local development only. Keep both TCP connections below the WSL loopback MSS."""
import asyncio
import os
import socket

HOST = "127.0.0.1"
PUBLIC = int(os.environ["MAFIA_PORT"])
UPSTREAM = int(os.environ["MAFIA_WEB_PORT"])


def local_socket():
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setblocking(False)
    sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_MAXSEG, 1100)
    return sock


async def forward(reader, writer):
    while chunk := await reader.read(65536):
        writer.write(chunk)
        await writer.drain()
    writer.write_eof()


async def connect(reader, writer):
    upstream = None
    sock = local_socket()
    try:
        async with asyncio.timeout(5):
            await asyncio.get_running_loop().sock_connect(sock, (HOST, UPSTREAM))
        peer, upstream = await asyncio.open_connection(sock=sock)
        async with asyncio.TaskGroup() as tasks:
            tasks.create_task(forward(reader, upstream))
            tasks.create_task(forward(peer, writer))
    except* OSError:
        pass  # A browser can close a connection at any time.
    finally:
        writer.close()
        if upstream is not None:
            upstream.close()
        else:
            sock.close()


async def main():
    if PUBLIC == UPSTREAM:
        raise ValueError("MAFIA_WEB_PORT must differ from MAFIA_PORT")
    listener = local_socket()
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind((HOST, PUBLIC))
    async with await asyncio.start_server(connect, sock=listener) as server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
