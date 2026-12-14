"""Embedding backends.

OmniEmbedBackend wraps MBZUAI/Omni-Embed-Mini-0.9B using the API documented on its model card
(AutoModel + AutoProcessor, processor.apply_chat_template(..., role=...), model(**inputs).pooler_output).
FakeBackend is a deterministic stand-in that lets the service, the Node.js indexer and the tests run
on a machine without the 1.9 GB model and without a GPU.
"""
from __future__ import annotations

import hashlib
import os
import tempfile
from typing import Protocol, Sequence

import numpy as np
from PIL import Image


class EmbeddingBackend(Protocol):
    name: str
    model_id: str
    dim: int
    device: str
    dtype: str

    def load(self) -> None: ...
    @property
    def ready(self) -> bool: ...
    def embed_text(self, text: str, role: str, recipe: str) -> list[float]: ...
    def embed_image(self, image: Image.Image) -> list[float]: ...


def resolve_device(requested: str) -> str:
    """auto -> cuda if available, then Apple mps, otherwise cpu."""
    if requested != "auto":
        return requested
    import torch  # imported lazily: the fake backend must not need torch

    if torch.cuda.is_available():
        return "cuda"
    mps = getattr(torch.backends, "mps", None)
    if mps is not None and mps.is_available():
        return "mps"
    return "cpu"


def resolve_dtype(requested: str, device: str):
    import torch

    if requested == "float32":
        return torch.float32
    if requested == "bfloat16":
        return torch.bfloat16
    if requested == "float16":
        return torch.float16
    # auto: prefer BF16 only when the current CUDA device supports it; otherwise FP16.
    # CPU stays FP32 for broad operator compatibility.
    if device.startswith("cuda"):
        return torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    return torch.float32


class OmniEmbedBackend:
    name = "omni"

    def __init__(self, model_id: str, device: str, dtype: str, dim: int):
        self.model_id = model_id
        self.dim = dim
        self.device = device
        self.dtype = dtype
        self._model = None
        self._processor = None

    @property
    def ready(self) -> bool:
        return self._model is not None and self._processor is not None

    def load(self) -> None:
        import torch
        from transformers import AutoModel, AutoProcessor

        self.device = resolve_device(self.device)
        torch_dtype = resolve_dtype(self.dtype, self.device)
        self.dtype = str(torch_dtype).replace("torch.", "")
        # The repository is gated: accept the conditions on Hugging Face and provide HF_TOKEN.
        # Assign only after both objects are loaded successfully: /health must never report
        # ready when the processor failed to initialise.
        model = (
            AutoModel.from_pretrained(self.model_id, trust_remote_code=True, torch_dtype=torch_dtype)
            .to(self.device)
            .eval()
        )
        processor = AutoProcessor.from_pretrained(self.model_id, trust_remote_code=True)
        self._model = model
        self._processor = processor

    def _forward(self, messages, role: str, recipe: str | None = None) -> list[float]:
        import torch

        kwargs = {"role": role, "tokenize": True, "return_tensors": "pt"}
        if recipe == "chat":
            kwargs["text_recipe"] = "chat"
        inputs = self._processor.apply_chat_template(messages, **kwargs).to(self.device)
        extra = {} if self.dim == 1024 else {"truncate_dim": self.dim}
        with torch.no_grad():
            pooled = self._model(**inputs, **extra).pooler_output  # (1, dim), L2-normalised
        return pooled[0].float().cpu().tolist()

    def embed_text(self, text: str, role: str, recipe: str) -> list[float]:
        if role == "query":
            # recipe "chat": the query lands in the subspace of media documents (text -> photo search);
            # recipe "native": pure text-to-text retrieval.
            return self._forward([{"role": "user", "content": text}], "query", recipe)
        return self._forward(
            [{"role": "user", "content": [{"type": "text", "text": text}]}], "passage"
        )

    def embed_image(self, image: Image.Image) -> list[float]:
        # The documented examples pass media by file path, so the normalised image goes through a temp file.
        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
            path = tmp.name
        try:
            image.save(path, format="JPEG", quality=92)
            messages = [{"role": "user", "content": [{"type": "image", "image": path}]}]
            return self._forward(messages, "passage")
        finally:
            try:
                os.unlink(path)
            except OSError:
                pass


class FakeBackend:
    """Deterministic pseudo-embeddings: identical input -> identical unit vector.

    Texts that share words get similar vectors (bag-of-hashed-words), which is enough to test the
    pipeline end to end. It says nothing about the quality of the real model.
    """

    name = "fake"
    ready = True

    def __init__(self, model_id: str = "fake-embed", dim: int = 1024):
        self.model_id = model_id
        self.dim = dim
        self.device = "cpu"
        self.dtype = "float32"

    def load(self) -> None:  # nothing to load
        return None

    @staticmethod
    def _unit(vec: np.ndarray) -> list[float]:
        norm = float(np.linalg.norm(vec))
        if norm == 0.0:
            vec = np.ones_like(vec)
            norm = float(np.linalg.norm(vec))
        return (vec / norm).astype(np.float32).tolist()

    def embed_text(self, text: str, role: str, recipe: str) -> list[float]:
        vec = np.zeros(self.dim, dtype=np.float64)
        for word in text.lower().split():
            digest = hashlib.sha256(word.encode("utf-8")).digest()
            vec[int.from_bytes(digest[:4], "big") % self.dim] += 1.0
        return self._unit(vec)

    def embed_image(self, image: Image.Image) -> list[float]:
        small = np.asarray(image.convert("L").resize((16, 16)), dtype=np.float64).flatten()
        vec = np.zeros(self.dim, dtype=np.float64)
        vec[: small.size] = small - small.mean()
        return self._unit(vec)


def make_backend(settings) -> EmbeddingBackend:
    if settings.backend == "fake":
        return FakeBackend(dim=settings.dim)
    if settings.backend == "omni":
        return OmniEmbedBackend(settings.model_id, settings.device, settings.dtype, settings.dim)
    raise ValueError(f"Unknown EMBED_BACKEND: {settings.backend}")
