CREATE TABLE `v2_device_terminals` (
    `id` VARCHAR(191) NOT NULL,
    `store_id` VARCHAR(191) NOT NULL,
    `seat` VARCHAR(64) NOT NULL,
    `credential_hash` CHAR(64) NULL,
    `device_id` CHAR(32) NULL,
    `version` VARCHAR(40) NULL,
    `last_seen_at` DATETIME(3) NULL,
    `active_diagnostic_id` VARCHAR(191) NULL,
    UNIQUE INDEX `v2_device_terminals_credential_hash_key`(`credential_hash`),
    UNIQUE INDEX `v2_device_terminals_store_id_seat_key`(`store_id`, `seat`),
    PRIMARY KEY (`id`),
    CONSTRAINT `v2_device_terminals_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `v2_stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `v2_device_telemetry` (
    `terminal_id` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `capture_id` VARCHAR(64) NOT NULL,
    `trigger` VARCHAR(40) NULL,
    `payload` JSON NOT NULL,
    INDEX `v2_device_telemetry_at_idx`(`at`),
    PRIMARY KEY (`terminal_id`, `at`, `kind`, `capture_id`),
    CONSTRAINT `v2_device_telemetry_terminal_id_fkey` FOREIGN KEY (`terminal_id`) REFERENCES `v2_device_terminals`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `v2_device_diagnostics` (
    `id` VARCHAR(191) NOT NULL,
    `terminal_id` VARCHAR(191) NOT NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `started_by` VARCHAR(191) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `stopped_at` DATETIME(3) NULL,
    `stopped_by` VARCHAR(191) NULL,
    INDEX `v2_device_diagnostics_terminal_id_started_at_idx`(`terminal_id`, `started_at`),
    PRIMARY KEY (`id`),
    CONSTRAINT `v2_device_diagnostics_terminal_id_fkey` FOREIGN KEY (`terminal_id`) REFERENCES `v2_device_terminals`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
