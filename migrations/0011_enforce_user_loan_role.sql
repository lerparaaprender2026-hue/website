DROP TRIGGER IF EXISTS create_loan_after_approval;

CREATE TRIGGER create_loan_after_approval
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
    AND u.role = 'user'
    AND u.degree >= b.minimum_degree
    AND NOT EXISTS (
      SELECT 1 FROM loans active
      WHERE active.book_id = NEW.book_id AND active.returned_at IS NULL
    );
END;
