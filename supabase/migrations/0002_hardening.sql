-- ============================================================================
-- Doodlepad Cloud Boards Hardening Migration
-- Migration: 0002_hardening.sql
--
-- Idempotent where practical. Run in the Supabase SQL Editor AFTER 0001.
--
-- Changes:
--  a. Make boards.created_by and boards.workspace_id immutable after INSERT.
--  b. Create schema "private" (not exposed via PostgREST API) and move all
--     SECURITY DEFINER helper and trigger functions out of public into private.
--     Keep public.cloud_limits() untouched. Do NOT touch public.rls_auto_enable().
--  c. Harden grants:
--     - Revoke ALL on all 5 public tables from anon.
--     - Revoke TRUNCATE, REFERENCES, TRIGGER from authenticated; keep only the
--       DML privileges required by each table's RLS policies.
--     - Grant USAGE on private to authenticated; revoke ALL on moved functions
--       from PUBLIC and anon; grant EXECUTE to authenticated ONLY on the 5
--       RLS policy helper functions. Trigger-only functions have no EXECUTE
--       for anon or authenticated (owner only).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- a. Enforce immutability of boards.created_by and boards.workspace_id
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_board_before_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Board creator (created_by) cannot be changed after creation.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
    RAISE EXCEPTION 'Board workspace (workspace_id) cannot be changed after creation.'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- b. Create private schema and move SECURITY DEFINER helper & trigger functions
--    (Postgres policies and triggers reference functions by OID, so moving
--    them preserves existing policy/trigger bindings automatically.)
-- ----------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS private;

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
    IF to_regprocedure('public.' || fn_sig) IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION public.%s SET SCHEMA private;', fn_sig);
    END IF;
  END LOOP;
END;
$$;

-- Note: public.handle_board_before_update() is not SECURITY DEFINER; left in public.
-- Note: public.cloud_limits() is intentionally kept in public as-is.
-- Note: public.rls_auto_enable() is NOT ours (not in 0001) and is untouched.

-- Update SQL bodies that previously called public.workspace_role(...) directly
CREATE OR REPLACE FUNCTION private.can_edit_workspace(ws uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    private.workspace_role(ws) IN ('owner'::public.workspace_role, 'editor'::public.workspace_role),
    false
  );
$$;

CREATE OR REPLACE FUNCTION private.can_delete_board(target_board_id uuid)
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
        OR private.workspace_role(b.workspace_id) = 'owner'::public.workspace_role
      )
  );
$$;

-- ----------------------------------------------------------------------------
-- c. Schema & function privileges
-- ----------------------------------------------------------------------------

REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon;
GRANT USAGE ON SCHEMA private TO authenticated;

-- Revoke EXECUTE from PUBLIC and anon on ALL moved private functions
REVOKE ALL ON FUNCTION private.board_workspace_id(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.can_delete_board(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.can_edit_workspace(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.is_workspace_member(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.workspace_role(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.enforce_board_file_limits() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.enforce_board_limits() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Grant EXECUTE to authenticated ONLY on helpers used inside RLS policies
GRANT EXECUTE ON FUNCTION private.board_workspace_id(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_delete_board(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_edit_workspace(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_workspace_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.workspace_role(uuid) TO authenticated;

-- Trigger-only functions (handle_new_user, enforce_board_limits,
-- enforce_board_file_limits) intentionally grant EXECUTE to no one except owner.

-- ----------------------------------------------------------------------------
-- d. Table grants (defense-in-depth alongside RLS)
-- ----------------------------------------------------------------------------

-- anon has no access to any table
REVOKE ALL ON TABLE
  public.profiles,
  public.workspaces,
  public.workspace_members,
  public.boards,
  public.board_files
FROM anon;

-- authenticated: remove TRUNCATE, REFERENCES, TRIGGER and any unused DML
REVOKE ALL ON TABLE
  public.profiles,
  public.workspaces,
  public.workspace_members,
  public.boards,
  public.board_files
FROM authenticated;

GRANT SELECT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT SELECT, UPDATE, DELETE ON TABLE public.workspaces TO authenticated;
GRANT SELECT ON TABLE public.workspace_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.boards TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.board_files TO authenticated;
