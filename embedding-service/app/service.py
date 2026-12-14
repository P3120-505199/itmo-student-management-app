"""Framework-independent embedding logic (validation, image decoding, per-item error isolation)."""
from __future__ import annotations

import base64
import binascii
import io
import threading
import time
from dataclasses import dataclass
from typing import Any

from PIL import Image, ImageOps

from .backends import EmbeddingBackend


class EmbeddingError(Exception):
    """A problem with ONE input item (never with the service as a whole)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


class ModelNotReady(Exception):
    pass


@dataclass
class ItemResult:
    id: str
    ok: bool
    embedding: list[float] | None = None
    error_code: str | None = None
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        data: dict[str, Any] = {"id": self.id, "ok": self.ok}
        if self.ok:
            data["embedding"] = self.embedding
        else:
            data["errorCode"] = self.error_code
            data["error"] = self.error
        return data


class EmbeddingService:
    def __init__(self, backend: EmbeddingBackend, *, max_batch: int, max_text_chars: int,
                 max_image_bytes: int, image_max_side: int):
        self.backend = backend
        self.max_batch = max_batch
        self.max_text_chars = max_text_chars
        self.max_image_bytes = max_image_bytes
        self.image_max_side = image_max_side
        self.load_error: str | None = None
        # One forward pass at a time: the model is not meant to be shared between threads, and
        # FastAPI runs sync endpoints in a thread pool.
        self._lock = threading.Lock()

    # ---- lifecycle -------------------------------------------------------------------------
    def load(self) -> None:
        try:
            self.backend.load()
            self.load_error = None
        except Exception as exc:  # reported through /health instead of crashing the process
            self.load_error = f"{type(exc).__name__}: {exc}"
            raise

    def info(self) -> dict[str, Any]:
        return {
            "status": "ok" if self.backend.ready else ("error" if self.load_error else "loading"),
            "ready": bool(self.backend.ready),
            "backend": self.backend.name,
            "model": self.backend.model_id,
            "dim": self.backend.dim,
            "device": self.backend.device,
            "dtype": self.backend.dtype,
            "maxBatch": self.max_batch,
            "error": self.load_error,
        }

    def _require_ready(self) -> None:
        if not self.backend.ready:
            raise ModelNotReady(self.load_error or "model is not loaded yet")

    # ---- single items ----------------------------------------------------------------------
    def _check_text(self, text: Any) -> str:
        if not isinstance(text, str) or not text.strip():
            raise EmbeddingError("empty_text", "text must be a non-empty string")
        if len(text) > self.max_text_chars:
            raise EmbeddingError("text_too_long", f"text longer than {self.max_text_chars} characters")
        return text

    def decode_image(self, raw: bytes) -> Image.Image:
        if not raw:
            raise EmbeddingError("invalid_image", "empty image payload")
        if len(raw) > self.max_image_bytes:
            raise EmbeddingError("image_too_large", f"image larger than {self.max_image_bytes} bytes")
        try:
            with Image.open(io.BytesIO(raw)) as probe:
                probe.verify()  # detects most truncated / corrupted files cheaply
            image = Image.open(io.BytesIO(raw))
            image.load()  # verify() is not enough for truncated pixel data: decode for real
            image = ImageOps.exif_transpose(image).convert("RGB")
        except EmbeddingError:
            raise
        except Exception as exc:  # PIL raises many different exception types for broken files
            raise EmbeddingError("invalid_image", f"cannot decode image: {exc}") from exc
        image.thumbnail((self.image_max_side, self.image_max_side))
        return image

    @staticmethod
    def decode_b64(data: Any) -> bytes:
        if not isinstance(data, str) or not data:
            raise EmbeddingError("invalid_image", "image_b64 must be a non-empty base64 string")
        try:
            return base64.b64decode(data, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise EmbeddingError("invalid_image", f"invalid base64: {exc}") from exc

    def embed_text(self, text: str, role: str = "passage", recipe: str = "native") -> list[float]:
        self._require_ready()
        text = self._check_text(text)
        with self._lock:
            return self.backend.embed_text(text, role, recipe)

    def embed_image_bytes(self, raw: bytes) -> list[float]:
        self._require_ready()
        image = self.decode_image(raw)
        with self._lock:
            return self.backend.embed_image(image)

    # ---- batch -----------------------------------------------------------------------------
    def embed_batch(self, items: list[dict[str, Any]]) -> dict[str, Any]:
        """Embeds mixed text/image items. A broken item yields an error entry; the rest still succeed."""
        self._require_ready()
        if len(items) > self.max_batch:
            raise ValueError(f"batch larger than {self.max_batch} items")
        started = time.perf_counter()
        results: list[ItemResult] = []
        for index, item in enumerate(items):
            item_id = str(item.get("id", index))
            try:
                kind = item.get("type")
                if kind == "text":
                    vector = self.embed_text(item.get("text"), item.get("role", "passage"),
                                             item.get("recipe", "native"))
                elif kind == "image":
                    vector = self.embed_image_bytes(self.decode_b64(item.get("image_b64")))
                else:
                    raise EmbeddingError("invalid_type", "type must be 'text' or 'image'")
                results.append(ItemResult(item_id, True, embedding=vector))
            except EmbeddingError as exc:
                results.append(ItemResult(item_id, False, error_code=exc.code, error=exc.message))
        return {
            "model": self.backend.model_id,
            "dim": self.backend.dim,
            "elapsedMs": round((time.perf_counter() - started) * 1000, 1),
            "results": [r.to_dict() for r in results],
        }
