import { connectToDatabase, getMongoConnectionDiagnostics } from './config/database.js';
import app from './app.js';

const port = Number(process.env.PORT) || 5000;

async function startServer() {
  await connectToDatabase();
  console.log('Connected to MongoDB.');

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
