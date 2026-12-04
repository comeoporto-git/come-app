-- Close Supabase security-advisor ERRORs: the *_computed views and
-- transactions_with_sale were SECURITY DEFINER (owner rights, RLS ignored) and
-- granted ALL to anon/authenticated, so anyone holding the project's anon key
-- could read and write transactions, team, clients, suppliers and sales
-- through PostgREST.
--
-- The app never uses anon/authenticated: src/lib/notion.ts uses service_role
-- and src/lib/db.ts connects as the owner, both of which keep access.

ALTER VIEW public.transactions_with_sale SET (security_invoker = true);
ALTER VIEW public.team_computed          SET (security_invoker = true);
ALTER VIEW public.fornecedores_computed  SET (security_invoker = true);
ALTER VIEW public.clients_computed       SET (security_invoker = true);
ALTER VIEW public.sales_computed         SET (security_invoker = true);

REVOKE ALL ON public.transactions_with_sale FROM anon, authenticated;
REVOKE ALL ON public.team_computed          FROM anon, authenticated;
REVOKE ALL ON public.fornecedores_computed  FROM anon, authenticated;
REVOKE ALL ON public.clients_computed       FROM anon, authenticated;
REVOKE ALL ON public.sales_computed         FROM anon, authenticated;

-- SECURITY DEFINER functions callable via /rest/v1/rpc by anyone. Two are
-- trigger functions (EXECUTE is only checked when a trigger is created, not
-- when it fires), the third is only called from inside the database.
REVOKE EXECUTE ON FUNCTION public.copy_service_tasks_to_sale(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.log_activity()                        FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sales_copy_service_tasks()            FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.copy_service_tasks_to_sale(uuid, uuid) TO service_role;
GRANT  EXECUTE ON FUNCTION public.log_activity()                        TO service_role;
GRANT  EXECUTE ON FUNCTION public.sales_copy_service_tasks()            TO service_role;
