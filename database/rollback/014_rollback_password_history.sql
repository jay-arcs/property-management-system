-- Undo 014. Drops only the password_history table (users and their current passwords are not touched).
-- After this, earlier passwords can be reused again.
DROP TABLE IF EXISTS password_history;
