CREATE TABLE IF NOT EXISTS `pricing_prediction_outcomes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`prediction_id` int NOT NULL,
	`quote_id` int NOT NULL,
	`observed_at` timestamp(3) NOT NULL,
	`status` varchar(24) NOT NULL,
	`scope_matches` boolean NOT NULL,
	`actual_net` decimal(12,2) NOT NULL,
	`actual_total` decimal(12,2) NOT NULL,
	CONSTRAINT `pricing_prediction_outcomes_id` PRIMARY KEY(`id`),
	CONSTRAINT `pricing_prediction_outcomes_prediction_id_unique` UNIQUE(`prediction_id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `pricing_predictions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`quote_id` int NOT NULL,
	`captured_at` timestamp(3) NOT NULL,
	`rule_version` varchar(64) NOT NULL,
	`scope_fingerprint` varchar(64) NOT NULL,
	`input_json` json NOT NULL,
	`sample_quote_ids` json NOT NULL,
	`baseline_net` decimal(12,2),
	`predicted_net` decimal(12,2),
	`confidence` varchar(32) NOT NULL,
	`capture_status` varchar(24) NOT NULL,
	CONSTRAINT `pricing_predictions_id` PRIMARY KEY(`id`),
	CONSTRAINT `pricing_predictions_quote_id_unique` UNIQUE(`quote_id`)
);
