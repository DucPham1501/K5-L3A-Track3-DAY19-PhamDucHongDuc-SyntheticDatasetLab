function choose(items, random) {
  return items[Math.floor(random() * items.length)];
}

export function makeTask(seed) {
  let state = seed >>> 0;
  function random() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  }

  const rooms = [
    { id: 'A', capacity: 12, projector: true },
    { id: 'B', capacity: 20, projector: false },
  ];
  const slots = ['S1', 'S2', 'S3'];
  const cells = slots.flatMap(slot => rooms.map(room => ({ room, slot })));
  const tight = seed % 2 === 1;
  const assignment = [];
  const groups = Array.from({ length: 5 }, (_, index) => {
    const group = `G${index + 1}`;
    const [{ room, slot }] = cells.splice(Math.floor(random() * cells.length), 1);
    assignment.push({ group, room: room.id, slot });
    const sizes = room.id === 'B' ? [8, 10, 14, 16, 18] : [6, 8, 10, 12];
    const size = tight ? choose(sizes, random) : choose([6, 8, 10, 12], random);
    const projector = room.projector && random() < (tight ? 0.8 : 0.4);
    const otherSlots = slots.filter(candidate => candidate !== slot);
    const available = tight && random() < 0.3
      ? [slot]
      : [slot, choose(otherSlots, random)].sort();
    return { id: group, size, projector, available: tight ? available : slots };
  });

  return {
    task: { id: `schedule-${seed}`, seed, difficulty: tight ? 'tight' : 'open', rooms, slots, groups },
    reference: { assignment },
  };
}

export function buildPrompt(task, { candidates = false } = {}) {
  const rooms = task.rooms.map(room =>
    `${room.id}: ${room.capacity} seats, projector ${room.projector ? 'yes' : 'no'}`);
  const groups = task.groups.map(group =>
    `${group.id}: ${group.size} people, projector required ${group.projector ? 'yes' : 'no'}, available ${group.available.join('/')}`);
  const hints = [];
  if (candidates) {
    hints.push('Choose one listed room-slot pair per group. Never reuse a pair. Start with groups that have fewer choices.');
    for (const { group, pairs } of candidatePairs(task)) {
      hints.push(`${group} choices: ${pairs.join(', ')}`);
    }
  }
  return [
    'Schedule the groups into rooms and time slots. Assign each group exactly once.',
    'Use only available slots. Check capacity and required projector. A room can host at most one group per slot.',
    `Rooms: ${rooms.join('; ')}.`,
    `Time slots: ${task.slots.join(', ')}.`,
    ...groups,
    ...hints,
    'Return one JSON object with the key "assignment". Its value is an array of five objects.',
    'Each object has exactly three string keys: "group", "room", "slot". Return JSON only.',
  ].join('\n');
}

export function allowedPositions(task, group) {
  const rooms = task.rooms.filter(room => room.capacity >= group.size && (!group.projector || room.projector));
  return group.available.flatMap(slot => rooms.map(room => ({ room: room.id, slot })));
}

function candidatePairs(task) {
  return task.groups.map(group => {
    const pairs = allowedPositions(task, group).map(({ room, slot }) => `${room}-${slot}`);
    return { group: group.id, pairs };
  });
}

export function buildRepairPrompt(task, raw, reasons) {
  const choices = candidatePairs(task).sort((a, b) => a.pairs.length - b.pairs.length);
  let previous = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.assignment)) previous = parsed.assignment;
  } catch {
    // Malformed attempts still get the allowed choices and the verifier's reason.
  }

  const occupied = new Set(previous.map(entry => `${entry?.room}-${entry?.slot}`));
  const cells = task.rooms.flatMap(room => task.slots.map(slot => `${room.id}-${slot}`));
  const free = cells.filter(cell => !occupied.has(cell));
  const feedback = reasons.map(reason => {
    if (reason.code !== 'room_conflict') return JSON.stringify(reason);
    const groups = previous.filter(entry => entry?.room === reason.room && entry?.slot === reason.slot);
    return `${reason.room}-${reason.slot} was used for ${groups.map(entry => entry.group).join(', ')}. Move enough groups to eliminate the collision.`;
  });

  return [
    'Repair the rejected schedule. Use each group exactly once and assign each group a different room-slot pair.',
    'Allowed choices, ordered from fewest to most:',
    ...choices.map(({ group, pairs }) => `${group}: ${pairs.join(', ')}`),
    `Rejected schedule: ${JSON.stringify(previous)}`,
    `Unused pairs in that schedule: ${free.join(', ') || 'none'}`,
    ...new Set(feedback),
    'Start by assigning groups with a single choice. Cross out each used pair for the other groups.',
    'If a group has no available pair, change an earlier group that has multiple choices. Use only listed choices.',
    'Check that all five chosen pairs are distinct before returning the full schedule.',
    'Return JSON only: one object with key "assignment", an array of five objects with string keys "group", "room", "slot".',
  ].join('\n');
}

function hasKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function verify(task, raw) {
  let answer;
  try {
    answer = JSON.parse(raw);
  } catch {
    return { verdict: 'FAIL', reasons: [{ code: 'invalid_json' }] };
  }
  if (!hasKeys(answer, ['assignment']) || !Array.isArray(answer.assignment)) {
    return { verdict: 'FAIL', reasons: [{ code: 'invalid_schema' }] };
  }

  const reasons = [];
  const seen = new Set();
  const occupied = new Set();
  for (const [index, entry] of answer.assignment.entries()) {
    const fields = ['group', 'room', 'slot'];
    if (!hasKeys(entry, fields) || fields.some(field => typeof entry[field] !== 'string')) {
      reasons.push({ code: 'invalid_entry', index });
      continue;
    }
    const { group: groupId, room: roomId, slot } = entry;
    const group = task.groups.find(candidate => candidate.id === groupId);
    const room = task.rooms.find(candidate => candidate.id === roomId);
    const knownSlot = task.slots.includes(slot);

    if (!group) reasons.push({ code: 'unknown_group', group: groupId });
    if (seen.has(groupId)) reasons.push({ code: 'duplicate_group', group: groupId });
    seen.add(groupId);
    if (!room) reasons.push({ code: 'unknown_room', room: roomId });
    if (!knownSlot) reasons.push({ code: 'unknown_slot', slot });
    if (group && knownSlot && !group.available.includes(slot)) {
      reasons.push({ code: 'unavailable_slot', group: groupId, slot });
    }
    if (room && group) {
      if (room.capacity < group.size) reasons.push({ code: 'capacity', group: groupId, room: roomId });
      if (group.projector && !room.projector) reasons.push({ code: 'projector', group: groupId, room: roomId });
    }
    if (room && knownSlot) {
      const cell = `${roomId}:${slot}`;
      if (occupied.has(cell)) reasons.push({ code: 'room_conflict', room: roomId, slot });
      occupied.add(cell);
    }
  }
  for (const group of task.groups) {
    if (!seen.has(group.id)) reasons.push({ code: 'missing_group', group: group.id });
  }
  if (reasons.length) return { verdict: 'FAIL', reasons };

  const assignment = answer.assignment.map(({ group, room, slot }) => ({ group, room, slot }));
  assignment.sort((a, b) => a.group.localeCompare(b.group));
  return { verdict: 'PASS', reasons: [], response: { assignment } };
}
