// Run the same deterministic assignment used by the offline workspace.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const spec = JSON.parse(fs.readFileSync(0, 'utf8'));
const context = vm.createContext({ spec });
for (const file of ['network.js', 'model-parameters.js', 'model.js']) {
  const code = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  vm.runInContext(code, context, { filename: file });
}
const result = vm.runInContext('simulate(spec)', context);
process.stdout.write(JSON.stringify(result));
