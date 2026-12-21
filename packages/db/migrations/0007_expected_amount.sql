-- D90 : le montant forcé devient un montant attendu indicatif.
ALTER TABLE `subscriptions` RENAME COLUMN `fixed_amount` TO `expected_amount`;
