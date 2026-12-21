CREATE TABLE `rules` (
	`id` text PRIMARY KEY NOT NULL,
	`position` integer NOT NULL,
	`pattern` text NOT NULL,
	`is_regex` integer DEFAULT false NOT NULL,
	`category_key` text,
	`merchant` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`category_key`) REFERENCES `categories`(`key`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `transactions` ADD `raw_category_key` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `raw_merchant` text;--> statement-breakpoint
UPDATE `transactions` SET `raw_category_key` = `category_key`, `raw_merchant` = `merchant` WHERE `category_overridden` = 0;--> statement-breakpoint
UPDATE `transactions` SET `raw_merchant` = `merchant` WHERE `category_overridden` = 1;
