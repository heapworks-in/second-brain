CREATE TABLE `debriefs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` text NOT NULL,
	`account` text NOT NULL,
	`result` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `debriefs_at_idx` ON `debriefs` (`at`);