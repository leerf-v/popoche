ALTER TABLE `accounts` ADD `ownership` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `daily_snapshots` ADD `share` text DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE `daily_snapshots` ADD `total_eur` text DEFAULT '0' NOT NULL;