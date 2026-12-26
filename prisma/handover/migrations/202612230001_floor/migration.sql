-- CreateTable
CREATE TABLE `uat_round` (
    `id` VARCHAR(36) NOT NULL,
    `storeId` VARCHAR(40) NOT NULL,
    `post` VARCHAR(16) NOT NULL,
    `outgoing` VARCHAR(40) NOT NULL,
    `incoming` VARCHAR(40) NOT NULL,
    `signedBy` VARCHAR(40) NULL,
    `version` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `uat_round_storeId_post_createdAt_idx`(`storeId`, `post`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `uat_line` (
    `roundId` VARCHAR(36) NOT NULL,
    `id` VARCHAR(40) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `version` INTEGER NOT NULL,
    `owner` VARCHAR(40) NOT NULL,
    `holder` VARCHAR(40) NULL,
    `details` JSON NOT NULL,

    PRIMARY KEY (`roundId`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `uat_receipt` (
    `roundId` VARCHAR(36) NOT NULL,
    `personId` VARCHAR(40) NOT NULL,
    `operationId` VARCHAR(64) NOT NULL,
    `version` INTEGER NOT NULL,
    `operation` JSON NOT NULL,
    `changes` JSON NOT NULL,
    `acceptedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `uat_receipt_roundId_version_key`(`roundId`, `version`),
    PRIMARY KEY (`roundId`, `personId`, `operationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `uat_line` ADD CONSTRAINT `uat_line_roundId_fkey` FOREIGN KEY (`roundId`) REFERENCES `uat_round`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `uat_receipt` ADD CONSTRAINT `uat_receipt_roundId_fkey` FOREIGN KEY (`roundId`) REFERENCES `uat_round`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

