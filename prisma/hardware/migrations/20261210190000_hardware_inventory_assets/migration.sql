ALTER TABLE `v2_hardware_purchase_batches`
    MODIFY `purchased_on` DATE NULL,
    ADD COLUMN `inventory_location` VARCHAR(160) NULL,
    ADD COLUMN `inventory_store_id` VARCHAR(191) NULL,
    ADD COLUMN `inventory_section` VARCHAR(80) NULL,
    ADD INDEX `v2_hardware_inventory_store_section_idx` (`inventory_store_id`, `inventory_section`);

ALTER TABLE `v2_hardware_units`
    MODIFY `type` ENUM('MONITOR', 'CPU', 'GPU', 'MEMORY', 'MOTHERBOARD', 'POWER_SUPPLY', 'COOLER', 'CLOUD_PC', 'MONITOR_ARM', 'STORAGE', 'CASE', 'OTHER', 'KEYBOARD', 'MOUSE', 'HEADSET', 'MOUSE_PAD', 'CHAIR') NOT NULL,
    MODIFY `unit_price` DECIMAL(14, 2) NULL,
    ADD COLUMN `asset_code` VARCHAR(80) NULL,
    ADD UNIQUE INDEX `v2_hardware_units_asset_code_key` (`asset_code`);
