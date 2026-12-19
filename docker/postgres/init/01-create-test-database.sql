-- Runs once when the PostgreSQL data volume is first initialized.
-- Creates the dedicated database used by `npm run test:integration`.
SELECT format('CREATE DATABASE college_code_hub_test OWNER %I', current_user)
WHERE NOT EXISTS (
    SELECT FROM pg_database WHERE datname = 'college_code_hub_test'
)\gexec
