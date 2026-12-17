CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`import_batch_id` text,
	`institution_id` text,
	`name` text NOT NULL,
	`envelope` text,
	`role` text NOT NULL,
	`currency` text NOT NULL,
	`asset_class_key` text NOT NULL,
	`hidden` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`institution_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_class_key`) REFERENCES `asset_classes`(`key`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_source_ext` ON `accounts` (`source`,`external_id`);--> statement-breakpoint
CREATE TABLE `api_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`hash` text NOT NULL,
	`prefix` text NOT NULL,
	`scopes` text NOT NULL,
	`created_at` text NOT NULL,
	`last_used_at` text,
	`revoked_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_tokens_hash_unique` ON `api_tokens` (`hash`);--> statement-breakpoint
CREATE TABLE `asset_classes` (
	`key` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`sort_order` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `assets` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`import_batch_id` text,
	`name` text NOT NULL,
	`isin` text,
	`ticker` text,
	`symbol` text,
	`asset_class_key` text NOT NULL,
	`currency` text NOT NULL,
	`valuation_mode` text NOT NULL,
	FOREIGN KEY (`asset_class_key`) REFERENCES `asset_classes`(`key`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assets_source_ext` ON `assets` (`source`,`external_id`);--> statement-breakpoint
CREATE TABLE `categories` (
	`key` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`sort_order` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `daily_snapshots` (
	`date` text NOT NULL,
	`account_id` text NOT NULL,
	`asset_id` text NOT NULL,
	`quantity` text NOT NULL,
	`value_ccy` text NOT NULL,
	`value_eur` text NOT NULL,
	`flow_eur` text NOT NULL,
	`cost_eur` text NOT NULL,
	`fees_eur` text NOT NULL,
	PRIMARY KEY(`account_id`, `asset_id`, `date`)
);
--> statement-breakpoint
CREATE INDEX `snapshots_date` ON `daily_snapshots` (`date`);--> statement-breakpoint
CREATE TABLE `fx_rates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`base` text NOT NULL,
	`quote` text NOT NULL,
	`ts` text NOT NULL,
	`date` text NOT NULL,
	`rate` text NOT NULL,
	`origin` text NOT NULL,
	`import_batch_id` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fx_pair_ts` ON `fx_rates` (`base`,`quote`,`ts`);--> statement-breakpoint
CREATE TABLE `import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`label` text,
	`token_name` text,
	`created_at` text NOT NULL,
	`status` text NOT NULL,
	`stats` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `import_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`batch_id` text NOT NULL,
	`table_name` text NOT NULL,
	`row_key` text NOT NULL,
	`op` text NOT NULL,
	`previous` text,
	FOREIGN KEY (`batch_id`) REFERENCES `import_batches`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `import_changes_batch` ON `import_changes` (`batch_id`);--> statement-breakpoint
CREATE TABLE `institutions` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`import_batch_id` text,
	`name` text NOT NULL,
	`type` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `institutions_source_ext` ON `institutions` (`source`,`external_id`);--> statement-breakpoint
CREATE TABLE `job_locks` (
	`name` text PRIMARY KEY NOT NULL,
	`locked_until` text NOT NULL,
	`last_run_at` text,
	`last_status` text
);
--> statement-breakpoint
CREATE TABLE `liabilities` (
	`account_id` text PRIMARY KEY NOT NULL,
	`initial_capital` text NOT NULL,
	`rate` text,
	`duration_months` integer,
	`start_date` text,
	`schedule` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `prices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`asset_id` text NOT NULL,
	`ts` text NOT NULL,
	`date` text NOT NULL,
	`price` text NOT NULL,
	`granularity` text NOT NULL,
	`origin` text NOT NULL,
	`import_batch_id` text,
	FOREIGN KEY (`asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `prices_asset_ts` ON `prices` (`asset_id`,`ts`);--> statement-breakpoint
CREATE INDEX `prices_asset_date` ON `prices` (`asset_id`,`date`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text,
	`external_id` text,
	`import_batch_id` text,
	`merchant` text NOT NULL,
	`merchant_key` text NOT NULL,
	`name` text NOT NULL,
	`category_key` text,
	`amount` text NOT NULL,
	`currency` text NOT NULL,
	`frequency` text NOT NULL,
	`status` text NOT NULL,
	`origin` text NOT NULL,
	`last_date` text,
	`next_date` text,
	`history` text DEFAULT '[]' NOT NULL,
	`charges` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`category_key`) REFERENCES `categories`(`key`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_merchant` ON `subscriptions` (`merchant_key`);--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`import_batch_id` text,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`type` text NOT NULL,
	`asset_id` text,
	`quantity` text,
	`unit_price` text,
	`amount` text NOT NULL,
	`currency` text NOT NULL,
	`fee` text,
	`label` text,
	`merchant` text,
	`category_key` text,
	`category_overridden` integer DEFAULT false NOT NULL,
	`transfer_group` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_key`) REFERENCES `categories`(`key`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_source_ext` ON `transactions` (`source`,`external_id`);--> statement-breakpoint
CREATE INDEX `transactions_account_date` ON `transactions` (`account_id`,`date`);--> statement-breakpoint
CREATE INDEX `transactions_date` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `transactions_transfer` ON `transactions` (`transfer_group`);--> statement-breakpoint
CREATE TABLE `valuations` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`import_batch_id` text,
	`account_id` text NOT NULL,
	`asset_id` text,
	`date` text NOT NULL,
	`value` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `valuations_source_ext` ON `valuations` (`source`,`external_id`);--> statement-breakpoint
CREATE INDEX `valuations_account` ON `valuations` (`account_id`,`date`);