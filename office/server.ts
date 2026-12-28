import { createServer } from "node:http";
import next from "next";
import { createClient } from "../src/anthropic/client.ts";
import { loadEnvFile } from "../src/env.ts";
import { openPath } from "../src/cli/ui.ts";
import { paths } from "../src/paths.ts";
import { settle } from "../src/setup.ts";
import { handler } from "./server/http.ts";
import { Office } from "./server/office.ts";

const dev = process.argv.includes("--dev");
const port = Number(process.env.PORT) || 4310;
const p = paths();
loadEnvFile(p.root);

const server = createServer();
const app = next({ dev, dir: import.meta.dirname, hostname: "localhost", port, httpServer: server });
await app.prepare();

const page = app.getRequestHandler();
const office = new Office({ client: createClient(), paths: p, openPath });
server.on("request", handler({ office, port: () => port, page: (req, res) => void page(req, res), dev }));
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${port} is taken. Is the office open already? If not, choose another one: PORT=4311 npm start` : e.message);
  process.exit(1);
});
// Not before the port is known to be free: another office may be open that still uses the files where they were.
server.on("listening", () => settle(p));
// Only this computer can reach it.
server.listen(port, "127.0.0.1", () => console.log(`The office is open at http://localhost:${port}\nCtrl-C closes it. A running session goes on.`));
