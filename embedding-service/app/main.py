"""FastAPI application: HTTP API of the multimodal embedding service.

GET  /health        model availability (200 only when the model is loaded and ready)
POST /embed/text    {texts[], role: passage|query, recipe: native|chat}
POST /embed/image   {image_b64}
POST /embed/batch   {items: [{id, type: text|image, text | image_b64, role?, recipe?}]}
"""
from __future__ import annotations

import logging
import threading
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .backends import make_backend
from .config import Settings
from .service import EmbeddingError, EmbeddingService, ModelNotReady

log = logging.getLogger("embedding-service")
settings = Settings.from_env()
service = EmbeddingService(
    make_backend(settings),
    max_batch=settings.max_batch,
    max_text_chars=settings.max_text_chars,
    max_image_bytes=settings.max_image_bytes,
    image_max_side=settings.image_max_side,
)


def _load_in_background() -> None:
    try:
        service.load()
        log.info("model loaded: %s", service.info())
    except Exception:
        log.exception("model failed to load")


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.preload:
        # Loading takes a while (weights + a 1.7 GB vision tower on first start): serve /health
        # immediately with status "loading" instead of blocking the whole startup.
        threading.Thread(target=_load_in_background, name="model-loader", daemon=True).start()
    yield


app = FastAPI(title="Omni-Embed embedding service", version="1.0.0", lifespan=lifespan)


class TextRequest(BaseModel):
    texts: list[str] = Field(min_length=1)
    role: Literal["passage", "query"] = "passage"
    # "chat": a text query that must also match photos; "native": text-to-text only
    recipe: Literal["native", "chat"] = "native"


class ImageRequest(BaseModel):
    image_b64: str


class BatchItem(BaseModel):
    id: str | None = None
    type: Literal["text", "image"]
    text: str | None = None
    image_b64: str | None = None
    role: Literal["passage", "query"] = "passage"
    recipe: Literal["native", "chat"] = "native"


class BatchRequest(BaseModel):
    items: list[BatchItem] = Field(min_length=1)


def _unavailable(exc: ModelNotReady) -> HTTPException:
    return HTTPException(status_code=503, detail={"code": "model_not_ready", "message": str(exc)})


@app.get("/health")
def health():
    info = service.info()
    return JSONResponse(info, status_code=200 if info["ready"] else 503)


@app.post("/embed/text")
def embed_text(body: TextRequest):
    if len(body.texts) > settings.max_batch:
        raise HTTPException(422, detail={"code": "batch_too_large", "message": f"max {settings.max_batch} texts"})
    try:
        vectors = [service.embed_text(t, body.role, body.recipe) for t in body.texts]
    except ModelNotReady as exc:
        raise _unavailable(exc)
    except EmbeddingError as exc:
        raise HTTPException(422, detail={"code": exc.code, "message": exc.message})
    return {"model": service.backend.model_id, "dim": service.backend.dim, "embeddings": vectors}


@app.post("/embed/image")
def embed_image(body: ImageRequest):
    try:
        vector = service.embed_image_bytes(service.decode_b64(body.image_b64))
    except ModelNotReady as exc:
        raise _unavailable(exc)
    except EmbeddingError as exc:
        raise HTTPException(422, detail={"code": exc.code, "message": exc.message})
    return {"model": service.backend.model_id, "dim": service.backend.dim, "embedding": vector}


@app.post("/embed/batch")
def embed_batch(body: BatchRequest):
    try:
        items = [{**item.model_dump(), "id": item.id if item.id is not None else str(i)}
                 for i, item in enumerate(body.items)]
        return service.embed_batch(items)
    except ModelNotReady as exc:
        raise _unavailable(exc)
    except ValueError as exc:
        raise HTTPException(422, detail={"code": "batch_too_large", "message": str(exc)})
