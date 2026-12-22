/** Daily aggregates have their own retention policy and survive deletion of detailed events. */
export const USAGE_ANALYTICS_MIGRATION = `
  ALTER TABLE ai_usage ADD COLUMN duration_ms INTEGER;
  ALTER TABLE ai_usage ADD COLUMN error_code TEXT;
  CREATE TABLE usage_daily (
    ts INTEGER NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    operation TEXT NOT NULL,
    dataset_id TEXT NOT NULL,
    lens_id TEXT NOT NULL,
    requests INTEGER NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    total_tokens INTEGER,
    cost_nanos INTEGER,
    unpriced INTEGER NOT NULL,
    PRIMARY KEY (ts, provider, model, operation, dataset_id, lens_id)
  );
  INSERT INTO usage_daily
    SELECT ts / 86400000 * 86400000, provider, model, operation, coalesce(dataset_id, ''), coalesce(lens_id, ''),
      count(*), sum(input_tokens), sum(output_tokens), sum(total_tokens), sum(cost_nanos), count(*) - count(cost_nanos)
    FROM ai_usage GROUP BY 1, 2, 3, 4, 5, 6;

  CREATE TRIGGER usage_daily_record AFTER INSERT ON ai_usage
  BEGIN
    INSERT INTO usage_daily VALUES (
      NEW.ts / 86400000 * 86400000, NEW.provider, NEW.model, NEW.operation, coalesce(NEW.dataset_id, ''),
      coalesce(NEW.lens_id, ''), 1, NEW.input_tokens, NEW.output_tokens, NEW.total_tokens, NEW.cost_nanos,
      NEW.cost_nanos IS NULL
    )
    ON CONFLICT (ts, provider, model, operation, dataset_id, lens_id) DO UPDATE SET
      requests = usage_daily.requests + 1,
      input_tokens = CASE WHEN excluded.input_tokens IS NULL THEN usage_daily.input_tokens ELSE coalesce(usage_daily.input_tokens, 0) + excluded.input_tokens END,
      output_tokens = CASE WHEN excluded.output_tokens IS NULL THEN usage_daily.output_tokens ELSE coalesce(usage_daily.output_tokens, 0) + excluded.output_tokens END,
      total_tokens = CASE WHEN excluded.total_tokens IS NULL THEN usage_daily.total_tokens ELSE coalesce(usage_daily.total_tokens, 0) + excluded.total_tokens END,
      cost_nanos = CASE WHEN excluded.cost_nanos IS NULL THEN usage_daily.cost_nanos ELSE coalesce(usage_daily.cost_nanos, 0) + excluded.cost_nanos END,
      unpriced = usage_daily.unpriced + excluded.unpriced;
  END;
`;
