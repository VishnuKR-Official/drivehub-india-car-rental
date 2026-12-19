import 'dotenv/config';
import { openDriveHubDatabase } from '../db.ts';

const handle = openDriveHubDatabase();
try {
  const health = handle.checkHealth();
  const tableRow = handle.db
    .prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .get() as { count?: number } | undefined;
  const indexRow = handle.db
    .prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
    .get() as { count?: number } | undefined;

  console.log(
    JSON.stringify(
      {
        event: 'db.migrate.complete',
        ok: health.ok,
        dbPath: handle.dbPath,
        schemaVersion: health.schemaVersion,
        uploadsWritable: health.uploadsWritable,
        tableCount: Number(tableRow?.count || 0),
        indexCount: Number(indexRow?.count || 0),
        error: health.error,
      },
      null,
      2
    )
  );

  if (!health.ok) {
    process.exitCode = 1;
  }
} finally {
  handle.close();
}
