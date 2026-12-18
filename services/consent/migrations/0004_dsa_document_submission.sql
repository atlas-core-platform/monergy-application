ALTER TABLE consent.grants DROP CONSTRAINT grants_purpose_check;
ALTER TABLE consent.grants ADD CONSTRAINT grants_purpose_check CHECK (
    purpose = 'customer-advice'
    OR purpose ~ '^dsa-document-submission:[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$'
);
