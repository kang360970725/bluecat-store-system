CREATE TABLE `v2_hardware_quote_snapshots` (
    `week` CHAR(10) NOT NULL,
    `source` VARCHAR(48) NOT NULL,
    `evidence` CHAR(64) NOT NULL,
    `payload` JSON NOT NULL,
    PRIMARY KEY (`week`, `source`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
