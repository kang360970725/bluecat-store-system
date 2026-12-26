ALTER TABLE uat_finance_form ADD COLUMN valuation JSON NULL;
CREATE TABLE uat_reconciliation (
 rootId VARCHAR(36) NOT NULL, operationId VARCHAR(64) NOT NULL, gapId VARCHAR(40) NOT NULL,
 formCode VARCHAR(40) NOT NULL, receipt VARCHAR(40) NULL, actor VARCHAR(40) NOT NULL, result VARCHAR(16) NOT NULL,
 observed JSON NOT NULL, createdAt DATETIME(3) NOT NULL,
 PRIMARY KEY(rootId,operationId),
 INDEX uat_reconciliation_rootId_formCode_createdAt_idx(rootId,formCode,createdAt),
 INDEX uat_reconciliation_rootId_receipt_idx(rootId,receipt)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
