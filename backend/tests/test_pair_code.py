"""The pairing code: made in pairing mode, shown only to a page on this computer, never through the tunnel."""
from types import SimpleNamespace

from fastapi.testclient import TestClient

from midsentence import companion


def app_with(pair: bool, tunnel_port: int | None):
    app = companion.create_app("sonnet", tunnel_port=tunnel_port, replies="none", pair=pair)
    app.state.neural = SimpleNamespace(status=lambda: {"connected": False, "worker_running": False, "starting_for_s": None, "error": None})
    return app


def test_code_only_for_a_page_on_this_computer():
    c = TestClient(app_with(True, 8011))
    here = c.get("/health", headers={"Origin": "http://localhost:5173"}).json()
    assert len(here["pair_code"]) == 8 and set(here["pair_code"]) <= set(companion.PAIR_LETTERS)
    assert c.get("/health").status_code == 403                      # no origin, no token: refused
    assert c.get("/health", headers={"Origin": "https://example.com"}).status_code == 403


def test_no_code_without_a_tunnel():
    c = TestClient(app_with(True, None))
    assert "pair_code" not in c.get("/health", headers={"Origin": "http://localhost:5173"}).json()


def test_codes_differ():
    assert len({companion.new_pair_code() for _ in range(50)}) == 50
