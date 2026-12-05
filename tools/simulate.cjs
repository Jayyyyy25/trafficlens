// Run the same deterministic assignment and evidence builder used by the offline workspace.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const catalog = (input.spec || input).catalog;
const progress = event => process.stderr.write(JSON.stringify(event) + '\n');
const context = vm.createContext({ input, progress });
for (const file of ['network.js', 'model-parameters.js', 'model.js', 'reporter.js']) {
  const root = path.join(__dirname, '..');
  const code = file === 'network.js' && catalog === 'kl'
    ? 'const NETWORK = ' + fs.readFileSync(path.join(root, 'data/kuala-lumpur.json'), 'utf8')
    : fs.readFileSync(path.join(root, file), 'utf8');
  vm.runInContext(code, context, { filename: file });
}

let result;
if (input.operation === 'evidence') {
  result = vm.runInContext('briefingEvidence(input.primary, input.alternative)', context);
} else if (input.operation === 'compact') {
  const {spec, trips, targetIds, base, after, links, study, affectedDrivers, baselineTraffic} = vm.runInContext('simulate(input.spec, progress)', context);
  result = {
    spec, trips, targetIds, study, affectedDrivers, baselineTraffic,
    base: context.assignmentSummary(base), after: context.assignmentSummary(after),
    links: links.map(({id, name, before, after, delta}) => ({id, name, before, after, delta}))
  };
} else {
  result = vm.runInContext('simulate(input, progress)', context);
}
process.stdout.write(JSON.stringify(result));
