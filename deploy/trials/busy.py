"""Answers "busy, try again" on a trial's socket (fd 3) for 30 seconds, then exits.

The next visitor after that triggers a fresh attempt to wake the app.
"""
import socket
import time

PAGE = """<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="40">
<title>Makhzan</title><body style="font-family:sans-serif;text-align:center;padding:20vh 1rem">
<h1>الخادم مشغول الآن</h1><p>يرجى المحاولة بعد دقيقة.</p>
<p dir="ltr">The server is busy. Please try again in a minute.</p>""".encode()
HEAD = (
    "HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/html; charset=utf-8\r\n"
    f"Content-Length: {len(PAGE)}\r\nRetry-After: 40\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
).encode()

listener = socket.socket(fileno=3)
until = time.monotonic() + 30
while (left := until - time.monotonic()) > 0:
    listener.settimeout(left)
    try:
        visitor, _ = listener.accept()
    except TimeoutError:
        break
    with visitor:
        visitor.settimeout(2)
        try:
            visitor.recv(65536)
            visitor.sendall(HEAD + PAGE)
        except OSError:
            pass
