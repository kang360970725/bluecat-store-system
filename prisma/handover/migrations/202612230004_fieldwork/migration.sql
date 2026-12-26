CREATE TABLE `uat_work_event` (
  `rootId` VARCHAR(36) NOT NULL,
  `personId` VARCHAR(40) NOT NULL,
  `operationId` VARCHAR(64) NOT NULL,
  `item` VARCHAR(64) NOT NULL,
  `version` INTEGER NOT NULL,
  `scope` VARCHAR(36) NOT NULL,
  `operation` JSON NOT NULL,
  `snapshot` JSON NOT NULL,
  `acceptedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `uat_work_event_rootId_item_version_key`(`rootId`, `item`, `version`),
  PRIMARY KEY (`rootId`, `personId`, `operationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
