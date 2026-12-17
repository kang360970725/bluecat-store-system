-- CreateTable
CREATE TABLE `v2_learning_media` (
    `id` VARCHAR(36) NOT NULL,
    `material_code` VARCHAR(64) NULL,
    `kind` VARCHAR(8) NOT NULL,
    `object_key` VARCHAR(180) NOT NULL,
    `checksum` CHAR(64) NOT NULL,
    `caption` VARCHAR(160) NOT NULL DEFAULT '',
    `after_paragraph` INTEGER NOT NULL DEFAULT 0,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `expires_at` DATETIME(3) NULL,

    UNIQUE INDEX `v2_learning_media_object_key_key`(`object_key`),
    INDEX `v2_learning_media_material_code_sort_order_idx`(`material_code`, `sort_order`),
    INDEX `v2_learning_media_expires_at_idx`(`expires_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `v2_learning_media` ADD CONSTRAINT `v2_learning_media_material_code_fkey` FOREIGN KEY (`material_code`) REFERENCES `v2_learning_materials`(`code`) ON DELETE RESTRICT ON UPDATE CASCADE;
