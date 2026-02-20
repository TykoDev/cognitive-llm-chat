-- RLM Memory tables: memories, memory_sessions, embedding_cache
-- Supports the Recursive Language Model memory system

-- Memories table with vector embeddings for semantic search
CREATE TABLE IF NOT EXISTS memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  embedding vector(1536),
  memory_type TEXT NOT NULL DEFAULT 'general', -- general, factual, preference, contextual, code, summary
  importance FLOAT NOT NULL DEFAULT 0.5,
  access_count INTEGER NOT NULL DEFAULT 0,
  source_thread_id UUID REFERENCES threads(id) ON DELETE SET NULL,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ -- NULL = never expires
);

CREATE INDEX IF NOT EXISTS idx_memories_user_id ON memories(user_id);
CREATE INDEX IF NOT EXISTS idx_memories_type ON memories(user_id, memory_type);
CREATE INDEX IF NOT EXISTS idx_memories_importance ON memories(user_id, importance DESC);
CREATE INDEX IF NOT EXISTS idx_memories_expires_at ON memories(expires_at) WHERE expires_at IS NOT NULL;

-- HNSW index for fast vector similarity search
CREATE INDEX IF NOT EXISTS idx_memories_embedding ON memories
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- Memory sessions table (tracks RLM context snapshots)
CREATE TABLE IF NOT EXISTS memory_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id UUID REFERENCES threads(id) ON DELETE SET NULL,
  context_snapshot JSONB NOT NULL DEFAULT '{}',
  repl_state JSONB, -- REPL environment state for session restoration
  status TEXT NOT NULL DEFAULT 'active', -- active, completed, error
  objective TEXT,
  iterations_run INTEGER NOT NULL DEFAULT 0,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  cost_usd FLOAT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_memory_sessions_user ON memory_sessions(user_id);

-- Embedding cache table (avoids redundant API calls)
CREATE TABLE IF NOT EXISTS embedding_cache (
  content_hash TEXT PRIMARY KEY,
  embedding vector(1536) NOT NULL,
  model TEXT NOT NULL,
  dimension INTEGER NOT NULL DEFAULT 1536,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLM context chunks (for hierarchical context decomposition)
CREATE TABLE IF NOT EXISTS rlm_context_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES memory_sessions(id) ON DELETE CASCADE,
  parent_chunk_id UUID REFERENCES rlm_context_chunks(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  chunk_type TEXT NOT NULL DEFAULT 'text', -- text, code, data, summary
  embedding vector(1536),
  depth INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rlm_chunks_session ON rlm_context_chunks(session_id);
CREATE INDEX IF NOT EXISTS idx_rlm_chunks_parent ON rlm_context_chunks(parent_chunk_id);
CREATE INDEX IF NOT EXISTS idx_rlm_chunks_embedding ON rlm_context_chunks
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- RLM iterations (tracks recursive LLM calls)
CREATE TABLE IF NOT EXISTS rlm_iterations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES memory_sessions(id) ON DELETE CASCADE,
  iteration_number INTEGER NOT NULL,
  code_executed TEXT,
  sub_calls JSONB DEFAULT '[]',
  result TEXT,
  aggregation_method TEXT,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rlm_iterations_session ON rlm_iterations(session_id, iteration_number);
