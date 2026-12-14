"""Configuration of the embedding service, read from environment variables."""
from __future__ import annotations

import os
from dataclasses import dataclass

MATRYOSHKA_DIMS = (128, 256, 512, 1024)


def _int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    return default if raw in (None, "") else int(raw)


@dataclass(frozen=True)
class Settings:
    backend: str          # "omni" (real model) or "fake" (deterministic stub for tests / CI)
    model_id: str
    device: str           # auto | cpu | cuda | cuda:N | mps
    dtype: str            # auto | float32 | bfloat16 | float16
    dim: int              # 128 | 256 | 512 | 1024 (Matryoshka truncation)
    max_batch: int
    max_text_chars: int
    max_image_bytes: int
    image_max_side: int
    preload: bool         # load the model at startup instead of on the first request

    @staticmethod
    def from_env() -> "Settings":
        dim = _int("EMBED_DIM", 1024)
        if dim not in MATRYOSHKA_DIMS:
            raise ValueError(f"EMBED_DIM must be one of {MATRYOSHKA_DIMS}, got {dim}")
        return Settings(
            backend=os.environ.get("EMBED_BACKEND", "omni").lower(),
            model_id=os.environ.get("EMBED_MODEL_ID", "MBZUAI/Omni-Embed-Mini-0.9B"),
            device=os.environ.get("EMBED_DEVICE", "auto"),
            dtype=os.environ.get("EMBED_DTYPE", "auto"),
            dim=dim,
            max_batch=_int("EMBED_MAX_BATCH", 32),
            max_text_chars=_int("EMBED_MAX_TEXT_CHARS", 4000),
            max_image_bytes=_int("EMBED_MAX_IMAGE_BYTES", 15 * 1024 * 1024),
            image_max_side=_int("EMBED_IMAGE_MAX_SIDE", 1024),
            preload=os.environ.get("EMBED_PRELOAD", "true").lower() in ("1", "true", "yes"),
        )
