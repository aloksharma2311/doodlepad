-- ============================================================================
-- Doodlepad Cloud Boards Hardening ROLLBACK
-- Migration: 0002_hardening_rollback.sql
--
-- Reverts 0002_hardening.sql back to the 0001_cloud_boards.sql state.
-- Run only if you need to undo 0002_hardening.sql.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Restore original handle_board_before_update() (no immutability checks)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_board_before_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Move SECURITY DEFINER functions back from private to public
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  fn_sig text;
  moved_funcs text[] := ARRAY[
    'board_workspace_id(uuid)',
    'can_delete_board(uuid)',
    'can_edit_workspace(uuid)',
    'enforce_board_file_limits()',
    'enforce_board_limits()',
    'handle_new_user()',
    'is_workspace_member(uuid)',
    'workspace_role(uuid)'
  ];
BEGIN
  FOREACH fn_sig IN ARRAY moved_funcs LOOP
    IF to_regprocedure('private.' || fn_sig) IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION private.%s SET SCHEMA public;', fn_sig);
    END IF;
  END LOOP;
END;
$$;

-- Restore SQL bodies calling public.workspace_role(...) directly
CREATE OR REPLACE FUNCTION public.can_edit_workspace(ws uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    public.workspace_role(ws) IN ('owner'::public.workspace_role, 'editor'::public.workspace_role),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.can_delete_board(target_board_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.boards b
    WHERE b.id = target_board_id
      AND (
        b.created_by = auth.uid()
        OR public.workspace_role(b.workspace_id) = 'owner'::public.workspace_role
      )
  );
$$;

-- ----------------------------------------------------------------------------
-- 3. Restore default EXECUTE grants on public functions
-- ----------------------------------------------------------------------------

GRANT EXECUTE ON FUNCTION public.board_workspace_id(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_delete_board(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_edit_workspace(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_board_file_limits() TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_board_limits() TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_workspace_member(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_role(uuid) TO PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Restore broad table grants for anon and authenticated (Supabase defaults)
-- ----------------------------------------------------------------------------

GRANT ALL ON TABLE
  public.profiles,
  public.workspaces,
  public.workspace_members,
  public.boards,
  public.board_files
TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. Remove private schema if now empty
-- ----------------------------------------------------------------------------

DROP SCHEMA IF EXISTS private;
