import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { guidedSchedule } from './guided.mjs';
import { buildPrompt, buildRepairPrompt, makeTask, verify } from './schedule.mjs';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: 'data/pilot' },
    host: { type: 'string', default: process.env.OLLAMA_HOST || 'http://127.0.0.1:11434' },
    model: { type: 'string', default: 'phi3:latest' },
    start: { type: 'string', default: '19' },
    tasks: { type: 'string', default: '10' },
    trials: { type: 'string', default: '3' },
    temperature: { type: 'string', default: '0.7' },
    assisted: { type: 'boolean', default: false },
    source: { type: 'string', default: 'data/pilot-assisted' },
    stride: { type: 'string', default: '1' },
  },
});

function integer(option, minimum) {
  const value = Number(values[option]);
  if (!/^\d+$/.test(values[option]) || !Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`--${option} must be an integer >= ${minimum}`);
  }
  return value;
}

function writeJsonl(path, rows) {
  writeFileSync(path, rows.map(row => `${JSON.stringify(row)}\n`).join(''));
}

function readJsonl(path) {
  return readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}

function newCounts() {
  return { attempts: 0, pass: 0, fail: 0, errors: 0, accepted: 0, duplicates: 0 };
}

function score(directory) {
  const rows = readJsonl(join(directory, 'raw.jsonl'));
  const config = JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8'));
  const summary = {
    plannedAttempts: config.plannedAttempts ?? config.tasks * config.trials,
    totals: newCounts(),
    byDifficulty: {},
    byTask: {},
    failureReasons: {},
  };
  const unique = new Set();
  const accepted = [];
  const rejected = [];
  for (const row of rows) {
    const { attemptId, task, error, raw } = row;
    const byTask = summary.byTask[task.id] ??= newCounts();
    const byDifficulty = summary.byDifficulty[task.difficulty] ??= newCounts();
    const counts = [summary.totals, byTask, byDifficulty];
    for (const count of counts) count.attempts++;
    if (error) {
      for (const count of counts) count.errors++;
      rejected.push({ attemptId, taskId: task.id, verdict: 'ERROR', error });
      continue;
    }

    const result = verify(task, raw);
    if (result.verdict === 'FAIL') {
      for (const count of counts) count.fail++;
      for (const code of new Set(result.reasons.map(reason => reason.code))) {
        summary.failureReasons[code] = (summary.failureReasons[code] ?? 0) + 1;
      }
      rejected.push({ attemptId, taskId: task.id, verdict: 'FAIL', reasons: result.reasons, raw });
      continue;
    }
    for (const count of counts) count.pass++;

    const key = JSON.stringify([task.id, result.response]);
    if (unique.has(key)) {
      for (const count of counts) count.duplicates++;
      rejected.push({ attemptId, taskId: task.id, verdict: 'PASS', reasons: [{ code: 'duplicate_schedule' }], raw });
      continue;
    }
    unique.add(key);
    for (const count of counts) count.accepted++;
    const sample = { attemptId, taskId: task.id, prompt: row.prompt, response: result.response };
    if (row.trace) sample.trace = row.trace;
    accepted.push(sample);
  }

  const { pass, fail } = summary.totals;
  summary.passRate = pass + fail ? pass / (pass + fail) : null;
  const tasks = Object.values(summary.byTask);
  summary.tasksWithPass = tasks.filter(task => task.pass > 0).length;
  summary.tasksWithPassAndFail = tasks.filter(task => task.pass > 0 && task.fail > 0).length;
  writeJsonl(join(directory, 'accepted.jsonl'), accepted);
  writeJsonl(join(directory, 'rejected.jsonl'), rejected);
  writeFileSync(join(directory, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ...summary.totals, passRate: summary.passRate, mixedTasks: summary.tasksWithPassAndFail }));
}

