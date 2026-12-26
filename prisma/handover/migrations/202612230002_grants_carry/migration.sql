-- AlterTable
ALTER TABLE `uat_round` ADD COLUMN `previousId` VARCHAR(36) NULL,
    ADD COLUMN `shiftNo` INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE `uat_duty` (
    `storeId` VARCHAR(40) NOT NULL,
    `post` VARCHAR(16) NOT NULL,
    `personId` VARCHAR(40) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `onDuty` BOOLEAN NOT NULL DEFAULT true,
    `canHold` BOOLEAN NOT NULL DEFAULT false,
    `canSign` BOOLEAN NOT NULL DEFAULT false,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `validFrom` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `validUntil` DATETIME(3) NULL,

    PRIMARY KEY (`storeId`, `post`, `personId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `uat_duty_change` (
    `id` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(40) NOT NULL,
    `post` VARCHAR(16) NOT NULL,
    `personId` VARCHAR(40) NOT NULL,
    `revision` INTEGER NOT NULL,
    `reason` VARCHAR(200) NOT NULL,
    `operator` VARCHAR(40) NOT NULL,
    `previous` JSON NOT NULL,
    `current` JSON NOT NULL,
    `changedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uat_duty_change_storeId_post_personId_revision_key`(`storeId`, `post`, `personId`, `revision`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `uat_round_previousId_key` ON `uat_round`(`previousId`);

-- AddForeignKey
ALTER TABLE `uat_round` ADD CONSTRAINT `uat_round_previousId_fkey` FOREIGN KEY (`previousId`) REFERENCES `uat_round`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

