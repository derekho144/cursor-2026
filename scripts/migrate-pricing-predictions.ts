import fs from "node:fs/promises";
import mysql from "mysql2/promise";

const temporary = process.argv.includes("--verify-temporary");
const apply = process.argv.includes("--apply");
if (!temporary && !apply) throw new Error("Use --verify-temporary or --apply; no implicit database writes.");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const connection = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const sql = await fs.readFile(new URL("../drizzle/0075_pricing_prediction_evidence.sql", import.meta.url), "utf8");
  const statements = sql.replace(/--> statement-breakpoint/g, "").split(";").map(s => s.trim()).filter(Boolean);
  for (const statement of statements) {
    if (!/^\s*(?:--[^\n]*\n)*CREATE TABLE IF NOT EXISTS `pricing_(?:predictions|prediction_outcomes)`/.test(statement)) throw new Error("Unexpected non-additive migration statement");
    await connection.query(temporary ? statement.replace("CREATE TABLE IF NOT EXISTS", "CREATE TEMPORARY TABLE") : statement);
  }
  for (const table of ["pricing_predictions", "pricing_prediction_outcomes"]) {
    const [columns] = await connection.query(`SHOW COLUMNS FROM \`${table}\``);
    console.log(JSON.stringify({table,temporary,columns:(columns as any[]).map(c => ({name:c.Field,type:c.Type}))}));
  }
  // Temporary tables vanish on connection close; live mode never modifies quotes.
  console.log(temporary ? "Temporary MySQL SQL verification passed" : "Additive pricing migration completed");
} finally {
  await connection.end();
}
