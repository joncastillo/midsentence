-- Where each blocked machine is, its card and why (user, 2026-12-13: "show flag in blocked machines"). Our own table only.
ALTER TABLE midsentence_blocklist ADD COLUMN location TEXT;
ALTER TABLE midsentence_blocklist ADD COLUMN gpu TEXT;
ALTER TABLE midsentence_blocklist ADD COLUMN reason TEXT;
