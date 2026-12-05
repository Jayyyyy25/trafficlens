// Scope corrections in offline conversations must preserve the intended intervention.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = vm.createContext({assert});
for (const file of ['network.js','model-parameters.js','model.js','planning.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context,{filename:file});
}
vm.runInContext(`
  const catalogue = {streetIds:Object.keys(SEGMENTS).filter(id => id.startsWith('street:'))};
  const plan = text => offlinePlan(text,catalogue);
  const lookup = 'Which roads are near a landmark?';
  assert.match(plan(lookup).answer,/localhost/i);
  assert.match(offlinePlan(lookup,{...catalogue,landmarkLookup:true}).answer,/which (?:named )?(?:place|landmark)/i);
  const alor = 'block:182295691-0', whole = 'street:Jalan Alor';
  const event = 'Could we use Jalan Alor for a marathon on Saturday midday?';
  const reply = (question, answer) => question + '\\nReviewer: Please clarify.\\nPlanner: ' + answer;
  const clarification = plan('Close a single block of Jalan Imbi on weekends.');
  assert.ok(clarification.clarification, 'A single unspecified Imbi block needs clarification');
  assert.equal(plan(reply(event,'No cars on that block.')).spec.segment,alor);
  assert.equal(plan(reply(event,'Close the entire street.')).spec.segment,whole);
  assert.equal(plan(reply('Close one block of Jalan Alor on weekends.','I mean all of Jalan Alor.')).spec.segment,whole);
  assert.equal(plan(reply('Close a single block of Jalan Imbi on weekends.','The entire street.')).spec.segment,'street:Jalan Imbi');
  assert.equal(plan('Close Jalan Alor on weekends.').spec.segment,whole);
  assert.equal(plan('Close block:182295691-0. On Saturday.').spec.segment,alor);
  assert.equal(plan('Close segment 182295691-0 on Saturday.').spec.segment,'182295691-0');
  assert.equal(plan('Close Jalan Alor between Changkat Bukit Bintang and junction 4058166354 on Saturday.').spec.segment,alor);
  const oneBlock = 'Close one block of Jalan Alor on Saturday.';
  assert.equal(plan(reply(oneBlock,'Close the whole of Jalan Alor.')).spec.segment,whole);
  assert.ok(plan(reply(oneBlock,'Close the whole of Jalan Unlisted.')).clarification);
  const limits = 'between Changkat Bukit Bintang and junction 4058166354';
  assert.equal(plan(reply(oneBlock,limits)).spec.segment,alor);
  assert.equal(plan(reply(oneBlock,'Changkat Bukit Bintang to junction 4058166354.')).spec.segment,alor);
  assert.ok(plan(reply(oneBlock,'From Jalan Imbi to Jalan Bukit Bintang.')).clarification);
  assert.ok(plan(reply(oneBlock,'Jalan Imbi to Jalan Bukit Bintang.')).clarification);
  assert.ok(plan(reply('Close all of Jalan Alor on Saturday.','Only the stretch near Changkat Bukit Bintang.')).clarification);
  const bounded = 'Close Jalan Alor '+limits+' on Saturday.';
  assert.deepEqual(plan(reply(bounded,'The entire street.')).spec,{segment:whole,change:'closure',period:'weekend'});
  assert.deepEqual(plan(reply(bounded,'All of Jalan Alor.')).spec,{segment:whole,change:'closure',period:'weekend'});
  assert.deepEqual(plan(reply(bounded,'The whole of Jalan Imbi.')).spec,{segment:'street:Jalan Imbi',change:'closure',period:'weekend'});
  assert.ok(plan('Close Jalan Alor eastbound on Saturday.').clarification);
`,context);
console.log('Validated offline whole-street, block, segment ID, and bounded-scope clarification paths.');