async function request(path, options = {}) {
  const base = values.host.includes('://') ? values.host : `http://${values.host}`;
  const response = await fetch(new URL(path, base), { ...options, signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Ollama HTTP ${response.status}: ${await response.text()}`);
  return response.json();
}

function answerSchema() {
  return {
    type: 'object',
    required: ['assignment'],
    additionalProperties: false,
    properties: {
      assignment: {
        type: 'array', minItems: 5, maxItems: 5,
        items: {
          type: 'object',
          required: ['group', 'room', 'slot'],
          additionalProperties: false,
          properties: {
            group: { type: 'string' },
            room: { type: 'string' },
            slot: { type: 'string' },
          },
        },
      },
    },
  };
}

async function modelConfig() {
  const temperature = Number(values.temperature);
  if (!values.temperature.trim() || !Number.isFinite(temperature) || temperature < 0) {
    throw new Error('--temperature must be a nonnegative number');
  }
  const tags = await request('/api/tags');
  const modelName = values.model.includes(':') ? values.model : `${values.model}:latest`;
  const model = tags.models.find(candidate => candidate.name === modelName);
  if (!model) throw new Error(`Model is not available locally: ${modelName}`);
  const { version } = await request('/api/version');
  return {
    model: model.name,
    digest: model.digest,
    ollamaVersion: version,
    options: { temperature, num_predict: 320, num_ctx: 2048 },
  };
}

async function complete(prompt, config, format, seed) {
  const result = await request('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model,
      prompt,
      stream: false,
      format,
      options: { ...config.options, seed },
    }),
  });
  if (typeof result.response !== 'string') throw new Error('Ollama response is missing generated text');
  return { raw: result.response, finish: result.done_reason ?? null };
}

async function oneAnswer(row, config) {
  return complete(row.prompt, config, config.format, row.inferenceSeed);
}

async function guidedAnswer(row, config) {
  row.trace = [];
  return guidedSchedule(row.task, row.trace, config.maxCalls, async ({ prompt, choices, call }) => {
    const schema = {
      type: 'object',
      required: ['pair'],
      additionalProperties: false,
      properties: { pair: { type: 'string', enum: choices } },
    };
    const seed = row.inferenceSeed * config.maxCalls + call;
    const { raw } = await complete(prompt, config, schema, seed);
    return raw;
  });
}

async function run(directory, config, rows, attempt = oneAnswer) {
  // A new directory keeps independent pilot runs from mixing their raw records.
  mkdirSync(directory);
  const rawPath = join(directory, 'raw.jsonl');
  writeFileSync(rawPath, '');
  writeFileSync(join(directory, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);

  for (const row of rows) {
    try {
      Object.assign(row, await attempt(row, config));
    } catch (error) {
      row.error = error.message;
    }
    appendFileSync(rawPath, `${JSON.stringify(row)}\n`);
    console.log(row.attemptId, row.error ? `ERROR ${row.error}` : verify(row.task, row.raw).verdict);
  }
  score(directory);
}

function* generateRows(start, tasks, trials, stride) {
  for (let index = 0; index < tasks; index++) {
    const seed = start + index * stride;
    const { task, reference } = makeTask(seed);
    if (verify(task, JSON.stringify(reference)).verdict !== 'PASS') {
      throw new Error(`Reference failed for ${task.id}`);
    }
    const prompt = buildPrompt(task, { candidates: values.assisted });
    for (let trial = 0; trial < trials; trial++) {
      const inferenceSeed = seed * trials + trial;
      yield { attemptId: `${task.id}-${trial + 1}`, task, prompt, inferenceSeed };
    }
  }
}

async function generate(directory, guided = false) {
  const start = integer('start', 0);
  const tasks = integer('tasks', 1);
  const trials = integer('trials', 1);
  const stride = integer('stride', 1);
  const lastSeed = start + (tasks - 1) * stride;
  const maxCalls = guided ? 9 : 1;
  if (((lastSeed + 1) * trials) * maxCalls - 1 > 2_147_483_647) {
    throw new Error('Task and inference seeds exceed the supported range');
  }
  const config = {
    ...await modelConfig(), start, tasks, trials, format: values.assisted ? answerSchema() : 'json',
  };
  if (values.assisted) config.candidateHints = true;
  if (stride !== 1) config.stride = stride;
  if (guided) {
    config.mode = 'guided';
    config.format = 'pair_enum_per_step';
    config.maxCalls = maxCalls;
    config.options.num_predict = 32;
  }
  await run(directory, config, generateRows(start, tasks, trials, stride), guided ? guidedAnswer : oneAnswer);
}

async function repair(directory) {
  const rows = [];
  for (const original of readJsonl(join(values.source, 'raw.jsonl'))) {
    const { attemptId, task, inferenceSeed, raw, error } = original;
    if (error || task.difficulty !== 'tight') continue;
    const result = verify(task, raw);
    if (result.verdict !== 'FAIL') continue;
    const sourceAttempt = { attemptId, raw, reasons: result.reasons };
    rows.push({
      attemptId: `${attemptId}-repair`, task, inferenceSeed, sourceAttempt,
      prompt: buildRepairPrompt(task, raw, result.reasons),
    });
  }
  if (!rows.length) throw new Error('Source has no completed FAIL attempts for tight tasks');
  const config = {
    ...await modelConfig(), format: answerSchema(), plannedAttempts: rows.length,
    mode: 'repair', source: values.source, difficulty: 'tight',
  };
  await run(directory, config, rows);
}

try {
  const [command] = positionals;
  if (command === 'generate' && positionals.length === 1) await generate(values.out);
  else if (command === 'guided' && positionals.length === 1) await generate(values.out, true);
  else if (command === 'repair' && positionals.length === 1) await repair(values.out);
  else if (command === 'score' && positionals.length === 1) score(values.out);
  else throw new Error('Usage: node lab/pilot.mjs <generate|guided|repair|score> --out <directory>');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
