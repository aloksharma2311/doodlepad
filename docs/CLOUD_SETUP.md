# Cloud Boards Setup (Supabase)

Cloud-saved boards in Doodlepad are completely optional. When `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` is empty, all cloud UI and Supabase code remain disabled and the app runs strictly local-first.

## Security Note

- **Anon key (`VITE_SUPABASE_ANON_KEY`)**: Public by design. It is compiled into client-side JavaScript and protected by PostgreSQL Row Level Security (RLS) and Storage policies.
- **Service-role key**: **NEVER** put a Supabase `service_role` or secret key in any `VITE_*` variable, `.env*` file, or repository commit.

## 1. Create a Supabase Project

1. Go to the Supabase dashboard and create a new project.
2. Copy your **Project URL** (`VITE_SUPABASE_URL`) and **anon public key** (`VITE_SUPABASE_ANON_KEY`) from **Project Settings -> API**.

## 2. Run the Database Migration

1. Open **SQL Editor** in your Supabase dashboard.
2. Paste the full contents of [supabase/migrations/0001_cloud_boards.sql](../supabase/migrations/0001_cloud_boards.sql).
3. Click **Run**.

This creates:
- Enum `public.workspace_role` (`owner`, `editor`, `viewer`)
- Tables with RLS enabled: `profiles`, `workspaces`, `workspace_members`, `boards`, `board_files`
- Helper functions (`is_workspace_member`, `workspace_role`, `can_edit_workspace`) with `SECURITY DEFINER` and `search_path = ''`
- Triggers for new user signup (creates profile + personal `"Personal"` workspace), `updated_at` / board `version` increment, and quota enforcement
- Private Storage bucket `board-files` with path-based RLS policies

## 3. Configure Authentication Providers & Redirect URLs

Doodlepad uses PKCE OAuth with **Google** and **GitHub** only.

1. Go to **Authentication -> Providers** and enable **Google** and/or **GitHub** with your OAuth app credentials.
2. Go to **Authentication -> URL Configuration**:
   - Set **Site URL** to your production origin (e.g. `https://your-domain.example`).
   - Add **Redirect URLs**:
     - `http://localhost:3000` (local dev server)
     - Your production origin (e.g. `https://your-domain.example`)

## 4. Configure Environment Variables

### Local Development

Vite in this repository sets `envDir: "../"` (in `excalidraw-app/vite.config.mts`), so it reads env files from the **repository root**:

Create `<repo-root>/.env.local` (git-ignored):

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
```

### Cloudflare Workers Builds

In your Cloudflare dashboard under **Settings -> Builds -> Build variables**:

- `VITE_SUPABASE_URL` = `https://YOUR_PROJECT_REF.supabase.co`
- `VITE_SUPABASE_ANON_KEY` = `YOUR_SUPABASE_ANON_KEY`

Rebuild and deploy after changing either variable because `VITE_*` values are embedded at build time.

## 5. Limits (Enforced in Both Client & Database)

All database quotas live in one place: `public.cloud_limits()` in `supabase/migrations/0001_cloud_boards.sql`.

| Limit | Value |
| --- | --- |
| Max boards per workspace | `30` |
| Max scene size | `1,500,000` bytes (`octet_length(scene::text)`) |
| Board title length | `1` to `120` characters |
| Max image files per board | `20` |
| Max single image file size | `1,048,576` bytes (`1 MiB`) |
| Max total image bytes per workspace | `20,971,520` bytes (`20 MiB`) |
| Allowed image MIME types | `image/png`, `image/jpeg`, `image/webp`, `image/gif` (no SVG) |
