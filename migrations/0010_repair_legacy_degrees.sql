UPDATE books
SET minimum_degree = 33
WHERE typeof(minimum_degree) != 'integer'
   OR minimum_degree < 0
   OR minimum_degree > 33;

UPDATE user
SET degree = 0
WHERE typeof(degree) != 'integer'
   OR degree < 0
   OR degree > 33;

CREATE TRIGGER IF NOT EXISTS validate_user_degree_on_insert
BEFORE INSERT ON user
FOR EACH ROW
WHEN typeof(NEW.degree) != 'integer'
  OR NEW.degree < 0
  OR NEW.degree > 33
BEGIN
  SELECT RAISE(ABORT, 'User degree must be an integer between 0 and 33');
END;

CREATE TRIGGER IF NOT EXISTS validate_user_degree_on_update
BEFORE UPDATE OF degree ON user
FOR EACH ROW
WHEN typeof(NEW.degree) != 'integer'
  OR NEW.degree < 0
  OR NEW.degree > 33
BEGIN
  SELECT RAISE(ABORT, 'User degree must be an integer between 0 and 33');
END;

CREATE TRIGGER IF NOT EXISTS validate_book_minimum_degree_on_insert
BEFORE INSERT ON books
FOR EACH ROW
WHEN typeof(NEW.minimum_degree) != 'integer'
  OR NEW.minimum_degree < 0
  OR NEW.minimum_degree > 33
BEGIN
  SELECT RAISE(ABORT, 'Book minimum degree must be an integer between 0 and 33');
END;

CREATE TRIGGER IF NOT EXISTS validate_book_minimum_degree_on_update
BEFORE UPDATE OF minimum_degree ON books
FOR EACH ROW
WHEN typeof(NEW.minimum_degree) != 'integer'
  OR NEW.minimum_degree < 0
  OR NEW.minimum_degree > 33
BEGIN
  SELECT RAISE(ABORT, 'Book minimum degree must be an integer between 0 and 33');
END;
