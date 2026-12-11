-- Collapse any duplicate (platform, year, month) rows before enforcing uniqueness.
-- Keep the highest id (newest insert) per key.
DELETE ae
FROM `ad_expenses` ae
INNER JOIN `ad_expenses` newer
  ON ae.platform = newer.platform
 AND ae.year = newer.year
 AND ae.month = newer.month
 AND ae.id < newer.id;

CREATE UNIQUE INDEX `ad_expenses_platform_year_month_uidx`
  ON `ad_expenses` (`platform`, `year`, `month`);
