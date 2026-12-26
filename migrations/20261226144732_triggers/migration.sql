-- Trigger 1: app sale lines must have an item, quantity and stock time.
CREATE TRIGGER sale_lines_app_fields_guard
BEFORE INSERT ON sale_lines
WHEN (SELECT source FROM sales WHERE id = NEW.sale_id) = 'app'
BEGIN
  SELECT CASE
    WHEN NEW.item_id IS NULL OR NEW.qty IS NULL OR NEW.stock_at IS NULL
    THEN RAISE(ABORT, 'app sale line requires item, quantity and stock time')
  END;
END;
--> statement-breakpoint

-- Trigger 2: returned lines must reference a live, app, non-return line and
-- must not exceed its original quantity or amount. Lines belonging to the
-- return sale being replaced are excluded so a return can be corrected.
CREATE TRIGGER sale_lines_return_guard
BEFORE INSERT ON sale_lines
WHEN NEW.return_of IS NOT NULL
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM sale_lines WHERE id = NEW.return_of)
    THEN RAISE(ABORT, 'return_of original line not found')
  END;

  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM sale_lines l
      JOIN sales s ON s.id = l.sale_id
      WHERE l.id = NEW.return_of AND s.voided_at IS NOT NULL
    )
    THEN RAISE(ABORT, 'cannot return a line from a voided sale')
  END;

  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM sale_lines WHERE id = NEW.return_of AND return_of IS NOT NULL)
    THEN RAISE(ABORT, 'cannot return a return line')
  END;

  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM sale_lines l
      JOIN sales s ON s.id = l.sale_id
      WHERE l.id = NEW.return_of AND s.source = 'import'
    )
    THEN RAISE(ABORT, 'cannot link a return to an imported sale')
  END;

  SELECT CASE
    WHEN COALESCE(NEW.qty, 0) + (
      SELECT COALESCE(SUM(l.qty), 0) FROM sale_lines l
      JOIN sales s ON s.id = l.sale_id
      WHERE l.return_of = NEW.return_of AND s.kind = 'return' AND s.voided_at IS NULL
        AND s.id <> COALESCE((SELECT replaces_id FROM sales WHERE id = NEW.sale_id), '')
    ) > (SELECT qty FROM sale_lines WHERE id = NEW.return_of)
    THEN RAISE(ABORT, 'return quantity exceeds live returnable quantity')
  END;

  SELECT CASE
    WHEN NEW.amount_c + (
      SELECT COALESCE(SUM(l.amount_c), 0) FROM sale_lines l
      JOIN sales s ON s.id = l.sale_id
      WHERE l.return_of = NEW.return_of AND s.kind = 'return' AND s.voided_at IS NULL
        AND s.id <> COALESCE((SELECT replaces_id FROM sales WHERE id = NEW.sale_id), '')
    ) > (SELECT amount_c FROM sale_lines WHERE id = NEW.return_of)
    THEN RAISE(ABORT, 'return refund exceeds live returnable amount')
  END;
END;
--> statement-breakpoint

CREATE TRIGGER sales_replace_guard
BEFORE INSERT ON sales
WHEN NEW.replaces_id IS NOT NULL
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM sales WHERE id = NEW.replaces_id)
    THEN RAISE(ABORT, 'replacement original sale not found')
  END;
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM sales WHERE id = NEW.replaces_id AND voided_at IS NOT NULL)
    THEN RAISE(ABORT, 'cannot replace a voided sale')
  END;
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM sales WHERE id = NEW.replaces_id AND source = 'import')
    THEN RAISE(ABORT, 'cannot replace an imported sale')
  END;
  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM sale_lines rl
      JOIN sale_lines ol ON ol.id = rl.return_of
      JOIN sales rs ON rs.id = rl.sale_id
      WHERE ol.sale_id = NEW.replaces_id AND rl.return_of IS NOT NULL
        AND rs.voided_at IS NULL AND rs.id <> NEW.replaces_id
    )
    THEN RAISE(ABORT, 'cannot replace a sale that has live returns')
  END;
END;
--> statement-breakpoint

CREATE TRIGGER restocks_replace_guard
BEFORE INSERT ON restocks
WHEN NEW.replaces_id IS NOT NULL
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM restocks WHERE id = NEW.replaces_id)
    THEN RAISE(ABORT, 'replacement original restock not found')
  END;
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM restocks WHERE id = NEW.replaces_id AND voided_at IS NOT NULL)
    THEN RAISE(ABORT, 'cannot replace a voided restock')
  END;
END;
--> statement-breakpoint

CREATE TRIGGER expenses_replace_guard
BEFORE INSERT ON expenses
WHEN NEW.replaces_id IS NOT NULL
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM expenses WHERE id = NEW.replaces_id)
    THEN RAISE(ABORT, 'replacement original expense not found')
  END;
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM expenses WHERE id = NEW.replaces_id AND voided_at IS NOT NULL)
    THEN RAISE(ABORT, 'cannot replace a voided expense')
  END;
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM expenses WHERE id = NEW.replaces_id AND source = 'import')
    THEN RAISE(ABORT, 'cannot replace an imported expense')
  END;
END;
