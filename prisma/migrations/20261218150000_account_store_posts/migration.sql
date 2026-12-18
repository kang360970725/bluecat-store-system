-- AlterTable
ALTER TABLE `v2_accounts` ADD COLUMN `session_version` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `uses_store_posts` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `v2_access_posts` (
    `id` VARCHAR(191) NOT NULL,
    `store_id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `role_id` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `v2_access_posts_role_id_idx`(`role_id`),
    UNIQUE INDEX `v2_access_posts_store_id_name_key`(`store_id`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `v2_account_posts` (
    `account_id` VARCHAR(191) NOT NULL,
    `post_id` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` VARCHAR(191) NOT NULL,

    INDEX `v2_account_posts_post_id_idx`(`post_id`),
    PRIMARY KEY (`account_id`, `post_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `v2_access_posts` ADD CONSTRAINT `v2_access_posts_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `v2_stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `v2_access_posts` ADD CONSTRAINT `v2_access_posts_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `v2_roles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `v2_account_posts` ADD CONSTRAINT `v2_account_posts_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `v2_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `v2_account_posts` ADD CONSTRAINT `v2_account_posts_post_id_fkey` FOREIGN KEY (`post_id`) REFERENCES `v2_access_posts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
