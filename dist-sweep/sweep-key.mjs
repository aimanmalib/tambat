// Entry point of the key sweep (docs/SWEEP.md). Built by npm run build:sweep; the code is in sweep-key.min.mjs.
import { run } from './sweep-key.min.mjs';
process.exitCode = await run(process.argv.slice(2));
