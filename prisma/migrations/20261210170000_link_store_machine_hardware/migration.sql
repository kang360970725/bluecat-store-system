-- CreateTable
CREATE TABLE `v2_store_machine_hardware` (
    `id` VARCHAR(191) NOT NULL,
    `store_id` VARCHAR(191) NOT NULL,
    `machine_number` VARCHAR(80) NOT NULL,
    `hardware_unit_id` VARCHAR(191) NOT NULL,
    `hardware_type` VARCHAR(32) NOT NULL,
    `hardware_label` VARCHAR(220) NOT NULL,
    `hardware_number` VARCHAR(80) NOT NULL,
    `assigned_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `assigned_by` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `v2_store_machine_hardware_hardware_unit_id_key`(`hardware_unit_id`),
    INDEX `v2_store_machine_hardware_store_id_machine_number_idx`(`store_id`, `machine_number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `v2_store_machine_hardware` ADD CONSTRAINT `v2_store_machine_hardware_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `v2_stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
