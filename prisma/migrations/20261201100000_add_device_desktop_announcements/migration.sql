CREATE TABLE `v2_device_desktop_announcements` (
  `store_id` VARCHAR(191) NOT NULL,
  `entries` JSON NOT NULL,
  `terminal_ids` JSON NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  PRIMARY KEY (`store_id`),
  CONSTRAINT `device_desktop_announcements_store_fkey`
    FOREIGN KEY (`store_id`) REFERENCES `v2_stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
