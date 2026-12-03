import assert from 'node:assert/strict';
import test from 'node:test';
import { guidedSchedule } from './guided.mjs';
import { buildPrompt, buildRepairPrompt, makeTask, verify } from './schedule.mjs';

const { task, reference } = makeTask(20);
const grade = (candidate, instance = task) => verify(instance, JSON.stringify(candidate));
const codes = result => result.reasons.map(reason => reason.code);

test('seeded tasks are repeatable with valid reference schedules', () => {
  for (let seed = 0; seed < 200; seed++) {
    const sample = makeTask(seed);
    assert.deepEqual(makeTask(seed), sample);
    assert.equal(grade(sample.reference, sample.task).verdict, 'PASS');
  }
  assert.doesNotMatch(buildPrompt(task), /reference|assignment sequence/i);
});

test('a different feasible schedule passes', () => {
  const alternative = structuredClone(reference);
  const pair = alternative.assignment.filter(entry => entry.room === 'A').slice(0, 2);
  [pair[0].slot, pair[1].slot] = [pair[1].slot, pair[0].slot];
  assert.notDeepEqual(alternative, reference);
  assert.equal(grade(alternative).verdict, 'PASS');
});

test('five rows can still repeat a group and omit another', () => {
  const candidate = structuredClone(reference);
  candidate.assignment[1].group = candidate.assignment[0].group;
  const result = grade(candidate);
  assert.equal(result.verdict, 'FAIL');
  assert.ok(codes(result).includes('duplicate_group'));
  assert.ok(codes(result).includes('missing_group'));
});

test('distinct groups cannot use the same room and slot', () => {
  const candidate = structuredClone(reference);
  const first = candidate.assignment[0];
  Object.assign(candidate.assignment[1], { room: first.room, slot: first.slot });
  assert.ok(codes(grade(candidate)).includes('room_conflict'));
});

test('repair feedback names the conflicting groups and handles malformed attempts', () => {
  const candidate = structuredClone(reference);
  const [first, second] = candidate.assignment;
  Object.assign(second, { room: first.room, slot: first.slot });
  const raw = JSON.stringify(candidate);
  const feedback = buildRepairPrompt(task, raw, verify(task, raw).reasons);
  assert.ok(feedback.includes(`${first.room}-${first.slot} was used for ${first.group}, ${second.group}`));
  assert.ok(feedback.includes('Unused pairs in that schedule:'));
  assert.ok(buildRepairPrompt(task, 'bad JSON', verify(task, 'bad JSON').reasons).includes('invalid_json'));
});

test('capacity, equipment and group availability are each enforced', () => {
  const instance = structuredClone(task);
  const entry = reference.assignment.find(item => item.room === 'B');
  const group = instance.groups.find(item => item.id === entry.group);
  group.size = 21;
  group.projector = true;
  group.available = instance.slots.filter(slot => slot !== entry.slot);
  const result = grade(reference, instance);
  assert.equal(result.verdict, 'FAIL');
  assert.deepEqual([...codes(result)].sort(), ['capacity', 'projector', 'unavailable_slot']);
});

test('unknown IDs and invalid values are rejected', () => {
  const candidate = structuredClone(reference);
  candidate.assignment[0] = { group: 'G999', room: 'C', slot: 'S9' };
  candidate.assignment[1].slot = null;
  const result = grade(candidate);
  for (const code of ['unknown_group', 'unknown_room', 'unknown_slot', 'invalid_entry']) {
    assert.ok(codes(result).includes(code));
  }
});

test('empty, prefixed and multiple answers fail closed', () => {
  const answer = JSON.stringify(reference);
  for (const raw of ['', `ANSWER: ${answer}`, `${answer}\n${answer}`]) {
    assert.deepEqual(codes(verify(task, raw)), ['invalid_json']);
  }
  assert.deepEqual(codes(grade({ ...reference, claimedPass: true })), ['invalid_schema']);
  assert.equal(grade({ assignment: [] }).verdict, 'FAIL');
});

const branchingTask = {
  rooms: [{ id: 'A', capacity: 10, projector: true }],
  slots: ['S1', 'S2', 'S3', 'S4'],
  groups: [['S1', 'S2'], ['S1', 'S3'], ['S1', 'S3'], ['S2', 'S4']]
    .map((available, index) => ({ id: `G${index + 1}`, size: 5, projector: false, available })),
};

const chooseFirst = async ({ choices }) => JSON.stringify({ pair: choices[0] });

test('guided scheduling rolls back a dead end and validates the completed schedule', async () => {
  const trace = [];
  const result = await guidedSchedule(branchingTask, trace, 9, chooseFirst);
  assert.equal(result.finish, 'complete');
  assert.ok(trace.some(step => step.type === 'backtrack' && step.group === 'G1' && step.pair === 'A-S1'));
  assert.equal(verify(branchingTask, result.raw).verdict, 'PASS');
});

test('guided scheduling honors the call budget and rejects an unlisted action', async () => {
  const trace = [];
  const partial = await guidedSchedule(branchingTask, trace, 1, chooseFirst);
  assert.equal(partial.finish, 'budget');
  assert.equal(trace.filter(step => step.type === 'choice').length, 1);
  assert.equal(verify(branchingTask, partial.raw).verdict, 'FAIL');
  const invalid = await guidedSchedule(branchingTask, [], 9, async () => '{"pair":"B-S1"}');
  assert.deepEqual(JSON.parse(invalid.raw), { assignment: [] });
});
