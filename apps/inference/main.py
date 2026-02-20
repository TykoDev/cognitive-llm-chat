"""
LoopLM Inference Service - FastAPI with block-level endpoints and OpenAI-compatible APIs.
"""

from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from typing import Optional, List, Dict, Any, Union
from loop_lm import LoopLM, LoopLMConfig, HiddenState
import uvicorn
import os
import base64
import json
import hashlib
import time
import uuid
import numpy as np

app = FastAPI(title="LoopLM Inference Service", version="2.1")

model_path = os.getenv("MODEL_PATH", os.getenv("LOOPLM_MODEL_PATH", "./models/llama-3-8b.gguf"))
model_name = os.getenv("LOOPLM_MODEL_NAME", "text-embedding-qwen3-embedding-4b@q4_k_m")
max_loops = int(os.getenv("LOOPLM_MAX_LOOPS", "5"))
jsd_threshold = float(os.getenv("LOOPLM_JSD_THRESHOLD", "0.01"))
beta = float(os.getenv("LOOPLM_BETA", "0.35"))
embedding_dim = int(os.getenv("LOOPLM_EMBEDDING_DIM", "1536"))

loop_lm = LoopLM(LoopLMConfig(
    model_path=model_path,
    max_loops=max_loops,
    jsd_threshold=jsd_threshold,
    beta=beta,
))


class InferenceRequest(BaseModel):
    prompt: str
    max_loops: Optional[int] = None
    temperature: float = 0.7


class PreludeRequest(BaseModel):
    input_text: str


class RecurrentRequest(BaseModel):
    hidden_state: str  # Base64-encoded
    shape: List[int]
    loop_index: int


class CodaRequest(BaseModel):
    hidden_state: str  # Base64-encoded
    shape: List[int]


class ChatCompletionRequest(BaseModel):
    model: str
    messages: List[Dict[str, Any]]
    stream: Optional[bool] = False
    temperature: Optional[float] = 0.7
    tools: Optional[List[Dict[str, Any]]] = None
    tool_choice: Optional[Union[str, Dict[str, Any]]] = None


class EmbeddingsRequest(BaseModel):
    model: str
    input: Union[str, List[str]]
    encoding_format: Optional[str] = "float"


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "loop_lm_inference",
        "model_loaded": loop_lm.model is not None,
        "model_name": model_name,
    }


@app.get("/config")
def get_config():
    config = loop_lm.get_config()
    config["model_name"] = model_name
    config["embedding_dim"] = embedding_dim
    return config


@app.post("/inference")
def run_inference(req: InferenceRequest):
    try:
        return loop_lm.infer(req.prompt, max_loops=req.max_loops, temperature=req.temperature)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/block/prelude")
