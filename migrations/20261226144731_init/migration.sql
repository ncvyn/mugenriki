CREATE TABLE `expenses` (
	`id` text PRIMARY KEY,
	`request_hash` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	`voided_at` integer,
	`voided_by` text,
	`source` text NOT NULL,
	`day` text NOT NULL,
	`description` text NOT NULL,
	`amount_c` integer NOT NULL,
	`source_row` integer UNIQUE,
	`replaces_id` text UNIQUE,
	CONSTRAINT `fk_expenses_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_expenses_voided_by_user_id_fk` FOREIGN KEY (`voided_by`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_expenses_replaces_id_expenses_id_fk` FOREIGN KEY (`replaces_id`) REFERENCES `expenses`(`id`),
	CONSTRAINT "expenses_source_valid" CHECK("source" IN ('app', 'import')),
	CONSTRAINT "expenses_day_format" CHECK(length("day") = 10 AND "day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "expenses_amount_positive" CHECK(typeof("amount_c") = 'integer' AND "amount_c" > 0),
	CONSTRAINT "expenses_source_author_hash" CHECK(("source" = 'app' AND "created_by" IS NOT NULL AND "request_hash" IS NOT NULL AND length("request_hash") > 0) OR ("source" = 'import' AND "created_by" IS NULL AND "request_hash" IS NULL)),
	CONSTRAINT "expenses_void_pair" CHECK(("voided_at" IS NULL AND "voided_by" IS NULL) OR ("voided_at" IS NOT NULL AND "voided_by" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `items` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`name_key` text NOT NULL UNIQUE,
	`price_c` integer,
	`active` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "items_name_key_not_empty" CHECK(length("name_key") > 0),
	CONSTRAINT "items_price_non_negative" CHECK("price_c" IS NULL OR (typeof("price_c") = 'integer' AND "price_c" >= 0)),
	CONSTRAINT "items_active_bool" CHECK(typeof("active") = 'integer' AND "active" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `restock_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`restock_id` text NOT NULL,
	`line_no` integer NOT NULL,
	`item_id` text NOT NULL,
	`qty` integer NOT NULL,
	`cost_c` integer,
	`stock_at` integer NOT NULL,
	CONSTRAINT `fk_restock_lines_restock_id_restocks_id_fk` FOREIGN KEY (`restock_id`) REFERENCES `restocks`(`id`),
	CONSTRAINT `fk_restock_lines_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`),
	CONSTRAINT `restock_lines_restock_line_no` UNIQUE(`restock_id`,`line_no`),
	CONSTRAINT "restock_lines_line_no_positive" CHECK(typeof("line_no") = 'integer' AND "line_no" > 0),
	CONSTRAINT "restock_lines_qty_positive" CHECK(typeof("qty") = 'integer' AND "qty" > 0),
	CONSTRAINT "restock_lines_cost_non_negative" CHECK("cost_c" IS NULL OR (typeof("cost_c") = 'integer' AND "cost_c" >= 0))
);
--> statement-breakpoint
CREATE TABLE `restocks` (
	`id` text PRIMARY KEY,
	`request_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`voided_at` integer,
	`voided_by` text,
	`day` text NOT NULL,
	`supplier` text,
	`replaces_id` text UNIQUE,
	CONSTRAINT `fk_restocks_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_restocks_voided_by_user_id_fk` FOREIGN KEY (`voided_by`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_restocks_replaces_id_restocks_id_fk` FOREIGN KEY (`replaces_id`) REFERENCES `restocks`(`id`),
	CONSTRAINT "restocks_request_hash_not_empty" CHECK(length("request_hash") > 0),
	CONSTRAINT "restocks_day_format" CHECK(length("day") = 10 AND "day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "restocks_void_pair" CHECK(("voided_at" IS NULL AND "voided_by" IS NULL) OR ("voided_at" IS NOT NULL AND "voided_by" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `sale_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`sale_id` text NOT NULL,
	`line_no` integer NOT NULL,
	`item_id` text,
	`description` text NOT NULL,
	`qty` integer,
	`amount_c` integer NOT NULL,
	`cost_c` integer,
	`stock_at` integer,
	`restock` integer DEFAULT 0 NOT NULL,
	`return_of` integer,
	`source_row` integer UNIQUE,
	`source_qty` text,
	CONSTRAINT `fk_sale_lines_sale_id_sales_id_fk` FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`),
	CONSTRAINT `fk_sale_lines_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`),
	CONSTRAINT `fk_sale_lines_return_of_sale_lines_id_fk` FOREIGN KEY (`return_of`) REFERENCES `sale_lines`(`id`),
	CONSTRAINT `sale_lines_sale_line_no` UNIQUE(`sale_id`,`line_no`),
	CONSTRAINT "sale_lines_line_no_positive" CHECK(typeof("line_no") = 'integer' AND "line_no" > 0),
	CONSTRAINT "sale_lines_qty_positive" CHECK("qty" IS NULL OR (typeof("qty") = 'integer' AND "qty" > 0)),
	CONSTRAINT "sale_lines_amount_non_negative" CHECK(typeof("amount_c") = 'integer' AND "amount_c" >= 0),
	CONSTRAINT "sale_lines_cost_non_negative" CHECK("cost_c" IS NULL OR (typeof("cost_c") = 'integer' AND "cost_c" >= 0)),
	CONSTRAINT "sale_lines_restock_bool" CHECK(typeof("restock") = 'integer' AND "restock" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `sales` (
	`id` text PRIMARY KEY,
	`request_hash` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	`voided_at` integer,
	`voided_by` text,
	`source` text NOT NULL,
	`kind` text NOT NULL,
	`day` text NOT NULL,
	`replaces_id` text UNIQUE,
	CONSTRAINT `fk_sales_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_sales_voided_by_user_id_fk` FOREIGN KEY (`voided_by`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_sales_replaces_id_sales_id_fk` FOREIGN KEY (`replaces_id`) REFERENCES `sales`(`id`),
	CONSTRAINT "sales_source_valid" CHECK("source" IN ('app', 'import')),
	CONSTRAINT "sales_kind_valid" CHECK("kind" IN ('sale', 'return')),
	CONSTRAINT "sales_day_format" CHECK(length("day") = 10 AND "day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "sales_source_author_hash" CHECK(("source" = 'app' AND "created_by" IS NOT NULL AND "request_hash" IS NOT NULL AND length("request_hash") > 0) OR ("source" = 'import' AND "created_by" IS NULL AND "request_hash" IS NULL)),
	CONSTRAINT "sales_void_pair" CHECK(("voided_at" IS NULL AND "voided_by" IS NULL) OR ("voided_at" IS NOT NULL AND "voided_by" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `stock_counts` (
	`id` text PRIMARY KEY,
	`request_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`voided_at` integer,
	`voided_by` text,
	`item_id` text NOT NULL,
	`qty` integer NOT NULL,
	`counted_at` integer NOT NULL,
	CONSTRAINT `fk_stock_counts_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_stock_counts_voided_by_user_id_fk` FOREIGN KEY (`voided_by`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_stock_counts_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`),
	CONSTRAINT "stock_counts_request_hash_not_empty" CHECK(length("request_hash") > 0),
	CONSTRAINT "stock_counts_qty_non_negative" CHECK(typeof("qty") = 'integer' AND "qty" >= 0),
	CONSTRAINT "stock_counts_void_pair" CHECK(("voided_at" IS NULL AND "voided_by" IS NULL) OR ("voided_at" IS NOT NULL AND "voided_by" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `account` (
	`id` text PRIMARY KEY,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_account_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL UNIQUE,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	CONSTRAINT `fk_session_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`email` text NOT NULL UNIQUE,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `expenses_day_idx` ON `expenses` (`day`);--> statement-breakpoint
CREATE INDEX `restock_lines_item_id_idx` ON `restock_lines` (`item_id`);--> statement-breakpoint
CREATE INDEX `sale_lines_item_id_idx` ON `sale_lines` (`item_id`);--> statement-breakpoint
CREATE INDEX `sale_lines_return_of_idx` ON `sale_lines` (`return_of`);--> statement-breakpoint
CREATE INDEX `sales_day_idx` ON `sales` (`day`);--> statement-breakpoint
CREATE INDEX `stock_counts_item_counted_idx` ON `stock_counts` (`item_id`,`counted_at`);--> statement-breakpoint
CREATE INDEX `account_userId_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE INDEX `session_userId_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);