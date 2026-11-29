-- Standard Vercel AI Gateway rates. web_search_price mirrors the catalog's
-- rate per 1,000 queries; search_price is the billing rate per query.
insert into private.ai_gateway_models (
  id, name, provider, type, context_window, max_tokens, tags,
  input_price_per_token, output_price_per_token, cache_read_price_per_token,
  web_search_price, search_price, released_at, is_enabled
)
values (
  'google/gemini-3.5-flash-lite', 'Gemini 3.5 Flash Lite', 'google', 'language',
  1000000, 65000,
  array['reasoning', 'tool-use', 'implicit-caching', 'file-input', 'vision',
        'web-search', 'video-input', 'structured-output'],
  0.00000030, 0.00000250, 0.00000003, 14, 0.014, '2026-07-21T00:00:00Z', true
)
on conflict (id) do update
set is_enabled = true,
    type = excluded.type,
    context_window = coalesce(ai_gateway_models.context_window, excluded.context_window),
    max_tokens = coalesce(ai_gateway_models.max_tokens, excluded.max_tokens),
    input_price_per_token = excluded.input_price_per_token,
    output_price_per_token = excluded.output_price_per_token,
    cache_read_price_per_token = excluded.cache_read_price_per_token,
    web_search_price = excluded.web_search_price,
    search_price = excluded.search_price
where not ai_gateway_models.is_enabled
   or ai_gateway_models.context_window is null
   or ai_gateway_models.max_tokens is null
   or (ai_gateway_models.type, ai_gateway_models.input_price_per_token,
       ai_gateway_models.output_price_per_token, ai_gateway_models.cache_read_price_per_token,
       ai_gateway_models.web_search_price, ai_gateway_models.search_price)
      is distinct from
      (excluded.type, excluded.input_price_per_token,
       excluded.output_price_per_token, excluded.cache_read_price_per_token,
       excluded.web_search_price, excluded.search_price);

update private.ai_studio_global_settings
set preferred_model = 'google/gemini-3.5-flash-lite',
    -- An empty allowlist covers all enabled models.
    default_models = case
      when cardinality(default_models) = 0 then default_models
      when 'google/gemini-3.5-flash-lite' = any(default_models) then default_models
      else array_append(default_models, 'google/gemini-3.5-flash-lite')
    end,
    updated_at = now()
where singleton
  and (
    preferred_model is distinct from 'google/gemini-3.5-flash-lite'
    or (cardinality(default_models) > 0
      and not ('google/gemini-3.5-flash-lite' = any(default_models)))
  );

update public.ai_credit_plan_allocations
set default_language_model = 'google/gemini-3.5-flash-lite',
    allowed_models = case
      when cardinality(allowed_models) = 0 then allowed_models
      when 'google/gemini-3.5-flash-lite' = any(allowed_models) then allowed_models
      else array_append(allowed_models, 'google/gemini-3.5-flash-lite')
    end,
    updated_at = now()
where default_language_model is distinct from 'google/gemini-3.5-flash-lite'
   or (cardinality(allowed_models) > 0
     and not ('google/gemini-3.5-flash-lite' = any(allowed_models)));
