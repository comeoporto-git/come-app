-- One invoice (despesa or honorários) split across several services.
--
-- Each service gets its own transaction ("part") with its share of the amount
-- and VAT, so margins, analytics and honorários keep working per service.
-- All parts of one invoice share split_group_id (the id of the original
-- transaction). Shared fields (invoice number, file, supplier, status, bank
-- link, transfer, accountant check…) are kept in sync across the parts by the
-- app; amounts and the service stay per part. NULL = not split.

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS split_group_id UUID;
CREATE INDEX IF NOT EXISTS transactions_split_group_idx ON transactions(split_group_id) WHERE split_group_id IS NOT NULL;
