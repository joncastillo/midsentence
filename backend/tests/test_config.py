import copy

import pytest
import yaml
from pydantic import ValidationError

from midsentence.config import DEFAULT_PATH, AppConfig, Secrets, deep_merge, load_config, save_overrides


def raw():
    return yaml.safe_load(DEFAULT_PATH.read_text(encoding="utf-8"))


def test_default_config_is_valid():
    cfg = load_config(local_path=DEFAULT_PATH.with_name("does-not-exist.yaml"))
    assert cfg.vast.max_dph_total == 1.20
    assert cfg.lifecycle.idle_action == "destroy"
    assert cfg.server.port != cfg.sophon.local_port  # backend must not collide with the tunnel


@pytest.mark.parametrize(
    "path,value",
    [
        (("vast", "pricing_mode"), "spot"),
        (("vast", "max_dph_total"), 0),
        (("vast", "max_dph_total"), -1),
        (("vast", "min_reliability"), 1.5),
        (("vast", "gpu_names"), []),
        (("lifecycle", "idle_action"), "hibernate"),
        (("lifecycle", "budget_cap_usd"), 0),
        (("lifecycle", "heartbeat_timeout_minutes"), 1),
        (("speedtest", "max_attempts"), 0),
        (("sophon", "build"), "e2e"),
    ],
)
def test_invalid_values_rejected(path, value):
    d = copy.deepcopy(raw())
    d[path[0]][path[1]] = value
    with pytest.raises(ValidationError):
        AppConfig.model_validate(d)


def test_unknown_key_rejected():
    d = raw()
    d["vast"]["max_dph_totl"] = 5  # typo must not silently drop a cost limit
    with pytest.raises(ValidationError):
        AppConfig.model_validate(d)


def test_deep_merge_keeps_siblings():
    assert deep_merge({"a": {"x": 1, "y": 2}, "b": 1}, {"a": {"y": 3}}) == {"a": {"x": 1, "y": 3}, "b": 1}


def test_save_overrides_roundtrip_and_rejects_invalid(tmp_path):
    local = tmp_path / "local.yaml"
    cfg = save_overrides({"vast": {"max_dph_total": 0.9}}, local_path=local)
    assert cfg.vast.max_dph_total == 0.9
    assert load_config(local_path=local).vast.max_dph_total == 0.9
    with pytest.raises(ValidationError):
        save_overrides({"vast": {"max_dph_total": -3}}, local_path=local)
    assert load_config(local_path=local).vast.max_dph_total == 0.9  # invalid patch wrote nothing


def test_secrets_never_serialise(monkeypatch):
    monkeypatch.setenv("VAST_API_KEY", "sk-test-123")
    s = Secrets(_env_file=None)
    assert s.presence()["vast_api_key"] is True
    assert "sk-test-123" not in repr(s) and "sk-test-123" not in s.model_dump_json()
