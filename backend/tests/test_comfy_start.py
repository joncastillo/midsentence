"""The companion starting and closing ComfyUI, against a stand-in that answers the two addresses it asks."""
import socket
import sys

import pytest

from midsentence.avatar import portrait

STAND_IN = (
    "import sys,json;from http.server import BaseHTTPRequestHandler,HTTPServer\n"
    "class H(BaseHTTPRequestHandler):\n"
    "    def do_GET(s):\n"
    "        b=json.dumps({'queue_running':[1] if sys.argv[2]=='busy' else [],'queue_pending':[]}).encode()\n"
    "        s.send_response(200);s.send_header('Content-Length',str(len(b)));s.end_headers();s.wfile.write(b)\n"
    "    def log_message(s,*a): pass\n"
    "HTTPServer(('127.0.0.1',int(sys.argv[1])),H).serve_forever()\n"
)


@pytest.fixture
def comfy(tmp_path, monkeypatch):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    script = tmp_path / "stand_in.py"
    script.write_text(STAND_IN)
    monkeypatch.setattr(portrait, "COMFY", f"http://127.0.0.1:{port}")
    yield lambda mode="idle": f'"{sys.executable}" "{script}" {port} {mode}'
    portrait.close(force=True)


def test_it_is_started_once_and_closed_when_idle(comfy, tmp_path):
    assert not portrait.running()
    assert portrait.start(comfy(), wait_s=30, log=tmp_path / "log.txt") is True
    assert portrait.running() and portrait.ours()
    assert portrait.start(comfy(), wait_s=30) is False      # already there: no second one
    assert portrait.release() is True                        # ours and idle: closed, not just asked to unload
    assert not portrait.running() and not portrait.ours()


def test_one_that_is_drawing_is_left_alone_unless_forced(comfy):
    portrait.start(comfy("busy"), wait_s=30)
    assert portrait.close() is False and portrait.running()
    assert portrait.close(force=True) is True and not portrait.running()


def test_without_a_command_it_says_so(comfy):
    with pytest.raises(portrait.PortraitError, match="comfy_start"):
        portrait.start("", wait_s=5)


def test_one_somebody_else_started_is_never_closed(comfy, tmp_path):
    import subprocess
    other = subprocess.Popen(comfy())
    try:
        for _ in range(40):
            if portrait.running():
                break
            import time
            time.sleep(0.25)
        assert portrait.start(comfy(), wait_s=10) is False
        assert portrait.close(force=True) is False and portrait.running()
    finally:
        other.kill()
