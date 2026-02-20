"""Tests for LoopLM inference engine."""
import pytest
import numpy as np
import sys
import os

# Add parent dir to path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from loop_lm import LoopLM, LoopLMConfig, HiddenState, ShadowKVCache


@pytest.fixture
def config():
    return LoopLMConfig(
        model_path="./nonexistent.gguf",  # Will use simulation mode
        max_loops=3,
        jsd_threshold=0.01,
        beta=0.35,
    )


@pytest.fixture
def engine(config):
    return LoopLM(config)


class TestHiddenState:
    def test_to_and_from_bytes(self):
        data = np.random.randn(1, 10, 4096).astype(np.float32)
        state = HiddenState(data=data, shape=data.shape)
        raw = state.to_bytes()
        restored = HiddenState.from_bytes(raw, data.shape)
        np.testing.assert_array_almost_equal(state.data, restored.data)

    def test_shape_preserved(self):
        data = np.zeros((2, 5, 128), dtype=np.float32)
        state = HiddenState(data=data, shape=data.shape)
        assert state.shape == (2, 5, 128)


class TestShadowKVCache:
    def test_save_and_create_shadow(self):
        cache = ShadowKVCache()
        main = np.array([1.0, 2.0, 3.0])
        cache.save_main(main)
        shadow = cache.create_shadow()
        assert shadow is not None
        np.testing.assert_array_equal(shadow, main)

    def test_shadow_independent_of_main(self):
        cache = ShadowKVCache()
        main = np.array([1.0, 2.0, 3.0])
        cache.save_main(main)
        shadow = cache.create_shadow()
        shadow[0] = 99.0
        assert cache.main_cache[0] == 1.0

    def test_commit_shadow(self):
        cache = ShadowKVCache()
        cache.save_main(np.array([1.0, 2.0]))
        cache.create_shadow()
        cache.shadow_cache[0] = 99.0
        cache.commit_shadow()
        assert cache.main_cache[0] == 99.0

    def test_create_shadow_returns_none_without_main(self):
        cache = ShadowKVCache()
        assert cache.create_shadow() is None


class TestLoopLM:
    def test_run_prelude(self, engine):
        state, duration = engine.run_prelude("hello world")
        assert state.data.ndim == 3
        assert state.shape[0] == 1
        assert duration >= 0

    def test_run_recurrent(self, engine):
        state, _ = engine.run_prelude("test")
        new_state, duration = engine.run_recurrent(state, 0)
        assert new_state.shape == state.shape
        assert duration >= 0

    def test_state_stabilization(self, engine):
        state, _ = engine.run_prelude("test")
        new_state, _ = engine.run_recurrent(state, 0)
        # The new state should be different but not drastically
        diff = np.abs(new_state.data - state.data).mean()
        assert diff > 0  # Not identical
        assert diff < 1.0  # But not too different (stabilized)

    def test_run_coda(self, engine):
        state, _ = engine.run_prelude("test")
        text, logits, duration = engine.run_coda(state)
        assert isinstance(text, str)
        assert logits.shape[1] == 50257
        assert duration >= 0

    def test_compute_jsd_identical(self, engine):
        p = np.array([0.1, 0.2, 0.3, 0.4])
        jsd = engine.compute_jsd(p, p)
        assert abs(jsd) < 1e-6

    def test_compute_jsd_different(self, engine):
        p = np.array([0.9, 0.05, 0.03, 0.02])
        q = np.array([0.02, 0.03, 0.05, 0.9])
        jsd = engine.compute_jsd(p, q)
        assert jsd > 0

    def test_compute_jsd_symmetric(self, engine):
        p = np.array([0.1, 0.2, 0.3, 0.4])
        q = np.array([0.4, 0.3, 0.2, 0.1])
        assert abs(engine.compute_jsd(p, q) - engine.compute_jsd(q, p)) < 1e-10

    def test_infer_full_pipeline(self, engine):
        result = engine.infer("hello world", max_loops=2)
        assert "output" in result
        assert "thought_trace" in result
        assert "ponder_stats" in result
        stats = result["ponder_stats"]
        assert stats["total_loops"] <= 2
        assert stats["effective_depth"] > 0
        assert "latency" in stats

    def test_infer_respects_max_loops(self, engine):
        result = engine.infer("test", max_loops=1)
        assert result["ponder_stats"]["total_loops"] <= 1

    def test_get_config(self, engine):
        config = engine.get_config()
        assert config["max_loops"] == 3
        assert config["jsd_threshold"] == 0.01
        assert config["beta"] == 0.35
        assert config["model_loaded"] is False  # Simulation mode
