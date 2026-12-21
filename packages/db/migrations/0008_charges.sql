ALTER TABLE `rules` ADD `amount_min` text;--> statement-breakpoint
ALTER TABLE `rules` ADD `amount_max` text;--> statement-breakpoint
ALTER TABLE `rules` ADD `account_id` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `due_day` integer;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `due_month` integer;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `split` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `ended_on` text;