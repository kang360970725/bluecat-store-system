CREATE TABLE uat_evidence_payload (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  rootId VARCHAR(36) NOT NULL,
  image MEDIUMBLOB NULL,
  INDEX uat_evidence_payload_rootId_idx(rootId)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
