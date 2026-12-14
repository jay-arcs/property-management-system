-- Undo 016. Removes the deposit records table, its rules and the deposit view.
-- WARNING: every recorded deposit movement is deleted with the table. Take a backup first.
-- The deposit amount written on each lease (leases.deposit) is not touched.
DROP VIEW IF EXISTS v_deposit_balances;
DROP TABLE IF EXISTS deposit_transactions;
DROP FUNCTION IF EXISTS check_deposit_txn();
DROP FUNCTION IF EXISTS protect_deposit_txn();
DROP FUNCTION IF EXISTS deposit_totals(BIGINT);
