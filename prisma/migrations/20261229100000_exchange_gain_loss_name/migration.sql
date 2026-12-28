-- One name for what the dinars gained or lost. The account and every entry on it stay.
UPDATE "LedgerAccount" SET "name" = 'فرق صرف العملات', "nameEn" = 'Exchange gain/loss' WHERE "systemKey" = 'realisedFx';
UPDATE "LedgerAccount" SET "nameEn" = 'Bank rate difference (old)', "name" = 'فرق سعر المصرف (قديم)' WHERE "systemKey" = 'bankRateDifference';
UPDATE "LedgerAccount" SET "nameEn" = 'Unrealised exchange gain/loss (old)', "name" = 'فرق صرف غير محقق (قديم)' WHERE "systemKey" = 'unrealisedFx';
