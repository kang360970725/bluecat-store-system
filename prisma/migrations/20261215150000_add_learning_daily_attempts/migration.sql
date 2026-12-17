-- CreateTable
CREATE TABLE `v2_learning_daily_attempts` (
    `id` VARCHAR(191) NOT NULL,
    `employee_id` VARCHAR(191) NOT NULL,
    `business_date` DATE NOT NULL,
    `questions` JSON NOT NULL,
    `answers` JSON NULL,
    `question_count` INTEGER NOT NULL,
    `correct_count` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `submitted_at` DATETIME(3) NULL,

    INDEX `v2_learning_daily_attempts_business_date_submitted_at_idx`(`business_date`, `submitted_at`),
    UNIQUE INDEX `v2_learning_daily_attempts_employee_id_business_date_key`(`employee_id`, `business_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `v2_learning_daily_attempts` ADD CONSTRAINT `v2_learning_daily_attempts_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `v2_employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
