-- ============================================================================
-- Doodlepad Cloud Boards Schema & Policies
-- Migration: 0001_cloud_boards.sql
--
-- Run this script in the Supabase SQL Editor. It is idempotent where
-- practical so it can be safely re-run during development.
--
-- Design notes:
-- - All tables have Row Level Security (RLS) enabled.
-- - SECURITY DEFINER helpers set search_path = '' and qualify every object.
-- - Workspace membership policies call helpers to avoid infinite recursion.
-- - Limits are centralized in public.cloud_limits() for easy tuning.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Centralized limits (edit values here to tune quotas)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cloud_limits()
RETURNS TABLE (
  max_boards_per_workspace int,
  max_scene_bytes int,
  min_title_length int,
  max_title_length int,
  max_files_per_board int,
  max_file_bytes int,
  max_workspace_file_bytes bigint
)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT
    30::int         AS max_boards_per_workspace,
    1500000::int    AS max_scene_bytes,
    1::int          AS min_title_length,
    120::int        AS max_title_length,
    20::int         AS max_files_per_board,
    1048576::int    AS max_file_bytes,
    20971520::bigint AS max_workspace_file_bytes;
$$;

-- ----------------------------------------------------------------------------
-- 1. Types
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'workspace_role' AND n.nspname = 'public'
  ) THEN
    CREATE TYPE public.workspace_role AS ENUM ('owner', 'editor', 'viewer');
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Tables
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  is_personal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.workspace_members (
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.workspace_role NOT NULL DEFAULT 'viewer',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.boards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'Untitled',
  scene jsonb NOT NULL DEFAULT '{"type":"excalidraw","version":2,"elements":[],"appState":{}}'::jsonb,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.board_files (
  board_id uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  file_id text NOT NULL,
  storage_path text NOT NULL,
  mime_type text NOT NULL,
  size_bytes int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, file_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS boards_workspace_updated_idx
  ON public.boards (workspace_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS workspace_members_user_idx
  ON public.workspace_members (user_id);

-- ----------------------------------------------------------------------------
-- 3. Helper functions (SECURITY DEFINER, search_path = '')
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_workspace_member(ws uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    WHERE wm.workspace_id = ws
      AND wm.user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.workspace_role(ws uuid)
RETURNS public.workspace_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT wm.role
  FROM public.workspace_members wm
  WHERE wm.workspace_id = ws
    AND wm.user_id = auth.uid()
  LIMIT 1;
$$;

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

-- Helper for board_files / storage policies to look up a board's workspace_id
-- and creator without triggering recursion.
CREATE OR REPLACE FUNCTION public.board_workspace_id(target_board_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.workspace_id
  FROM public.boards b
  WHERE b.id = target_board_id
  LIMIT 1;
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
-- 4. Triggers: user signup, updated_at, board version, and quota enforcement
-- ----------------------------------------------------------------------------

-- Create profile + personal workspace + owner membership on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  new_ws_id uuid;
  user_display_name text;
  user_avatar_url text;
BEGIN
  user_display_name := COALESCE(
    NEW.raw_user_meta_data ->> 'full_name',
    NEW.raw_user_meta_data ->> 'name',
    NEW.raw_user_meta_data ->> 'user_name',
    split_part(COALESCE(NEW.email, ''), '@', 1)
  );
  user_avatar_url := COALESCE(
    NEW.raw_user_meta_data ->> 'avatar_url',
    NEW.raw_user_meta_data ->> 'picture'
  );

  INSERT INTO public.profiles (id, display_name, avatar_url)
  VALUES (NEW.id, user_display_name, user_avatar_url)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.workspaces (name, owner_id, is_personal)
  VALUES ('Personal', NEW.id, true)
  RETURNING id INTO new_ws_id;

  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (new_ws_id, NEW.id, 'owner'::public.workspace_role)
  ON CONFLICT (workspace_id, user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- Set updated_at and bump version on board updates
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

DROP TRIGGER IF EXISTS trg_boards_before_update ON public.boards;
CREATE TRIGGER trg_boards_before_update
  BEFORE UPDATE ON public.boards
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_board_before_update();

-- Enforce board limits (title length, scene size, max boards per workspace)
CREATE OR REPLACE FUNCTION public.enforce_board_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  lim record;
  trimmed_len int;
  scene_bytes int;
  board_count int;
BEGIN
  SELECT * INTO lim FROM public.cloud_limits();

  trimmed_len := char_length(btrim(COALESCE(NEW.title, '')));
  IF trimmed_len < lim.min_title_length OR trimmed_len > lim.max_title_length THEN
    RAISE EXCEPTION 'Board title must be between % and % characters.',
      lim.min_title_length, lim.max_title_length
      USING ERRCODE = 'check_violation';
  END IF;

  scene_bytes := octet_length(NEW.scene::text);
  IF scene_bytes > lim.max_scene_bytes THEN
    RAISE EXCEPTION 'Board scene exceeds maximum allowed size of % bytes (got % bytes).',
      lim.max_scene_bytes, scene_bytes
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT count(*)::int INTO board_count
    FROM public.boards b
    WHERE b.workspace_id = NEW.workspace_id;

    IF board_count >= lim.max_boards_per_workspace THEN
      RAISE EXCEPTION 'Workspace has reached the maximum limit of % boards.',
        lim.max_boards_per_workspace
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_boards_enforce_limits ON public.boards;
CREATE TRIGGER trg_boards_enforce_limits
  BEFORE INSERT OR UPDATE ON public.boards
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_board_limits();

-- Enforce file limits (per-file bytes, max files per board, total workspace bytes)
CREATE OR REPLACE FUNCTION public.enforce_board_file_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  lim record;
  ws_id uuid;
  file_count int;
  ws_total_bytes bigint;
BEGIN
  SELECT * INTO lim FROM public.cloud_limits();

  IF NEW.size_bytes <= 0 OR NEW.size_bytes > lim.max_file_bytes THEN
    RAISE EXCEPTION 'File size must be between 1 and % bytes (got % bytes).',
      lim.max_file_bytes, NEW.size_bytes
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.mime_type NOT IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif') THEN
    RAISE EXCEPTION 'Unsupported file type: %. Allowed types: image/png, image/jpeg, image/webp, image/gif.',
      NEW.mime_type
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT b.workspace_id INTO ws_id
  FROM public.boards b
  WHERE b.id = NEW.board_id;

  IF ws_id IS NULL THEN
    RAISE EXCEPTION 'Target board does not exist.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT count(*)::int INTO file_count
    FROM public.board_files bf
    WHERE bf.board_id = NEW.board_id;

    IF file_count >= lim.max_files_per_board THEN
      RAISE EXCEPTION 'Board has reached the maximum limit of % image files.',
        lim.max_files_per_board
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT COALESCE(sum(bf.size_bytes), 0)::bigint INTO ws_total_bytes
  FROM public.board_files bf
  JOIN public.boards b ON b.id = bf.board_id
  WHERE b.workspace_id = ws_id
    AND NOT (bf.board_id = NEW.board_id AND bf.file_id = NEW.file_id);

  IF (ws_total_bytes + NEW.size_bytes) > lim.max_workspace_file_bytes THEN
    RAISE EXCEPTION 'Workspace has reached the maximum storage limit of % bytes.',
      lim.max_workspace_file_bytes
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_board_files_enforce_limits ON public.board_files;
CREATE TRIGGER trg_board_files_enforce_limits
  BEFORE INSERT OR UPDATE ON public.board_files
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_board_file_limits();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (RLS)
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_files ENABLE ROW LEVEL SECURITY;

-- profiles: select and update own row only
DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
CREATE POLICY profiles_select_own
  ON public.profiles FOR SELECT
  USING (id = auth.uid());

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own
  ON public.profiles FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- workspaces: select if member; update/delete only owner and never is_personal; no insert
DROP POLICY IF EXISTS workspaces_select_member ON public.workspaces;
CREATE POLICY workspaces_select_member
  ON public.workspaces FOR SELECT
  USING (public.is_workspace_member(id));

DROP POLICY IF EXISTS workspaces_update_owner ON public.workspaces;
CREATE POLICY workspaces_update_owner
  ON public.workspaces FOR UPDATE
  USING (
    public.workspace_role(id) = 'owner'::public.workspace_role
    AND is_personal = false
  )
  WITH CHECK (
    public.workspace_role(id) = 'owner'::public.workspace_role
    AND is_personal = false
  );

DROP POLICY IF EXISTS workspaces_delete_owner ON public.workspaces;
CREATE POLICY workspaces_delete_owner
  ON public.workspaces FOR DELETE
  USING (
    public.workspace_role(id) = 'owner'::public.workspace_role
    AND is_personal = false
  );

-- workspace_members: select rows of workspaces the user belongs to; no write policies yet
DROP POLICY IF EXISTS workspace_members_select_member ON public.workspace_members;
CREATE POLICY workspace_members_select_member
  ON public.workspace_members FOR SELECT
  USING (public.is_workspace_member(workspace_id));

-- boards: select if member; insert if can_edit and created_by = auth.uid();
--         update if can_edit; delete if owner or created_by = auth.uid()
DROP POLICY IF EXISTS boards_select_member ON public.boards;
CREATE POLICY boards_select_member
  ON public.boards FOR SELECT
  USING (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS boards_insert_editor ON public.boards;
CREATE POLICY boards_insert_editor
  ON public.boards FOR INSERT
  WITH CHECK (
    public.can_edit_workspace(workspace_id)
    AND created_by = auth.uid()
  );

DROP POLICY IF EXISTS boards_update_editor ON public.boards;
CREATE POLICY boards_update_editor
  ON public.boards FOR UPDATE
  USING (public.can_edit_workspace(workspace_id))
  WITH CHECK (public.can_edit_workspace(workspace_id));

DROP POLICY IF EXISTS boards_delete_owner_or_creator ON public.boards;
CREATE POLICY boards_delete_owner_or_creator
  ON public.boards FOR DELETE
  USING (
    created_by = auth.uid()
    OR public.workspace_role(workspace_id) = 'owner'::public.workspace_role
  );

-- board_files: same rules as boards, via board's workspace
DROP POLICY IF EXISTS board_files_select_member ON public.board_files;
CREATE POLICY board_files_select_member
  ON public.board_files FOR SELECT
  USING (public.is_workspace_member(public.board_workspace_id(board_id)));

DROP POLICY IF EXISTS board_files_insert_editor ON public.board_files;
CREATE POLICY board_files_insert_editor
  ON public.board_files FOR INSERT
  WITH CHECK (
    public.can_edit_workspace(public.board_workspace_id(board_id))
  );

DROP POLICY IF EXISTS board_files_update_editor ON public.board_files;
CREATE POLICY board_files_update_editor
  ON public.board_files FOR UPDATE
  USING (public.can_edit_workspace(public.board_workspace_id(board_id)))
  WITH CHECK (public.can_edit_workspace(public.board_workspace_id(board_id)));

DROP POLICY IF EXISTS board_files_delete_owner_or_creator ON public.board_files;
CREATE POLICY board_files_delete_owner_or_creator
  ON public.board_files FOR DELETE
  USING (public.can_delete_board(board_id));

-- ----------------------------------------------------------------------------
-- 6. Storage bucket and policies (private bucket: board-files)
--    Path convention: <workspace_id>/<board_id>/<file_id>
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'board-files',
  'board-files',
  false,
  1048576,
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS board_files_storage_select ON storage.objects;
CREATE POLICY board_files_storage_select
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'board-files'
    AND public.is_workspace_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS board_files_storage_insert ON storage.objects;
CREATE POLICY board_files_storage_insert
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'board-files'
    AND public.can_edit_workspace(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS board_files_storage_update ON storage.objects;
CREATE POLICY board_files_storage_update
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'board-files'
    AND public.can_edit_workspace(((storage.foldername(name))[1])::uuid)
  )
  WITH CHECK (
    bucket_id = 'board-files'
    AND public.can_edit_workspace(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS board_files_storage_delete ON storage.objects;
CREATE POLICY board_files_storage_delete
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'board-files'
    AND public.can_edit_workspace(((storage.foldername(name))[1])::uuid)
  );
