CREATE TABLE `pending_blob_deletes` (
	`id` text PRIMARY KEY NOT NULL,
	`size` integer NOT NULL,
	`since` integer NOT NULL
);
