-- Detailed video-production crew roles; legacy crew columns remain supported.
ALTER TABLE `quotes` ADD COLUMN `crewLightingTechnicians` int NOT NULL DEFAULT 0;
ALTER TABLE `quotes` ADD COLUMN `crewLightingAssistants` int NOT NULL DEFAULT 0;
ALTER TABLE `quotes` ADD COLUMN `crewSoundRecordists` int NOT NULL DEFAULT 0;
ALTER TABLE `quotes` ADD COLUMN `crewSoundAssistants` int NOT NULL DEFAULT 0;
ALTER TABLE `quotes` ADD COLUMN `crewCameraAssistants` int NOT NULL DEFAULT 0;
ALTER TABLE `quotes` ADD COLUMN `crewDirectors` int NOT NULL DEFAULT 0;
ALTER TABLE `quotes` ADD COLUMN `crewAssistantDirectors` int NOT NULL DEFAULT 0;
ALTER TABLE `quotes` ADD COLUMN `crewSetAssistants` int NOT NULL DEFAULT 0;
