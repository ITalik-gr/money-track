-- §CASH-BAL: a hand-entered operation now moves the balance of the manual account it lands on.
-- This migration settles the cash accounts written BEFORE that rule, when every cash entry left
-- the balance at whatever it was (usually the 0 it was created with) — so cash income counted in
-- Statistics while the cushion, own funds and runway never saw it.
--
-- Only a cash account still at 0 gets its balance from its rows: 0 is what `ensureCashAccount`
-- created it with and nobody can have typed it deliberately while holding entries. An account
-- whose balance the user has typed keeps it — a typed balance is the user's statement of fact.
UPDATE accounts
   SET balance = (SELECT COALESCE(SUM(t.amount), 0) FROM transactions t WHERE t.account_id = accounts.id)
 WHERE type = 'cash' AND is_manual = 1 AND COALESCE(balance, 0) = 0;

-- The auto-created cash account was inserted without a provider and took the column default
-- 'mono' (migration 0042), which grouped it under monobank on the Accounts page.
UPDATE accounts SET provider = 'manual' WHERE type = 'cash' AND is_manual = 1 AND provider = 'mono';
UPDATE accounts SET role = 'liquid' WHERE type = 'cash' AND role IS NULL;
