// Only local development. Keep the demo API isolated from production.
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const dir = resolve(".local/dummy-api");
const ref = "e5c39b6b435e6fd6f93dd5639cb0c782aa9677f9";
const run = (command, args) =>
  execFileSync(command, args, { cwd: dir, stdio: "inherit" });
if (!existsSync(dir)) {
  execFileSync(
    "git",
    [
      "clone",
      "--no-checkout",
      "https://github.com/Order-Now-Kiosk/dummy-api.git",
      dir,
    ],
    { stdio: "inherit" },
  );
  run("git", ["checkout", "--detach", ref]);
}
if (
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: dir,
    encoding: "utf8",
  }).trim() !== ref
)
  throw Error("Unexpected dummy-api version");
if (!existsSync(resolve(dir, "dist/bridge.html"))) {
  execFileSync("npm ci --ignore-scripts", { cwd: dir, stdio: "inherit" });
  run(process.execPath, ["tools/build.mjs"]);
}
const { startServer } = await import(
  pathToFileURL(resolve(dir, "server.mjs")).href
);
await startServer({
  port: process.env.DUMMY_TEST ? 8793 : 8791,
  ...(process.env.DUMMY_TEST
    ? {
        dataFile: resolve(
          tmpdir(),
          "ordernow-manager-test-" + randomUUID() + ".json",
        ),
      }
    : {}),
  host: "127.0.0.1",
  quiet: true,
});
console.log(
  "Local dummy API http://127.0.0.1:" + (process.env.DUMMY_TEST ? 8793 : 8791),
);
