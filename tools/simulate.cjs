// Run the same deterministic assignment and evidence builder used by the offline workspace.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const context = vm.createContext({ input });
for (const file of ['network.js', 'model-parameters.js', 'model.js', 'reporter.js']) {
  const code = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  vm.runInContext(code, context, { filename: file });
}

let result;
if (input.operation === 'evidence') {
  result = vm.runInContext('briefingEvidence(input.primary, input.alternative)', context);
} else if (input.operation === 'compact') {
  const {spec, trips, targetIds, base, after, links} = vm.runInContext('simulate(input.spec)', context);
  result = {
    spec, trips, targetIds, base: context.assignmentSummary(base), after: context.assignmentSummary(after),
    links: links.map(({id, name, before, after, delta}) => ({id, name, before, after, delta}))
  };
} else {
  result = vm.runInContext('simulate(input)', context);
}
process.stdout.write(JSON.stringify(result));
