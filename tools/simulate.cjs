// Run the same deterministic assignment used by the offline workspace.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const context = vm.createContext({ input });
for (const file of ['network.js', 'model.js', 'reporter.js']) {
  const code = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  vm.runInContext(code, context, { filename: file });
}
const result = vm.runInContext(
  input.operation === 'evidence'
    ? 'briefingEvidence(input.primary, input.alternative)'
    : 'simulate(input)',
  context
);
process.stdout.write(JSON.stringify(result));
