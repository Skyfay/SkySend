ALTER TABLE `file_requests` ADD `suite` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `file_requests` ADD `sealed_key` blob;--> statement-breakpoint
ALTER TABLE `file_requests` ADD `sealed_key_nonce` blob;