-- AlterTable
ALTER TABLE `v2_schedule_assignments` ADD COLUMN `personal_rule_id` INTEGER NULL;

-- CreateTable
CREATE TABLE `v2_personal_schedule_rules` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `employment_id` VARCHAR(191) NOT NULL,
    `effective_on` DATE NOT NULL,
    `anchor_on` DATE NOT NULL,
    `cycle` JSON NOT NULL,
    `created_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `v2_personal_rule_employment_date_idx`(`employment_id`, `effective_on`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `v2_schedule_assignments_personal_rule_id_idx` ON `v2_schedule_assignments`(`personal_rule_id`);

-- AddForeignKey
ALTER TABLE `v2_personal_schedule_rules` ADD CONSTRAINT `v2_personal_schedule_rules_employment_id_fkey` FOREIGN KEY (`employment_id`) REFERENCES `v2_employments`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `v2_schedule_assignments` ADD CONSTRAINT `v2_schedule_assignments_personal_rule_id_fkey` FOREIGN KEY (`personal_rule_id`) REFERENCES `v2_personal_schedule_rules`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
