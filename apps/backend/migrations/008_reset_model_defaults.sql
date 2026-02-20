-- Reset stale model defaults so new env-derived defaults take effect.
-- Previous sessions may have persisted model IDs (e.g. "gpt-4o-mini") that no
-- longer match the registry.  Deleting this row causes getModelDefaults() to
-- fall back to DEFAULT_MODEL_DEFAULTS, which now uses the correct
-- "compatible/<model-id>" format derived from MODEL_NAME in .env.
DELETE FROM system_settings WHERE key = 'system.model_defaults';
