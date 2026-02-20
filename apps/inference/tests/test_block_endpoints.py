"""Tests for LoopLM FastAPI block endpoints."""
import pytest
from fastapi.testclient import TestClient
import sys
import os
import base64
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from main import app


@pytest.fixture
def client():
    return TestClient(app)


class TestHealthEndpoint:
    def test_health_check(self, client):
        response = client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "ok"
        assert data["service"] == "loop_lm_inference"
        assert "model_loaded" in data


class TestConfigEndpoint:
    def test_get_config(self, client):
        response = client.get("/config")
        assert response.status_code == 200
        data = response.json()
        assert "max_loops" in data
        assert "jsd_threshold" in data
        assert "beta" in data
        assert "prelude_layers" in data
        assert "recurrent_layers" in data
        assert "coda_layers" in data


class TestInferenceEndpoint:
    def test_basic_inference(self, client):
        response = client.post("/inference", json={
            "prompt": "Hello world",
            "max_loops": 2,
            "temperature": 0.7,
        })
        assert response.status_code == 200
        data = response.json()
        assert "output" in data
        assert "thought_trace" in data
        assert "ponder_stats" in data

    def test_inference_default_params(self, client):
        response = client.post("/inference", json={
            "prompt": "Test prompt",
        })
        assert response.status_code == 200


class TestBlockEndpoints:
    def test_prelude(self, client):
        response = client.post("/block/prelude", json={
            "input_text": "Hello world",
        })
        assert response.status_code == 200
        data = response.json()
        assert "hidden_state" in data
        assert "shape" in data
        assert "dtype" in data
        assert "duration_ms" in data

    def test_recurrent(self, client):
        # First get a hidden state from prelude
        prelude = client.post("/block/prelude", json={"input_text": "test"})
        prelude_data = prelude.json()

        # Run one recurrent step
        response = client.post("/block/recurrent", json={
            "hidden_state": prelude_data["hidden_state"],
            "shape": prelude_data["shape"],
            "loop_index": 0,
        })
        assert response.status_code == 200
        data = response.json()
        assert "hidden_state" in data
        assert data["shape"] == prelude_data["shape"]

    def test_coda(self, client):
        # Get hidden state from prelude
        prelude = client.post("/block/prelude", json={"input_text": "test"})
        prelude_data = prelude.json()

        response = client.post("/block/coda", json={
            "hidden_state": prelude_data["hidden_state"],
            "shape": prelude_data["shape"],
        })
        assert response.status_code == 200
        data = response.json()
        assert "text" in data
        assert "logits_top_k" in data
        assert "duration_ms" in data

    def test_full_block_pipeline(self, client):
        """Test prelude -> recurrent -> recurrent -> coda pipeline."""
        # Prelude
        prelude = client.post("/block/prelude", json={"input_text": "Hello"})
        state = prelude.json()

        # Two recurrent loops
        for i in range(2):
            rec = client.post("/block/recurrent", json={
                "hidden_state": state["hidden_state"],
                "shape": state["shape"],
                "loop_index": i,
            })
            assert rec.status_code == 200
            state = rec.json()

        # Coda
        coda = client.post("/block/coda", json={
            "hidden_state": state["hidden_state"],
            "shape": state["shape"],
        })
        assert coda.status_code == 200
        assert "text" in coda.json()

class TestOpenAICompatibleEndpoints:
    def test_v1_models(self, client):
        response = client.get("/v1/models")
        assert response.status_code == 200
        data = response.json()
        assert data["object"] == "list"
        assert len(data["data"]) >= 1
        assert "id" in data["data"][0]

    def test_v1_chat_completions(self, client):
        response = client.post("/v1/chat/completions", json={
            "model": "qwen//Qwen3-Embedding-4B-Q8_0",
            "messages": [{"role": "user", "content": "hello"}],
            "stream": False,
        })
        assert response.status_code == 200
        data = response.json()
        assert data["object"] == "chat.completion"
        assert "choices" in data
        assert data["choices"][0]["message"]["role"] == "assistant"

    def test_v1_chat_completions_stream(self, client):
        response = client.post("/v1/chat/completions", json={
            "model": "qwen//Qwen3-Embedding-4B-Q8_0",
            "messages": [{"role": "user", "content": "hello stream"}],
            "stream": True,
        })
        assert response.status_code == 200
        text = response.text
        assert "data:" in text
        assert "[DONE]" in text

    def test_v1_embeddings_string_input(self, client):
        response = client.post("/v1/embeddings", json={
            "model": "qwen//Qwen3-Embedding-4B-Q8_0",
            "input": "hello embedding",
        })
        assert response.status_code == 200
        data = response.json()
        assert data["object"] == "list"
        assert len(data["data"]) == 1
        assert len(data["data"][0]["embedding"]) > 0

    def test_v1_embeddings_batch_input(self, client):
        response = client.post("/v1/embeddings", json={
            "model": "qwen//Qwen3-Embedding-4B-Q8_0",
            "input": ["hello", "world"],
        })
        assert response.status_code == 200
        data = response.json()
        assert len(data["data"]) == 2
