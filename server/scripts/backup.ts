import 'dotenv/config';
import path from 'node:path';
import { openDriveHubDatabase } from '../db.ts';

const handle = openDriveHubDatabase();
try {
  const result = handle.backupDatabase();
  console.log(
    JSON.stringify(
      {
        event: 'db.backup.complete',
        dbPath: handle.dbPath,
        backupFile: result.backupPath,
        backupAbsolutePath: path.join(handle.backupsDir, result.backupPath),
        sizeBytes: result.sizeBytes,
        createdAt: result.createdAt,
      },
      null,
      2
    )
  );
} finally {
  handle.close();
}
