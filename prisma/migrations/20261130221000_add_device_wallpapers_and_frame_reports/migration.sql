ALTER TABLE `v2_device_terminals`
  ADD COLUMN `wallpaper_id` VARCHAR(191) NULL,
  ADD COLUMN `previous_wallpaper_id` VARCHAR(191) NULL,
  ADD COLUMN `wallpaper_revision` CHAR(36) NULL,
  ADD COLUMN `wallpaper_status` VARCHAR(16) NULL,
  ADD COLUMN `wallpaper_updated_at` DATETIME(3) NULL,
  ADD COLUMN `wallpaper_updated_by` VARCHAR(191) NULL;

CREATE TABLE `v2_device_wallpaper_assets` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `object_key` VARCHAR(160) NOT NULL,
  `sha256` CHAR(64) NOT NULL,
  `width` INTEGER NOT NULL,
  `height` INTEGER NOT NULL,
  `bytes` INTEGER NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `created_by` VARCHAR(191) NOT NULL,
  UNIQUE INDEX `v2_device_wallpaper_assets_object_key_key` (`object_key`),
  INDEX `v2_device_wallpaper_assets_created_at_idx` (`created_at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `v2_device_frame_windows` (
  `diagnostic_id` VARCHAR(191) NOT NULL,
  `slot` INTEGER NOT NULL,
  `payload` JSON NOT NULL,
  PRIMARY KEY (`diagnostic_id`, `slot`),
  CONSTRAINT `v2_device_frame_windows_diagnostic_id_fkey`
    FOREIGN KEY (`diagnostic_id`) REFERENCES `v2_device_diagnostics` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
