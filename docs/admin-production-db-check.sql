-- Read only. Run on the production database before seeding the rules baseline.
BEGIN READ ONLY;

-- 1. Expect 4 rows, all in the same batch.
SELECT migration, batch FROM migrations WHERE migration LIKE '2026\_12\_03%' ORDER BY migration;

-- 2. Expect neutral 0, pve-0.1 120, pve-0.2 120.
SELECT version, row_count FROM type_chart_versions ORDER BY version;

-- 3. Expect roles 3, permissions 9, grants 15, admins 0, rulesets 0, active_pointer 0.
--    (rulesets 1 and active_pointer 1 mean the baseline is already seeded.)
SELECT (SELECT count(*) FROM admin_roles) AS roles,
       (SELECT count(*) FROM admin_permissions) AS permissions,
       (SELECT count(*) FROM admin_permission_role) AS grants,
       (SELECT count(*) FROM admin_users) AS admins,
       (SELECT count(*) FROM game_rulesets) AS rulesets,
       (SELECT count(*) FROM game_ruleset_active) AS active_pointer;

-- 4. Expect 6 triggers.
SELECT tgname FROM pg_trigger
WHERE NOT tgisinternal AND (tgname LIKE 'type\_%' OR tgname LIKE 'game\_ruleset%')
ORDER BY tgname;

-- 5. Expect 0 and 0.
SELECT (SELECT count(*) FROM pve_battles WHERE status = 'active' AND type_chart_version IS NULL) AS pve_unpinned,
       (SELECT count(*) FROM pvp_battles WHERE status = 'active' AND type_chart_version IS NULL) AS pvp_unpinned;

-- 6. Application role privileges: replace APP_ROLE with the user name of the application
--    connection (not the migrator). Every column must be true.
SELECT t AS table_name,
       has_table_privilege('APP_ROLE', t, 'SELECT') AS can_select,
       has_table_privilege('APP_ROLE', t, 'INSERT') AS can_insert,
       has_table_privilege('APP_ROLE', t, 'UPDATE') AS can_update,
       has_sequence_privilege('APP_ROLE', pg_get_serial_sequence(t, 'id'), 'USAGE') AS can_use_id
FROM unnest(ARRAY['admin_users', 'admin_audit_logs', 'admin_mfa_recovery_codes', 'game_rulesets', 'type_chart_versions']) AS t;

COMMIT;
