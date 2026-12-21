-- Existing positions keep the previous one-person check for each shift.
ALTER TABLE `v2_store_positions`
  ADD COLUMN `day_required` SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  ADD COLUMN `night_required` SMALLINT UNSIGNED NOT NULL DEFAULT 1;

-- Older cycles began at the later of period start and employment start.
ALTER TABLE `v2_personal_schedule_rules` ADD COLUMN `cycle_starts_on` DATE NULL;
