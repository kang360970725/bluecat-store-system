CREATE TABLE uat_finance_form (
 rootId VARCHAR(36) NOT NULL, code VARCHAR(40) NOT NULL, gapId VARCHAR(40) NOT NULL,
 delta VARCHAR(24) NOT NULL, unit VARCHAR(8) NOT NULL, state VARCHAR(16) NOT NULL,
 proof VARCHAR(200) NOT NULL, actor VARCHAR(40) NOT NULL, createdAt DATETIME(3) NOT NULL,
 receipt VARCHAR(80) NULL, closedAt DATETIME(3) NULL,
 PRIMARY KEY (rootId,code), UNIQUE INDEX uat_finance_form_rootId_receipt_key(rootId,receipt),
 INDEX uat_finance_form_rootId_gapId_idx(rootId,gapId)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