def run_prelude(req: PreludeRequest):
    try:
        state, duration_ms = loop_lm.run_prelude(req.input_text)
        return {
            "hidden_state": base64.b64encode(state.to_bytes()).decode("ascii"),
            "shape": list(state.shape),
            "dtype": state.dtype,
            "duration_ms": round(duration_ms, 2),
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/block/recurrent")
def run_recurrent(req: RecurrentRequest):
    try:
        state = HiddenState.from_bytes(base64.b64decode(req.hidden_state), tuple(req.shape))
        new_state, duration_ms = loop_lm.run_recurrent(state, req.loop_index)
        return {
            "hidden_state": base64.b64encode(new_state.to_bytes()).decode("ascii"),
            "shape": list(new_state.shape),
            "dtype": new_state.dtype,
            "duration_ms": round(duration_ms, 2),
        }
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/block/coda")
def run_coda(req: CodaRequest):
    try:
        state = HiddenState.from_bytes(base64.b64decode(req.hidden_state), tuple(req.shape))
        text, logits, duration_ms = loop_lm.run_coda(state)
        return {
            "text": text,
            "logits_top_k": logits.flatten()[:50].tolist(),
            "duration_ms": round(duration_ms, 2),
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


def _extract_text_prompt(messages: List[Dict[str, Any]]) -> str:
    parts: List[str] = []
    for msg in messages:
        content = msg.get("content")
        if isinstance(content, str):
            parts.append(content)
            continue
        if isinstance(content, list):
            for part in content:
                if isinstance(part, dict) and part.get("type") == "text":
                    text = part.get("text")
                    if isinstance(text, str):
                        parts.append(text)
    return "\n".join([p for p in parts if p.strip()])


def _estimate_tokens(text: str) -> int:
    return max(1, len(text.split()))


def _deterministic_embedding(text: str, dim: int) -> List[float]:
    digest = hashlib.sha256(text.encode("utf-8")).digest()
    seed = int.from_bytes(digest[:8], "big", signed=False)
    rng = np.random.default_rng(seed)

    state, _ = loop_lm.run_prelude(text)
    pooled = state.data.mean(axis=(0, 1))
    if pooled.size == 0:
        pooled = rng.standard_normal(4096)

    if pooled.size >= dim:
        vec = pooled[:dim]
    else:
        repeats = int(np.ceil(dim / pooled.size))
        vec = np.tile(pooled, repeats)[:dim]

    vec = vec + (rng.standard_normal(dim) * 0.001)
    norm = np.linalg.norm(vec)
    if norm > 0:
        vec = vec / norm
    return vec.astype(np.float32).tolist()


@app.get("/v1/models")
def oai_models():
    now = int(time.time())
    return {
        "object": "list",
        "data": [
            {
                "id": model_name,
                "object": "model",
                "created": now,
                "owned_by": "looplm",
            }
        ],
    }


@app.post("/v1/chat/completions")
def oai_chat_completions(req: ChatCompletionRequest):
    try:
        prompt = _extract_text_prompt(req.messages)
        result = loop_lm.infer(prompt, temperature=req.temperature or 0.7)
        output_text = str(result.get("output") or "")

        completion_id = f"chatcmpl-{uuid.uuid4().hex[:24]}"
        created = int(time.time())

        if req.stream:
            def event_stream():
                chunk_id = completion_id
                words = output_text.split()
                if not words:
                    words = [""]

                for idx, word in enumerate(words):
                    payload = {
                        "id": chunk_id,
                        "object": "chat.completion.chunk",
                        "created": created,
                        "model": req.model,
                        "choices": [
                            {
                                "index": 0,
                                "delta": {"content": (word + (" " if idx < len(words) - 1 else ""))},
                                "finish_reason": None,
                            }
                        ],
                    }
                    yield f"data: {json.dumps(payload)}\n\n"

                done_payload = {
                    "id": chunk_id,
                    "object": "chat.completion.chunk",
                    "created": created,
                    "model": req.model,
                    "choices": [
                        {
                            "index": 0,
                            "delta": {},
                            "finish_reason": "stop",
                        }
                    ],
                }
                yield f"data: {json.dumps(done_payload)}\n\n"
                yield "data: [DONE]\n\n"

            return StreamingResponse(event_stream(), media_type="text/event-stream")

        prompt_tokens = _estimate_tokens(prompt)
        completion_tokens = _estimate_tokens(output_text)

        return {
            "id": completion_id,
            "object": "chat.completion",
            "created": created,
            "model": req.model,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": output_text},
                    "finish_reason": "stop",
                }
            ],
            "usage": {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "total_tokens": prompt_tokens + completion_tokens,
            },
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/v1/embeddings")
def oai_embeddings(req: EmbeddingsRequest):
    try:
        items = req.input if isinstance(req.input, list) else [req.input]
        items = [str(item) for item in items]

        data = []
        total_prompt_tokens = 0
        for idx, item in enumerate(items):
            total_prompt_tokens += _estimate_tokens(item)
            embedding = _deterministic_embedding(item, embedding_dim)
            data.append(
                {
                    "object": "embedding",
                    "index": idx,
                    "embedding": embedding,
                }
            )

        return {
            "object": "list",
            "model": req.model,
            "data": data,
            "usage": {
                "prompt_tokens": total_prompt_tokens,
                "total_tokens": total_prompt_tokens,
            },
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


if __name__ == "__main__":
    port = int(os.getenv("LOOPLM_PORT", "8001"))
    uvicorn.run(app, host="0.0.0.0", port=port)
