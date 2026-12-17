ALTER TABLE `v2_hardware_units`
    ADD COLUMN `pricing_model` VARCHAR(120) NULL,
    ADD COLUMN `estimated_original` DECIMAL(14,2) NULL,
    ADD COLUMN `estimate_evidence` JSON NULL;
ALTER TABLE `v2_hardware_quote_snapshots`
    ADD COLUMN `revision` VARCHAR(40) NOT NULL DEFAULT 'legacy',
    DROP PRIMARY KEY, ADD PRIMARY KEY (`week`, `source`, `revision`);
