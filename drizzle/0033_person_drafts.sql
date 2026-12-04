ALTER TABLE `people` ADD `source_ref` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `people` ADD `status` text DEFAULT 'confirmed' NOT NULL;