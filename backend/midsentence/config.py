"""Config loading: config/default.yaml merged with config/local.yaml, validated strictly.

Secrets never live here; see `Secrets` (read from .env / environment only).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import AliasChoices, BaseModel, ConfigDict, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PATH = REPO_ROOT / "config" / "default.yaml"
LOCAL_PATH = REPO_ROOT / "config" / "local.yaml"
PROMPTS_DIR = REPO_ROOT / "config" / "prompts"


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")  # a typo in YAML must fail loudly, not be ignored


class ServerCfg(_Strict):
    host: str = "127.0.0.1"
    port: int = Field(8765, ge=1, le=65535)
    frontend_port: int = Field(5173, ge=1, le=65535)


class PathsCfg(_Strict):
    data_dir: str = "data"
    db_file: str = "data/midsentence.db"
    sessions_dir: str = "data/sessions"

    def resolve(self, value: str) -> Path:
        p = Path(value)
        return p if p.is_absolute() else REPO_ROOT / p


class VastCfg(_Strict):
    gpu_names: list[str] = Field(min_length=1)
    min_gpu_ram_gb: float = Field(gt=0)
    num_gpus: int = Field(ge=1)
    pricing_mode: Literal["on_demand", "interruptible"]
    max_dph_total: float = Field(gt=0)
    bid_margin: float = Field(0.15, ge=0, le=1)   # interruptible: bid this far above the minimum (user, 2026-12-11: 15%)
    max_bid_dph: float = Field(gt=0)
    max_storage_cost_gb_month: float = Field(ge=0)
    max_download_cost_gb: float = Field(ge=0)
    max_upload_cost_gb: float = Field(ge=0)
    disk_gb: float = Field(gt=0)
    min_reliability: float = Field(ge=0, le=1)
    min_cuda: float = Field(gt=0)
    min_host_inet_down_mbps: float = Field(ge=0)
    preferred_regions: list[str] = []
    verified_only: bool = True
    planned_hours: float = Field(1.0, gt=0)
    weights_gb: float = Field(42, gt=0)
    instance_label: str = Field("midsentence", min_length=3)
    image: str = Field(min_length=1)
    dry_run: bool = False


class SpeedtestCfg(_Strict):
    min_sustained_mbps: float = Field(gt=0)
    parallel_streams: int = Field(ge=1, le=64)
    duration_s: int = Field(ge=5)
    warmup_s: int = Field(ge=0)
    max_attempts: int = Field(ge=1)


class LifecycleCfg(_Strict):
    idle_action: Literal["destroy", "stop", "keep"]
    idle_minutes: float = Field(gt=0)
    heartbeat_timeout_minutes: float = Field(gt=1)  # must exceed the 1-minute heartbeat period
    budget_cap_usd: float = Field(gt=0)


class SophonCfg(_Strict):
    source: Literal["local", "vast"] = "local"                # where the live-conversation model runs
    local_model: str = "adventists-ai/Sophon-Realtime-4B-Flash"   # the build that fits a 24 GB card (WSL2)
    build: Literal["v2", "tag", "flash"] = "v2"
    model_repos: dict[str, str]

    @property
    def model_repo(self) -> str:
        return self.model_repos[self.build]
    remote_port: int = 8000
    local_port: int = 8000
    use_trt: bool = True
    mps: bool = True
    voice: str = "emma"       # never "chelsie": the user dislikes it
    local_voices_dir: str = ""   # the local model's voices folder; when set, the voice must exist there
    local_start: list[str] = []  # command that starts the local model and returns when it is ready
    local_stop: list[str] = []
    stand_in: bool = False       # development only: answer with a fixed recording when no model is listening
    language: str = "en"
    input_sample_rate: int = 16000
    output_sample_rate: int = 24000
    frame_ms: int = Field(40, ge=20, le=100)


class CoachCfg(_Strict):
    provider: Literal["sophon", "openai_compatible"] = "openai_compatible"
    base_url: str
    model: str = ""


class PracticeCfg(_Strict):
    transcribe_model: str = "large-v3-turbo"                  # faster-whisper model name or local folder
    transcribe_device: Literal["auto", "cuda", "cpu"] = "auto"
    tts_voice: str = "bf_emma"                               # Kokoro voice for the interviewer in the drill
    tts_speed: float = Field(1.0, ge=0.6, le=1.5)
    tts_dir: str = "data/models/kokoro"


class AuthCfg(_Strict):
    # Who may create an account: "local" = only from this computer (never through the public address),
    # "invite" = anyone who knows invite_code, "closed" = nobody.
    registration: Literal["local", "invite", "closed"] = "local"
    invite_code: str = ""
    max_failed_logins: int = Field(5, ge=1, le=50)
    lockout_minutes: int = Field(15, ge=1, le=1440)


class AvatarCfg(_Strict):
    bridge_port: int = Field(18790, ge=1, le=65535)          # MidsentenceBridge TCP port inside the Unreal app
    signalling_player_port: int = Field(8880, ge=1, le=65535)
    signalling_streamer_port: int = Field(8888, ge=1, le=65535)
    width: int = 1920
    height: int = 1080
    fps: int = Field(30, ge=15, le=60)
    # Neural interviewer (the default). The Unreal fields above belong to the MetaHuman fallback.
    engine: Literal["neural", "unreal"] = "neural"
    worker_port: int = Field(18791, ge=1, le=65535)          # avatar_worker/flashhead_worker.py, 127.0.0.1 only
    worker_python: str = ""                                   # python.exe of the FlashHead environment
    worker_dir: str = ""                                      # FlashHead checkout (the worker's working directory)
    portrait: str = "data/avatar/interviewer.png"
    test_clip: str = "data/avatar/test_speech.wav"            # played by "Test speech" on the Interview screen
    # How the companion starts ComfyUI for a new face when it is not running (avatar/portrait.py). Empty: it never does.
    comfy_start: str = ""                                     # the whole command line
    comfy_dir: str = ""                                       # its working directory
    comfy_wait_s: int = Field(240, ge=10, le=900)             # how long to wait for it to answer


class AppConfig(_Strict):
    server: ServerCfg
    paths: PathsCfg
    vast: VastCfg
    speedtest: SpeedtestCfg
    lifecycle: LifecycleCfg
    sophon: SophonCfg
    coach: CoachCfg
    avatar: AvatarCfg = AvatarCfg()
    practice: PracticeCfg = PracticeCfg()
    auth: AuthCfg = AuthCfg()


class Secrets(BaseSettings):
    """Read from .env or the environment. Values are SecretStr so they never print or serialise."""

    model_config = SettingsConfigDict(env_file=REPO_ROOT / ".env", extra="ignore")

    # APIKEY_VAST_AI is the name already set in this machine's environment; VAST_API_KEY is Vast's own convention.
    vast_api_key: SecretStr | None = Field(None, validation_alias=AliasChoices("VAST_API_KEY", "APIKEY_VAST_AI"))
    hf_token: SecretStr | None = Field(None, validation_alias=AliasChoices("HF_TOKEN"))

    def presence(self) -> dict[str, bool]:
        return {
            "vast_api_key": bool(self.vast_api_key and self.vast_api_key.get_secret_value()),
            "hf_token": bool(self.hf_token and self.hf_token.get_secret_value()),
        }


def deep_merge(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for k, v in over.items():
        out[k] = deep_merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def _read_yaml(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    if not isinstance(data, dict):
        raise ValueError(f"{path} must contain a mapping at the top level")
    return data


def load_config(default_path: Path = DEFAULT_PATH, local_path: Path = LOCAL_PATH) -> AppConfig:
    return AppConfig.model_validate(deep_merge(_read_yaml(default_path), _read_yaml(local_path)))


def save_overrides(patch: dict[str, Any], default_path: Path = DEFAULT_PATH, local_path: Path = LOCAL_PATH) -> AppConfig:
    """Merge `patch` into local.yaml. Validates the full result first; nothing is written if invalid."""
    overrides = deep_merge(_read_yaml(local_path), patch)
    cfg = AppConfig.model_validate(deep_merge(_read_yaml(default_path), overrides))
    local_path.write_text(yaml.safe_dump(overrides, sort_keys=False), encoding="utf-8")
    return cfg
