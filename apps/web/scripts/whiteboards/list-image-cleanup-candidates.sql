-- Supply ws_id and board_id as psql variables. Run with read-only access.
-- An upload can still be in flight. Recheck candidates before any manual cleanup.
WITH board AS (
  SELECT CASE jsonb_typeof(snapshot)
           WHEN 'string' THEN (snapshot #>> '{}')::jsonb
           ELSE snapshot
         END AS scene,
         ws_id::text || '/whiteboards/' || id::text || '/' AS prefix
  FROM public.workspace_whiteboards
  WHERE ws_id = :'ws_id'::uuid AND id = :'board_id'::uuid
)
SELECT object.name
FROM board
JOIN storage.objects AS object ON object.bucket_id = 'workspaces'
  AND starts_with(object.name, board.prefix)
WHERE (board.scene IS NULL OR board.scene = 'null'::jsonb
       OR jsonb_typeof(board.scene->'elements') = 'array')
  AND NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(board.scene->'elements') AS element
    WHERE element->>'type' = 'image'
      AND element->'isDeleted' IS DISTINCT FROM 'true'::jsonb
      AND element->>'fileId' = object.name
  )
ORDER BY object.name;
