-- Schema overview (read-only)
--
-- Lists what already exists in the database: tables with their columns, keys,
-- row-level security and policies, triggers, custom types, functions, and
-- storage buckets with their policies. Run it in the Supabase SQL editor
-- before adding SQL, so nothing is created twice or overwritten.
--
-- It only reads system catalogs. It returns one row with one JSON value;
-- copy that value to share it. No table data is included, only structure
-- and an approximate row count per table.

select jsonb_pretty(jsonb_build_object(

    'tables', (
        select jsonb_agg(jsonb_build_object(
            'table', c.relname,
            'rls_enabled', c.relrowsecurity,
            'approx_rows', greatest(c.reltuples, 0)::bigint,
            'columns', (
                select jsonb_agg(jsonb_build_object(
                    'name', a.attname,
                    'type', format_type(a.atttypid, a.atttypmod),
                    'not_null', a.attnotnull,
                    'default', pg_get_expr(d.adbin, d.adrelid)
                ) order by a.attnum)
                from pg_attribute a
                left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
                where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
            ),
            'constraints', (
                select jsonb_agg(jsonb_build_object(
                    'name', k.conname,
                    'definition', pg_get_constraintdef(k.oid)
                ) order by k.conname)
                from pg_constraint k
                where k.conrelid = c.oid
            ),
            'indexes', (
                select jsonb_agg(pg_get_indexdef(i.indexrelid) order by i.indexrelid)
                from pg_index i
                where i.indrelid = c.oid
            ),
            'policies', (
                select jsonb_agg(jsonb_build_object(
                    'name', p.policyname,
                    'command', p.cmd,
                    'roles', p.roles::text[],
                    'using', p.qual,
                    'with_check', p.with_check
                ) order by p.policyname)
                from pg_policies p
                where p.schemaname = 'public' and p.tablename = c.relname
            ),
            'triggers', (
                select jsonb_agg(pg_get_triggerdef(t.oid) order by t.tgname)
                from pg_trigger t
                where t.tgrelid = c.oid and not t.tgisinternal
            )
        ) order by c.relname)
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p')
    ),

    'views', (
        select jsonb_agg(c.relname order by c.relname)
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('v', 'm')
    ),

    'custom_types', (
        select jsonb_agg(jsonb_build_object(
            'name', t.typname,
            'values', (select jsonb_agg(e.enumlabel order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid)
        ) order by t.typname)
        from pg_type t
        join pg_namespace n on n.oid = t.typnamespace
        where n.nspname = 'public' and t.typtype = 'e'
    ),

    -- Functions written for this project (not ones that come with extensions).
    'functions', (
        select jsonb_agg(jsonb_build_object(
            'name', p.proname,
            'arguments', pg_get_function_identity_arguments(p.oid),
            'returns', pg_get_function_result(p.oid),
            'security_definer', p.prosecdef,
            'definition', pg_get_functiondef(p.oid)
        ) order by p.proname)
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.prokind in ('f', 'p')
          and not exists (
              select 1 from pg_depend dep
              where dep.classid = 'pg_proc'::regclass and dep.objid = p.oid and dep.deptype = 'e'
          )
    ),

    -- Triggers on sign-up (e.g. the one that creates a profile for each new user).
    'auth_user_triggers', (
        select jsonb_agg(pg_get_triggerdef(t.oid) order by t.tgname)
        from pg_trigger t
        where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal
    ),

    'storage_buckets', (
        select jsonb_agg(jsonb_build_object(
            'id', b.id,
            'public', b.public,
            'file_size_limit', b.file_size_limit,
            'allowed_mime_types', b.allowed_mime_types
        ) order by b.id)
        from storage.buckets b
    ),

    'storage_policies', (
        select jsonb_agg(jsonb_build_object(
            'table', p.tablename,
            'name', p.policyname,
            'command', p.cmd,
            'roles', p.roles::text[],
            'using', p.qual,
            'with_check', p.with_check
        ) order by p.tablename, p.policyname)
        from pg_policies p
        where p.schemaname = 'storage'
    )

)) as schema_overview;
