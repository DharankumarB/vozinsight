import { connectToDatabase, getMongoConnectionDiagnostics } from './config/database.js';
import { hydrateExportJobs, recoverInterruptedJobs } from './services/exportJob.store.js';
import app from './app.js';

const port = Number(process.env.PORT) || 5000;

async function startServer() {
  await connectToDatabase();
  console.log('Connected to MongoDB.');

  // Export jobs live on disk so a restart does not lose in-flight or finished
  // downloads. Anything still "processing" is marked failed rather than
  // hanging forever.
  const restored = await hydrateExportJobs();
  const recovered = recoverInterruptedJobs();
  if (restored > 0) console.log(`Restored ${restored} export job(s) from disk.`);
  if (recovered > 0) console.log(`Marked ${recovered} interrupted export job(s) as failed.`);

  app.listen(port, '0.0.0.0', () => {
    console.log(`VOZINSIGHT API listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((error) => {
  if (error.code === 'SERVER_CONFIGURATION_INVALID') {
    console.error(error.message);
  } else {
    console.error(
      'Failed to start VOZINSIGHT API. MongoDB connection diagnostics:',
      getMongoConnectionDiagnostics(error),
    );
  }
  process.exitCode = 1;
});
