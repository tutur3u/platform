-- A task that moves to a list on another board takes a fresh display number
-- from the destination board. Keeping the source board's number would collide
-- with the destination's unique (board_id, display_number) index for live tasks.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Hold off concurrent task writes while the trigger is replaced and the board
-- counters are repaired, so no write on the replaced trigger lands between the
-- repair's snapshot and the commit.
LOCK TABLE public.tasks IN SHARE ROW EXCLUSIVE MODE;

-- tuturuuu: reviewed(dynamic-sql-review): EXECUTEs a fixed catalog function definition with one literal substitution checked for exactly one match.
DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef(
    'public.assign_task_display_number()'::regprocedure
  );
  board_assignment constant text := 'NEW.board_id := v_board_id;';
BEGIN
  IF cardinality(string_to_array(definition, board_assignment)) IS DISTINCT FROM 2
     OR strpos(definition, 'NEW.display_number := NULL;') > 0 THEN
    RAISE EXCEPTION 'TASK_DISPLAY_NUMBER_TRIGGER_DRIFT';
  END IF;

  definition := replace(definition, board_assignment, $assignment$NEW.board_id := v_board_id;

  -- Cross-board moves drop the source board's number so the fill below
  -- assigns the next number from the destination board.
  IF TG_OP = 'UPDATE' AND NEW.board_id IS DISTINCT FROM OLD.board_id THEN
    NEW.display_number := NULL;
  END IF;$assignment$);

  EXECUTE definition;
END;
$migration$;

-- Tasks moved across boards without renumbering can hold numbers at or above
-- their board's counter, so the next number the counter hands out could
-- collide. Trashed tasks count too: a restore keeps its display number. The
-- repair advances each such counter past its board's highest display number,
-- only ever upward, and leaves task numbers as they are, so a second run
-- changes nothing. It returns the number of boards it advanced.
CREATE FUNCTION private.repair_task_board_counters()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_advanced integer;
BEGIN
  UPDATE public.workspace_boards AS boards
  SET next_task_number = numbered.max_display_number + 1
  FROM (
    SELECT tasks.board_id, max(tasks.display_number) AS max_display_number
    FROM public.tasks
    WHERE tasks.board_id IS NOT NULL
      AND tasks.display_number IS NOT NULL
    GROUP BY tasks.board_id
  ) AS numbered
  WHERE boards.id = numbered.board_id
    AND boards.next_task_number <= numbered.max_display_number;

  GET DIAGNOSTICS v_advanced = ROW_COUNT;
  RETURN v_advanced;
END;
$$;

-- tuturuuu: no-grant (internal)
REVOKE ALL ON FUNCTION private.repair_task_board_counters()
  FROM PUBLIC, anon, authenticated, service_role;

SELECT private.repair_task_board_counters();

COMMIT;
