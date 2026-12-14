import base64
import io
import math
import unittest

from PIL import Image

from app.backends import FakeBackend
from app.config import Settings
from app.service import EmbeddingError, EmbeddingService, ModelNotReady


def png_bytes(color=(200, 30, 30), size=(64, 48)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


def make_service(**kw) -> EmbeddingService:
    return EmbeddingService(FakeBackend(dim=1024), max_batch=kw.get("max_batch", 8),
                            max_text_chars=500, max_image_bytes=1_000_000, image_max_side=256)


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def cos(a, b):
    return sum(x * y for x, y in zip(a, b))


class EmbeddingServiceTest(unittest.TestCase):
    def test_text_vectors_are_unit_and_deterministic(self):
        s = make_service()
        a = s.embed_text("Продам детскую коляску, Вязьма")
        b = s.embed_text("Продам детскую коляску, Вязьма")
        self.assertEqual(a, b)
        self.assertEqual(len(a), 1024)
        self.assertAlmostEqual(math.sqrt(sum(x * x for x in a)), 1.0, places=5)

    def test_similar_russian_texts_are_closer_than_unrelated(self):
        s = make_service()
        # The fake backend is a bag of hashed words (no morphology), so the query shares exact tokens.
        q = s.embed_text("детская коляска", role="query")
        near = s.embed_text("Продам детская коляска в хорошем состоянии")
        far = s.embed_text("Отдам котят в добрые руки")
        self.assertGreater(cos(q, near), cos(q, far))

    def test_empty_and_too_long_text_rejected(self):
        s = make_service()
        with self.assertRaises(EmbeddingError) as e:
            s.embed_text("   ")
        self.assertEqual(e.exception.code, "empty_text")
        with self.assertRaises(EmbeddingError) as e:
            s.embed_text("а" * 501)
        self.assertEqual(e.exception.code, "text_too_long")

    def test_image_embedding_in_same_dimension(self):
        s = make_service()
        v = s.embed_image_bytes(png_bytes())
        self.assertEqual(len(v), len(s.embed_text("коляска")))

    def test_corrupt_and_truncated_images_are_rejected(self):
        s = make_service()
        for raw in (b"not an image at all", b"", png_bytes()[:40]):
            with self.assertRaises(EmbeddingError) as e:
                s.embed_image_bytes(raw)
            self.assertEqual(e.exception.code, "invalid_image")

    def test_oversized_image_rejected(self):
        s = make_service()
        with self.assertRaises(EmbeddingError) as e:
            s.embed_image_bytes(b"x" * 1_000_001)
        self.assertEqual(e.exception.code, "image_too_large")

    def test_batch_isolates_broken_items(self):
        s = make_service()
        out = s.embed_batch([
            {"id": "t1", "type": "text", "text": "диван угловой"},
            {"id": "i1", "type": "image", "image_b64": b64(png_bytes())},
            {"id": "i2", "type": "image", "image_b64": b64(b"garbage")},
            {"id": "i3", "type": "image", "image_b64": "%%%not-base64%%%"},
            {"id": "x", "type": "video"},
        ])
        by_id = {r["id"]: r for r in out["results"]}
        self.assertTrue(by_id["t1"]["ok"] and by_id["i1"]["ok"])
        self.assertEqual(by_id["i2"]["errorCode"], "invalid_image")
        self.assertEqual(by_id["i3"]["errorCode"], "invalid_image")
        self.assertEqual(by_id["x"]["errorCode"], "invalid_type")
        self.assertEqual(out["dim"], 1024)

    def test_batch_size_limit(self):
        s = make_service(max_batch=2)
        with self.assertRaises(ValueError):
            s.embed_batch([{"type": "text", "text": "a"}] * 3)

    def test_not_ready_model_reports_loading(self):
        s = make_service()
        s.backend.ready = False
        self.assertFalse(s.info()["ready"])
        with self.assertRaises(ModelNotReady):
            s.embed_text("привет")

    def test_settings_validate_matryoshka_dim(self):
        import os
        os.environ["EMBED_DIM"] = "300"
        try:
            with self.assertRaises(ValueError):
                Settings.from_env()
        finally:
            del os.environ["EMBED_DIM"]


if __name__ == "__main__":
    unittest.main()
