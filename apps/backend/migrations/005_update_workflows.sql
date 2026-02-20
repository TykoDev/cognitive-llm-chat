-- Migration 005: Update workflows for UI editor and ensure system tables
-- Up Migration

-- Add ui_layout to workflow_definitions if it doesn't exist
ALTER TABLE workflow_definitions 
ADD COLUMN IF NOT EXISTS ui_layout JSONB DEFAULT '{}';

-- Ensure users table exists (referenced in 004, but good to be safe)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  name TEXT,
  avatar_url TEXT,
  provider TEXT NOT NULL,
  role TEXT DEFAULT 'user',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ
);

-- Ensure system_settings table exists for generic config storage
CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
