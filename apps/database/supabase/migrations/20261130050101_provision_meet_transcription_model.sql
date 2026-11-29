-- Meet transcription and notes reserve AI Studio runs using this fixed model.
-- Preserve catalog metadata from an existing gateway sync.
insert into private.ai_gateway_models (
  id, name, provider, description, type, context_window, max_tokens, tags,
  input_price_per_token, output_price_per_token, is_enabled, synced_at
)
values (
  'google/gemini-3.1-flash-lite',
  'Gemini 3.1 Flash-Lite',
  'google',
  'Multimodal model used by Meet for transcription and notes.',
  'language',
  1048576,
  65536,
  array['audio-input', 'gemini'],
  0.00000025,
  0.0000015,
  true,
  now()
)
on conflict (id) do update set is_enabled = true
where not ai_gateway_models.is_enabled;

-- An empty list already admits every enabled model to the remaining gates.
update private.ai_studio_global_settings
set default_models = array_append(default_models, 'google/gemini-3.1-flash-lite'),
    updated_at = now()
where singleton
  and cardinality(default_models) > 0
  and array_position(default_models, 'google/gemini-3.1-flash-lite') is null;
