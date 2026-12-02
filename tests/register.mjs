// Lets Node's type-stripping test runner resolve extensionless TS imports like Vite does.
import { register } from 'node:module';
register('./resolve-ts.mjs', import.meta.url);
