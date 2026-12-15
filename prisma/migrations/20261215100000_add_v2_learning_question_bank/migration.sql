-- CreateTable
CREATE TABLE `v2_learning_categories` (
    `code` VARCHAR(48) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `v2_learning_categories_name_key`(`name`),
    PRIMARY KEY (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `v2_learning_materials` (
    `code` VARCHAR(64) NOT NULL,
    `category_code` VARCHAR(48) NOT NULL,
    `title` VARCHAR(160) NOT NULL,
    `body` TEXT NOT NULL,
    `source_title` VARCHAR(180) NOT NULL,
    `source_version` VARCHAR(48) NULL,
    `status` ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED') NOT NULL DEFAULT 'DRAFT',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `v2_learning_materials_category_code_status_idx`(`category_code`, `status`),
    PRIMARY KEY (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `v2_learning_questions` (
    `code` VARCHAR(64) NOT NULL,
    `material_code` VARCHAR(64) NOT NULL,
    `source_section` VARCHAR(180) NOT NULL,
    `stem` VARCHAR(500) NOT NULL,
    `stem_hash` CHAR(64) NOT NULL,
    `options` JSON NOT NULL,
    `correct_index` INTEGER NOT NULL,
    `explanation` TEXT NOT NULL,
    `status` ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED') NOT NULL DEFAULT 'DRAFT',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `v2_learning_questions_stem_hash_key`(`stem_hash`),
    INDEX `v2_learning_questions_material_code_status_idx`(`material_code`, `status`),
    INDEX `v2_learning_questions_status_idx`(`status`),
    PRIMARY KEY (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `v2_learning_settings` (
    `key` VARCHAR(24) NOT NULL DEFAULT 'default',
    `daily_question_count` INTEGER NOT NULL DEFAULT 5,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `v2_learning_materials` ADD CONSTRAINT `v2_learning_materials_category_code_fkey` FOREIGN KEY (`category_code`) REFERENCES `v2_learning_categories`(`code`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `v2_learning_questions` ADD CONSTRAINT `v2_learning_questions_material_code_fkey` FOREIGN KEY (`material_code`) REFERENCES `v2_learning_materials`(`code`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Seed the global default quantity without publishing any questions.
INSERT INTO `v2_learning_settings` (`key`, `daily_question_count`, `updated_at`)
VALUES ('default', 5, CURRENT_TIMESTAMP(3));
