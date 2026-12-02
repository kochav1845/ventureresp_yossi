-- AI Assistant chat history.
--
-- What changes: a new table, ai_chat_messages, that keeps each user's own
-- conversation with the AI Assistant (their questions, the replies, any report
-- or change request attached, and whether a proposed ticket action was approved).
--
-- What users will see: the AI Assistant bubble now reopens with the user's recent
-- conversation, including yesterday's, and "Show earlier messages" at the top
-- loads older ones, so they can scroll up and pick up where they left off.
--
-- Security: every row belongs to one user in one organization. RLS lets a user
-- see and change ONLY their own rows in their current organization; nobody
-- (not even an admin) can read another user's chat. No existing data is touched.

CREATE TABLE IF NOT EXISTS public.ai_chat_messages (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL DEFAULT public.get_user_org_id(),
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL DEFAULT '',
  -- report / pending action / action outcome / change request reference
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_chat_messages_user_org_created_idx
  ON public.ai_chat_messages (user_id, organization_id, created_at DESC, id DESC);

ALTER TABLE public.ai_chat_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_chat_messages_select_own ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_select_own ON public.ai_chat_messages
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND organization_id = public.get_user_org_id());

DROP POLICY IF EXISTS ai_chat_messages_insert_own ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_insert_own ON public.ai_chat_messages
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND organization_id = public.get_user_org_id());

DROP POLICY IF EXISTS ai_chat_messages_update_own ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_update_own ON public.ai_chat_messages
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND organization_id = public.get_user_org_id())
  WITH CHECK (user_id = auth.uid() AND organization_id = public.get_user_org_id());

DROP POLICY IF EXISTS ai_chat_messages_delete_own ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_delete_own ON public.ai_chat_messages
  FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND organization_id = public.get_user_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_chat_messages TO authenticated;

NOTIFY pgrst, 'reload schema';
