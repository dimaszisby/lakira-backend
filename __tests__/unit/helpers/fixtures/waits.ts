/** A process that runs until it is asked to stop, for entry-process.test.ts. */
const waiting = setInterval(() => {}, 1_000);
process.on("SIGTERM", () => {
  clearInterval(waiting);
  process.stdout.write("stopped\n");
  process.exitCode = 7;
});
process.stdout.write("waiting\n");
