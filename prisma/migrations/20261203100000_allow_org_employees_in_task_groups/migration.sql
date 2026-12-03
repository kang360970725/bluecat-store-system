ALTER TABLE `v2_operational_task_executor_group_members`
  MODIFY COLUMN `employment_id` VARCHAR(191) NULL,
  ADD COLUMN `organization_employment_id` VARCHAR(191) NULL,
  ADD UNIQUE INDEX `v2_task_group_member_group_org_employment_key` (`group_id`, `organization_employment_id`),
  ADD INDEX `v2_task_group_member_org_employment_idx` (`organization_employment_id`),
  ADD CONSTRAINT `v2_task_group_member_org_employment_fk`
    FOREIGN KEY (`organization_employment_id`) REFERENCES `v2_organization_employments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
