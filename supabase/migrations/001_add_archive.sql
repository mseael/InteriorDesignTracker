alter table room            add column if not exists "ArchivedDate" timestamp;
alter table roomfurnishings add column if not exists "ArchivedDate" timestamp;
alter table financialledger add column if not exists "ArchivedDate" timestamp;
