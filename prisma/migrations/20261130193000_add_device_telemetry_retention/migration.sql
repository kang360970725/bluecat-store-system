CREATE TABLE `v2_device_telemetry_buckets` (
  `terminal_id` VARCHAR(191) NOT NULL,
  `device_id` CHAR(32) NOT NULL,
  `seconds` INTEGER NOT NULL,
  `at` DATETIME(3) NOT NULL,
  `samples` INTEGER NOT NULL,
  `stats` JSON NOT NULL,
  INDEX `v2_device_telemetry_buckets_seconds_at_idx` (`seconds`, `at`),
  PRIMARY KEY (`terminal_id`, `seconds`, `at`, `device_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `v2_device_capture_summaries` (
  `terminal_id` VARCHAR(191) NOT NULL,
  `capture_id` VARCHAR(64) NOT NULL,
  `kind` VARCHAR(16) NOT NULL,
  `trigger` VARCHAR(40) NULL,
  `first_at` DATETIME(3) NOT NULL,
  `last_at` DATETIME(3) NOT NULL,
  INDEX `v2_device_capture_summaries_terminal_id_last_at_idx` (`terminal_id`, `last_at`),
  INDEX `v2_device_capture_summaries_last_at_idx` (`last_at`),
  PRIMARY KEY (`terminal_id`, `capture_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE INDEX `v2_device_telemetry_kind_at_idx` ON `v2_device_telemetry`(`kind`, `at`);
CREATE INDEX `v2_device_diagnostics_expires_at_idx` ON `v2_device_diagnostics`(`expires_at`);
