ALTER TABLE scan_tasks
  ADD COLUMN IF NOT EXISTS analysis_profile TEXT NOT NULL DEFAULT 'standard';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='scan_tasks_analysis_profile_check') THEN
    ALTER TABLE scan_tasks ADD CONSTRAINT scan_tasks_analysis_profile_check
      CHECK (analysis_profile IN ('standard','deep'));
  END IF;
END $$;
