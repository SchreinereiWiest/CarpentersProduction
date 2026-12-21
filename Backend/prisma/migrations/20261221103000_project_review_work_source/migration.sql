ALTER TABLE work_intervals DROP CONSTRAINT work_intervals_source_check;
ALTER TABLE work_intervals ADD CONSTRAINT work_intervals_source_check
  CHECK (source IN ('manual', 'clock', 'imported', 'project-review'));
