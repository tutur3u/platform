/** The graph reserves a leading tilde for editable relationships, outside the field-key alphabet. */
export const DIRECT_HISTORY_MIGRATION = `
  INSERT INTO link_versions (source_id, target_id, field, label, ts, active)
    SELECT source_id, target_id, '~' || label, label, created_at, 1 FROM record_relationships
    WHERE status = 'active';

  CREATE TRIGGER direct_history_created AFTER INSERT ON record_relationships WHEN NEW.status = 'active'
  BEGIN
    INSERT INTO link_versions (source_id, target_id, field, label, ts, active)
      VALUES (NEW.source_id, NEW.target_id, '~' || NEW.label, NEW.label, NEW.created_at, 1);
  END;

  CREATE TRIGGER direct_history_changed AFTER UPDATE ON record_relationships
  WHEN OLD.label IS NOT NEW.label OR OLD.status IS NOT NEW.status
  BEGIN
    INSERT INTO link_versions (source_id, target_id, field, label, ts, active)
      SELECT OLD.source_id, OLD.target_id, '~' || OLD.label, OLD.label, NEW.updated_at, 0
      WHERE OLD.status = 'active';
    INSERT INTO link_versions (source_id, target_id, field, label, ts, active)
      SELECT NEW.source_id, NEW.target_id, '~' || NEW.label, NEW.label, NEW.updated_at, 1
      WHERE NEW.status = 'active';
  END;
`;
