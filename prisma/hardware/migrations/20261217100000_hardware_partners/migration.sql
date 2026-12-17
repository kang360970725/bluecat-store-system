CREATE TABLE `v2_hardware_partners` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `role` ENUM('MANUFACTURER', 'SUPPLIER', 'BOTH') NOT NULL,
    `contact` VARCHAR(80) NULL,
    `phone` VARCHAR(50) NULL,
    `website` VARCHAR(320) NULL,
    `notes` VARCHAR(400) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `v2_hardware_partners_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `v2_hardware_units`
    ADD COLUMN `manufacturer_id` VARCHAR(191) NULL,
    ADD COLUMN `supplier_id` VARCHAR(191) NULL,
    ADD INDEX `v2_hardware_units_manufacturer_id_idx` (`manufacturer_id`),
    ADD INDEX `v2_hardware_units_supplier_id_idx` (`supplier_id`),
    ADD CONSTRAINT `v2_hardware_units_manufacturer_id_fkey` FOREIGN KEY (`manufacturer_id`) REFERENCES `v2_hardware_partners`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT `v2_hardware_units_supplier_id_fkey` FOREIGN KEY (`supplier_id`) REFERENCES `v2_hardware_partners`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
