import { allowedPositions } from './schedule.mjs';

const positionKey = ({ room, slot }) => `${room}-${slot}`;

export async function guidedSchedule(task, trace, maxCalls, choose) {
  const domains = task.groups.map(group => ({ group: group.id, positions: allowedPositions(task, group) }));
  let calls = 0;
  let best = [];

  async function visit(assignment) {
    if (assignment.length > best.length) best = assignment;
    if (assignment.length === domains.length) return assignment;

    const scheduled = new Set(assignment.map(entry => entry.group));
    const used = new Set(assignment.map(positionKey));
    const pending = domains.filter(domain => !scheduled.has(domain.group))
      .map(({ group, positions }) => ({ group, positions: positions.filter(position => !used.has(positionKey(position))) }));
    pending.sort((a, b) => a.positions.length - b.positions.length);
    const [next] = pending;
    if (next.positions.length === 0) return null;

    let candidates = next.positions;
    while (candidates.length && calls < maxCalls) {
      const choices = candidates.map(positionKey);
      const prompt = [
        'Select one room-time pair for the current group. Different groups need different pairs.',
        `Already assigned: ${JSON.stringify(assignment)}`,
        `Current group ${next.group}: ${choices.join(', ')}`,
        ...pending.slice(1).map(({ group, positions }) => `${group} still needs one of ${positions.map(positionKey).join(', ')}`),
        'Return one JSON object with key "pair". Preserve pairs that the remaining groups need.',
      ].join('\n');
      const step = { type: 'choice', group: next.group, options: choices, prompt };
      trace.push(step);
      const raw = await choose({ prompt, choices, call: calls++ });
      step.raw = raw;

      let answer;
      try {
        answer = JSON.parse(raw);
      } catch {
        return null;
      }
      const selected = candidates.find(position => positionKey(position) === answer?.pair);
      if (!selected || Object.keys(answer).length !== 1) return null;
      step.selected = answer.pair;
      const continued = await visit([...assignment, { group: next.group, ...selected }]);
      if (continued) return continued;

      trace.push({ type: 'backtrack', group: next.group, pair: answer.pair });
      candidates = candidates.filter(position => position !== selected);
    }
    return null;
  }

  const completed = await visit([]);
  return {
    raw: JSON.stringify({ assignment: completed ?? best }),
    finish: completed ? 'complete' : calls >= maxCalls ? 'budget' : 'incomplete',
  };
}
