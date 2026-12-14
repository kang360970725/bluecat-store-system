-- CreateTable
CREATE TABLE `v2_hardware_purchase_batches` (
    `id` VARCHAR(191) NOT NULL,
    `batch_number` VARCHAR(64) NOT NULL,
    `purchased_on` DATE NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `unit_count` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `v2_hardware_purchase_batches_batch_number_key`(`batch_number`),
    INDEX `v2_hardware_purchase_batches_purchased_on_idx`(`purchased_on`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `v2_hardware_units` (
    `id` VARCHAR(191) NOT NULL,
    `batch_id` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,
    `type` ENUM('MONITOR', 'CPU', 'GPU', 'MEMORY', 'MOTHERBOARD', 'POWER_SUPPLY', 'COOLER', 'CLOUD_PC', 'MONITOR_ARM', 'STORAGE', 'CASE', 'OTHER') NOT NULL,
    `brand` VARCHAR(80) NULL,
    `model` VARCHAR(120) NOT NULL,
    `specification` VARCHAR(200) NULL,
    `unit_price` DECIMAL(14, 2) NOT NULL,
    `useful_life_months` INTEGER NOT NULL,
    `residual_percent` DECIMAL(5, 2) NOT NULL,
    `serial_number` VARCHAR(120) NULL,
    `notes` VARCHAR(400) NULL,
    `reference_amount` DECIMAL(14, 2) NULL,
    `reference_kind` ENUM('SOLD', 'ASKING', 'QUOTE') NULL,
    `reference_source` VARCHAR(160) NULL,
    `reference_url` VARCHAR(500) NULL,
    `reference_observed_on` DATE NULL,
    `updated_at` DATETIME(3) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,

    INDEX `v2_hardware_units_type_batch_id_idx`(`type`, `batch_id`),
    UNIQUE INDEX `v2_hardware_units_batch_id_position_key`(`batch_id`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `v2_hardware_units` ADD CONSTRAINT `v2_hardware_units_batch_id_fkey` FOREIGN KEY (`batch_id`) REFERENCES `v2_hardware_purchase_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

