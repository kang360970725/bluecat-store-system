-- AlterTable
ALTER TABLE `v2_hardware_units` ADD COLUMN `catalog_id` VARCHAR(191) NULL,
    ADD COLUMN `original_description` JSON NULL;

-- CreateTable
CREATE TABLE `v2_hardware_categories` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `type` ENUM('MONITOR', 'CPU', 'GPU', 'MEMORY', 'MOTHERBOARD', 'POWER_SUPPLY', 'COOLER', 'CLOUD_PC', 'MONITOR_ARM', 'STORAGE', 'CASE', 'OTHER', 'KEYBOARD', 'MOUSE', 'HEADSET', 'MOUSE_PAD', 'CHAIR') NOT NULL,

    UNIQUE INDEX `v2_hardware_categories_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `v2_hardware_catalog` (
    `id` VARCHAR(191) NOT NULL,
    `category_id` VARCHAR(191) NOT NULL,
    `brand` VARCHAR(80) NOT NULL,
    `model` VARCHAR(120) NOT NULL,
    `specification` VARCHAR(200) NOT NULL DEFAULT '',
    `estimated_price` DECIMAL(14, 2) NULL,
    `valuation` DECIMAL(14, 2) NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hardware_catalog_identity`(`category_id`, `brand`, `model`, `specification`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `v2_hardware_catalog` ADD CONSTRAINT `v2_hardware_catalog_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `v2_hardware_categories`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `v2_hardware_units` ADD CONSTRAINT `v2_hardware_units_catalog_id_fkey` FOREIGN KEY (`catalog_id`) REFERENCES `v2_hardware_catalog`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO v2_hardware_categories (id, name, type) VALUES
('MONITOR','显示器','MONITOR'),
('CPU','CPU','CPU'),
('GPU','显卡','GPU'),
('MEMORY','内存','MEMORY'),
('MOTHERBOARD','主板','MOTHERBOARD'),
('POWER_SUPPLY','电源','POWER_SUPPLY'),
('COOLER','散热器','COOLER'),
('CLOUD_PC','云电脑','CLOUD_PC'),
('MONITOR_ARM','机械臂','MONITOR_ARM'),
('STORAGE','硬盘','STORAGE'),
('CASE','机箱','CASE'),
('OTHER','其他','OTHER'),
('KEYBOARD','键盘','KEYBOARD'),
('MOUSE','鼠标','MOUSE'),
('HEADSET','耳机','HEADSET'),
('MOUSE_PAD','鼠标垫','MOUSE_PAD'),
('CHAIR','电竞椅','CHAIR');
