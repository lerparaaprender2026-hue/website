INSERT OR IGNORE INTO library_settings (key, value) VALUES
  ('loan_duration_days', '30'),
  ('loan_fine_daily_cents', '100');

CREATE TABLE IF NOT EXISTS loan_requests (
  id TEXT PRIMARY KEY NOT NULL,
  book_id TEXT NOT NULL,
  book_title TEXT NOT NULL,
  user_id TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by TEXT,
  decided_by_name TEXT,
  decided_at TEXT,
  loan_id TEXT UNIQUE,
  CHECK (status != 'approved' OR loan_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loan_requests_one_pending_per_book
  ON loan_requests (book_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_loan_requests_user_date
  ON loan_requests (user_id, requested_at DESC);

CREATE TABLE IF NOT EXISTS loans (
  id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  book_id TEXT NOT NULL,
  book_title TEXT NOT NULL,
  user_id TEXT NOT NULL,
  borrower_name TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_by_name TEXT NOT NULL,
  checked_out_at TEXT NOT NULL,
  due_at TEXT NOT NULL,
  return_requested_at TEXT,
  returned_at TEXT,
  returned_by TEXT,
  returned_by_name TEXT,
  days_late INTEGER,
  fine_daily_cents INTEGER,
  fine_cents INTEGER,
  CHECK (days_late IS NULL OR days_late >= 0),
  CHECK (fine_daily_cents IS NULL OR fine_daily_cents >= 0),
  CHECK (fine_cents IS NULL OR fine_cents >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loans_one_active_per_book
  ON loans (book_id) WHERE returned_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_loans_user_checkout
  ON loans (user_id, checked_out_at DESC);
CREATE INDEX IF NOT EXISTS idx_loans_active_returns
  ON loans (returned_at, return_requested_at);

CREATE TRIGGER IF NOT EXISTS create_loan_after_approval
AFTER UPDATE OF status ON loan_requests
FOR EACH ROW
WHEN OLD.status = 'pending' AND NEW.status = 'approved'
BEGIN
  INSERT INTO loans (
    id, request_id, book_id, book_title, user_id, borrower_name,
    approved_by, approved_by_name, checked_out_at, due_at
  )
  SELECT
    NEW.loan_id, NEW.id, NEW.book_id, b.title, NEW.user_id, NEW.requester_name,
    NEW.decided_by, NEW.decided_by_name, datetime('now'),
    datetime('now', '+' || COALESCE((
      SELECT CAST(value AS INTEGER)
      FROM library_settings
      WHERE key = 'loan_duration_days'
    ), 30) || ' days')
  FROM books b
  JOIN user u ON u.id = NEW.user_id
  WHERE b.id = NEW.book_id
    AND b.format = 'physical'
    AND u.degree >= b.minimum_degree
    AND NOT EXISTS (
      SELECT 1 FROM loans active
      WHERE active.book_id = NEW.book_id AND active.returned_at IS NULL
    );
END;

CREATE TRIGGER IF NOT EXISTS reject_pending_loan_requests_after_user_deletion
AFTER DELETE ON user
FOR EACH ROW
BEGIN
    UPDATE loan_requests
    SET status = 'rejected',
        decided_by = 'system',
        decided_by_name = 'Conta removida',
        decided_at = datetime('now')
    WHERE user_id = OLD.id AND status = 'pending';
END;
