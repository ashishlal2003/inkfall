import { buildServer } from "./app";

const port = Number(process.env.PORT ?? 8080);
const server = await buildServer();
await server.listen(port);
console.log(`inkfall server listening on :${port} (ws path /ws, health /health)`);

const stop = async () => { await server.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
