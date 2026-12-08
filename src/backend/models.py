"""The verified model set (design §10): final model + one held-out fold model per scenario, loaded once at startup
through Predictor.load (full Stage 4.4 verification). Any failure leaves the whole set unavailable (fail closed)."""
import time

from src.predict import artifacts as art
from src.predict import reliability as rel
from src.predict.predictor import PRECONDITION, Predictor


class ModelSet:
    def __init__(self, model_id, scenarios, models_dir=art.MODELS_DIR):
        self.model_id, self.scenarios, self.models_dir = model_id, list(scenarios), models_dir
        self.predictors, self.error, self.load_seconds = {}, "not loaded", None

    def load(self):
        t0 = time.perf_counter()
        try:
            p = {"final": Predictor.load(self.model_id, models_dir=self.models_dir)}
            for sc in self.scenarios:
                p[f"fold:{sc}"] = Predictor.load(self.model_id, fold=sc, models_dir=self.models_dir)
        except Exception as e:                       # any failure: no partial set
            self.predictors, self.error = {}, f"{type(e).__name__}: {str(e)[:300]}"
        else:
            self.predictors, self.error = p, None
        self.load_seconds = round(time.perf_counter() - t0, 3)
        return self

    @property
    def ready(self):
        return self.error is None

    def status(self):
        return {"ready": self.ready, "model_id": self.model_id, "loaded": sorted(self.predictors),
                "load_seconds": self.load_seconds, "error": self.error}

    def metadata(self):
        final = self.predictors["final"]
        m = final.manifest
        return {"model_id": m["model_id"], "status": m["status"], "training_commit": m["code"]["git_commit"],
                "targets": list(art.PREDICTION_TARGETS), "classes": m["config"]["classes"],
                "models": sorted(m["models"]), "precondition": PRECONDITION,
                "vote_share_note": final.vote_share_note, "model_card": f"models/{self.model_id}/MODEL_CARD.md",
                "reliability": rel.summary(final.reliability)}           # Stage 4.7, read-only
