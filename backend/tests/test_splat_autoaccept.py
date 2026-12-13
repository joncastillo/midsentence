"""Accept the cut-outs without checking (user, 2026-12-14): the companion notes it from the train request and approves the
cut-outs once Splat Studio waits for them, then forgets it."""
import json

import httpx

from midsentence import splatmaker


class Resp:
    def __init__(self, data, code=200):
        self.data, self.status_code = data, code
        self.headers = {"content-type": "application/json"}
        self.content = json.dumps(data).encode()

    def json(self):
        return self.data


def test_train_request_with_auto_accept_then_approval(tmp_path, monkeypatch):
    monkeypatch.setattr(splatmaker, "REPO_ROOT", tmp_path)
    says = {"her_v2": "Cutting out the head for round 3."}
    calls = []

    def request(method, url, **kw):
        calls.append((method, url))
        return Resp({"ok": True})

    def get(url, **kw):
        return Resp({"projects": [{"slug": s, "says": t} for s, t in says.items()]})

    def post(url, **kw):
        calls.append(("POST", url))
        return Resp({"ok": True})

    monkeypatch.setattr(httpx, "request", request)
    monkeypatch.setattr(httpx, "get", get)
    monkeypatch.setattr(httpx, "post", post)
    studio = splatmaker.Studio(lambda: "", lambda: "")
    monkeypatch.setattr(studio, "ensure", lambda: None)

    studio.relay("POST", "api/project/her_v2/train", "", json.dumps({"init": "1", "auto_accept": True}).encode())
    assert studio.auto == {"her_v2"}
    assert json.loads((tmp_path / "data" / "splat_autoaccept.json").read_text()) == ["her_v2"]

    assert studio.accept_waiting() == []                      # still cutting out: nothing to approve yet
    says["her_v2"] = "Waiting for the cut-outs of round 3 to be checked."
    assert studio.accept_waiting() == ["her_v2"]
    assert calls[-1] == ("POST", f"{splatmaker.STUDIO}/api/project/her_v2/approve")
    assert studio.auto == set()                               # one round only

    studio.relay("POST", "api/project/her_v2/train", "", json.dumps({"init": "1"}).encode())
    assert studio.auto == set()
