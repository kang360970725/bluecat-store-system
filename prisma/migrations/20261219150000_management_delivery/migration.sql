-- AlterTable
ALTER TABLE `v2_wecom_webhook_configs` ADD COLUMN `daily_enabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `monthly_enabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `weekly_enabled` BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE `v2_wecom_push_logs` ADD COLUMN `attempts` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `requested_by` VARCHAR(191) NULL,
    ADD COLUMN `retry_at` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `v2_wecom_push_logs_retry_at_idx` ON `v2_wecom_push_logs`(`retry_at`);

