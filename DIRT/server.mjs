import { startStandaloneServer } from './blockbench clone/server.mjs';

const port = Number(process.env.PORT) || 3000;

startStandaloneServer({
  host: '0.0.0.0',
  port,
}).then(({ port: actualPort, getGameRoot }) => {
  const root = getGameRoot();
  console.log(`Reality Forge server listening on http://0.0.0.0:${actualPort}`);
  console.log(root ? `Game root: ${root}` : 'Workspace: Standalone File Mode');
}).catch((err) => {
  console.error('Failed to start server on port ' + port + ':', err);
  process.exit(1);
});
