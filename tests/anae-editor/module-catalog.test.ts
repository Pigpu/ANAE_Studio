/**
 * M2-R-09 / M2-R-09a module catalog regression.
 *
 * The test reads the real registration entry (Studio baseDefinitions plus the
 * bundled waveform plugin) and checks four things:
 *   1. the public behavior catalog covers every registered module 1:1 by
 *      ID/version/family, and nothing else;
 *   2. the public catalog view (listModuleCatalog) answers exactly like the
 *      per-module public query (queryModuleBehavior), including run conditions
 *      and execution paths;
 *   3. a module without a numeric artifact is never reported as verified, every
 *      cited measurement resolves to an existing artifact whose value and
 *      tolerance match the record, and evidence belongs to the path that
 *      produced it (a measurement on one path never satisfies another path);
 *   4. a limited answer needs matching evidence and carries its scope, evidence
 *      IDs and limitations; a limited backend without a measurement stays
 *      unverified.
 *
 * Only public packages plus the editor's registration entry are imported; no
 * app-private renderer state is used.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import type {
  ModuleBehavior, NodeDefinition, PreviewSession, Result, SoundGraph,
} from '../../packages/contracts/src/index.ts';
import {
  builtinModuleBehaviors, createPreviewEngine, listModuleCatalog, queryModuleBehavior,
  type GraphQueryConditions,
} from '../../packages/sdk/src/index.ts';
import { baseNodeDefinitions } from '../../apps/anae-editor/src/engine.ts';
import { waveformPlugin } from '../../apps/anae-editor/src/oscillator-plugin.ts';

const backendId = 'webaudio';
const planBackendId = 'webaudio-plan';
const legacyPathId = 'legacy';
const planPathId = 'plan';
// The reviewed measurements cover offline rendering at 48 kHz in one channel.
const measuredConditions: GraphQueryConditions = { mode: 'offline', sampleRateHz: 48000, channels: 1 };
const definitions = baseNodeDefinitions();
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const artifacts = new Map<string, unknown>();

/** Modules with at least one numeric artifact: the two reviewed noise sources and the six baseline cases. */
const measuredModuleIds = [
  'anae.delay', 'anae.event-source', 'anae.gate', 'anae.gain', 'anae.lfo', 'anae.mixer',
  'anae.noise-burst', 'anae.sample-player', 'anae.sine', 'anae.white-noise',
].sort();

/** Every module the Studio registration entry exposes at M2-R-09. */
const registeredModuleIds = [
  'anae.bandpass', 'anae.compressor', 'anae.delay', 'anae.distortion', 'anae.event-source', 'anae.fm', 'anae.gain',
  'anae.gate', 'anae.highpass', 'anae.limiter', 'anae.lfo', 'anae.lowpass', 'anae.mixer',
  'anae.modal-resonator', 'anae.noise-burst', 'anae.notch', 'anae.pan', 'anae.parametric-eq',
  'anae.pink-noise', 'anae.reverb', 'anae.sample-player', 'anae.saturation', 'anae.sawtooth',
  'anae.sine', 'anae.square', 'anae.triangle', 'anae.white-noise',
].sort();

function definitionOf(moduleId: string, moduleVersion: string): NodeDefinition {
  const definition = definitions.find((item) => item.id === moduleId && item.version === moduleVersion);
  if (definition === undefined) throw new Error(`Missing definition ${moduleId}@${moduleVersion}.`);
  return definition;
}

function artifactJson(artifact: string): unknown {
  const cached = artifacts.get(artifact);
  if (cached !== undefined) return cached;
  const path = `${repoRoot}/${artifact}`;
  assert.ok(existsSync(path), `measured artifact must exist: ${artifact}`);
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  artifacts.set(artifact, parsed);
  return parsed;
}

function emptyGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'module-catalog-test', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }], nodes: [], connections: [], timeline: [], output: null,
  };
}

test('the registry exposes the 27 expected module ids on backend webaudio', () => {
  const listed = definitions.map((definition) => `${definition.id}@${definition.version}`).sort();
  assert.equal(definitions.length, 28);
  assert.deepEqual(listed, [
    ...registeredModuleIds.filter((id) => id !== 'anae.sample-player').map((id) => `${id}@0.1.0`),
    'anae.sample-player@0.1.0',
    'anae.sample-player@0.2.0',
  ].sort());
  assert.equal(new Set(definitions.map((definition) => definition.id)).size, 27);
});

test('the registry enumeration groups every module by its actual registration source', () => {
  // M1-06 correction: the enumeration JSON is the committed evidence behind the
  // matrix; it must derive the builtin/plugin split from the real registration
  // entry instead of a hardcoded threshold, and event-source must be builtin.
  const enumeration = artifactJson('tests/fixtures/handoff/anae-studio/registry-enumeration.json') as {
    registry: { builtinCount: number; bundledPluginCount: number; totalModules: number; builtinDefinitionCount: number; totalDefinitions: number };
    groups: { source: string; count: number; modules: string[] }[];
    reconciliation: Record<string, boolean | number>;
    modules: { id: string; version: string; source: string }[];
  };
  const pluginModules = waveformPlugin.manifest.modules;
  const pluginGroup = enumeration.groups.find((group) => group.source.includes('oscillator-plugin'));
  const builtinGroup = enumeration.groups.find((group) => group.source.includes('engine.ts'));
  assert.ok(pluginGroup, 'enumeration must carry the bundled plugin group');
  assert.ok(builtinGroup, 'enumeration must carry the baseDefinitions group');
  assert.deepEqual(
    [...pluginGroup!.modules].sort(),
    pluginModules.map((module) => `${module.id}@${module.version}`).sort(),
  );
  assert.equal(pluginGroup!.count, pluginModules.length);
  assert.equal(enumeration.registry.bundledPluginCount, pluginModules.length);
  const builtinIds = new Set(definitions.filter((definition) => !pluginModules.some((module) => module.id === definition.id))
    .map((definition) => definition.id));
  assert.equal(enumeration.registry.builtinCount, builtinIds.size);
  assert.equal(enumeration.registry.builtinDefinitionCount, definitions.length - pluginModules.length);
  assert.equal(enumeration.registry.totalModules, new Set(definitions.map((definition) => definition.id)).size);
  assert.equal(enumeration.registry.totalDefinitions, definitions.length);
  assert.deepEqual(
    enumeration.groups.flatMap((group) => group.modules).sort(),
    definitions.map((definition) => `${definition.id}@${definition.version}`).sort(),
  );
  assert.equal(enumeration.groups.reduce((total, group) => total + group.count, 0), new Set(definitions.map((definition) => definition.id)).size);
  assert.ok(!pluginGroup!.modules.some((entry) => entry.startsWith('anae.event-source@')));
  assert.ok(builtinGroup!.modules.includes('anae.event-source@0.1.0'));
  assert.equal(enumeration.modules.find((module) => module.id === 'anae.event-source')?.source,
    'apps/anae-editor/src/engine.ts#baseDefinitions');
  for (const key of [
    'groupCountsAddUp', 'pluginGroupMatchesManifest', 'everyModuleHasExactlyOneSource',
    'eventSourceIsBuiltin', 'moduleIdsDistinctWithinDefinitions', 'groupDefinitionsAddUp',
  ]) {
    assert.equal(enumeration.reconciliation[key], true, `reconciliation ${key}`);
  }
});

test('the behavior catalog covers the registry one-to-one by id, version and backend family', () => {
  const recordKeys = new Map(builtinModuleBehaviors.map((record) => [
    `${record.moduleId}@${record.moduleVersion}`, record,
  ]));
  assert.equal(recordKeys.size, builtinModuleBehaviors.length, 'no duplicate behavior records');
  assert.equal(builtinModuleBehaviors.length, definitions.length);

  for (const definition of definitions) {
    const key = `${definition.id}@${definition.version}`;
    const record = recordKeys.get(key);
    assert.ok(record !== undefined, `no behavior record for registered module ${key}`);
    if (record === undefined) continue;
    assert.equal(record.moduleId, definition.id);
    assert.equal(record.moduleVersion, definition.version);
    assert.ok(record.backends.some((backend) => backend.id === backendId), `${key} must list backend family ${backendId}`);
    assert.ok((record.executionPaths ?? []).length > 0, `${key} must declare its execution paths`);
  }

  const registeredKeys = new Set(definitions.map((definition) => `${definition.id}@${definition.version}`));
  for (const record of builtinModuleBehaviors) {
    assert.ok(registeredKeys.has(`${record.moduleId}@${record.moduleVersion}`),
      `behavior record ${record.moduleId}@${record.moduleVersion} is not a registered module`);
  }

  const catalog = listModuleCatalog(definitions, backendId, measuredConditions);
  assert.equal(catalog.entries.length, 28);
  assert.deepEqual(catalog.entries.map((entry) => `${entry.moduleId}@${entry.moduleVersion}`).sort(),
    [
      ...registeredModuleIds.filter((id) => id !== 'anae.sample-player').map((id) => `${id}@0.1.0`),
      'anae.sample-player@0.1.0',
      'anae.sample-player@0.2.0',
    ].sort());
  assert.ok(catalog.entries.every((entry) => entry.backendId === backendId));
});

test('every catalog port, parameter and timing reference matches its NodeDefinition', () => {
  const catalog = listModuleCatalog(definitions, backendId, measuredConditions);
  const parameterUnits = new Set(['Hz', 's', 'dB', 'linear', 'ratio', 'semitone', 'unitless']);
  const roles = new Set(['source', 'processor', 'modulator', 'router']);

  for (const entry of catalog.entries) {
    const definition = definitionOf(entry.moduleId, entry.moduleVersion);
    assert.deepEqual(entry.ports.inputs, definition.inputs, `${entry.moduleId} inputs`);
    assert.deepEqual(entry.ports.outputs, definition.outputs, `${entry.moduleId} outputs`);
    assert.deepEqual(entry.parameters, definition.parameters, `${entry.moduleId} parameters`);
    assert.deepEqual(entry.controlInputs, definition.inputs.filter((port) => port.kind === 'control').map((port) => port.id));
    assert.deepEqual(entry.eventInputs, definition.inputs.filter((port) => port.kind === 'event').map((port) => port.id));

    for (const parameter of definition.parameters) {
      assert.ok(parameterUnits.has(parameter.unit), `${entry.moduleId}.${parameter.id} unit ${parameter.unit}`);
      assert.ok(parameter.minimum <= parameter.default && parameter.default <= parameter.maximum,
        `${entry.moduleId}.${parameter.id} default outside its range`);
      assert.equal(typeof parameter.automatable, 'boolean');
    }

    const behavior = entry.behavior;
    assert.ok(behavior !== null, `${entry.moduleId} has no behavior record`);
    if (behavior === null) continue;
    assert.ok(roles.has(behavior.role), `${entry.moduleId} role ${behavior.role}`);
    assert.ok(behavior.output.range[0] <= behavior.output.range[1], `${entry.moduleId} output range order`);
    assert.ok(behavior.backends.every((backend) => backend.id === backendId), `${entry.moduleId} backend ids`);

    for (const portId of Object.keys(entry.controlTargets)) {
      assert.ok(definition.inputs.some((port) => port.id === portId && port.kind === 'control'),
        `${entry.moduleId} control target port ${portId} is not a control input`);
    }

    const start = behavior.timing.start;
    if (start.at === 'event') {
      assert.ok(definition.inputs.some((port) => port.id === start.portId && port.kind === 'event'),
        `${entry.moduleId} start event port ${start.portId}`);
    }
    const stop = behavior.timing.stop;
    if (stop.at === 'event') {
      assert.ok(definition.inputs.some((port) => port.id === stop.portId && port.kind === 'event'),
        `${entry.moduleId} stop event port ${stop.portId}`);
    }
    if (stop.at === 'parameter') {
      const parameter = definition.parameters.find((item) => item.id === stop.parameterId);
      assert.ok(parameter !== undefined, `${entry.moduleId} stop parameter ${stop.parameterId}`);
      if (parameter !== undefined) {
        assert.equal(stop.suggestedDefault, parameter.default);
        assert.equal(stop.minimum, parameter.minimum);
        assert.equal(stop.maximum, parameter.maximum);
      }
    }
  }

  // The gate's event ports and the gain's control target are the only declared ones today.
  const gate = catalog.entries.find((entry) => entry.moduleId === 'anae.gate');
  assert.deepEqual(gate?.eventInputs, ['open', 'close']);
  const gain = catalog.entries.find((entry) => entry.moduleId === 'anae.gain');
  assert.deepEqual(gain?.controlInputs, ['modulationIn']);
  assert.deepEqual(gain?.controlTargets, { modulationIn: ['gain'] });
});

test('a module without a numeric artifact is never verified', () => {
  const catalog = listModuleCatalog(definitions, backendId, measuredConditions);
  const measured = catalog.entries.filter((entry) => entry.measuredEvidenceCount > 0).map((entry) => entry.moduleId).sort();
  assert.deepEqual(measured, measuredModuleIds);

  for (const entry of catalog.entries) {
    const answer = queryModuleBehavior(builtinModuleBehaviors, definitions, entry.moduleId, entry.moduleVersion, backendId, measuredConditions);
    if (entry.measuredEvidenceCount === 0) {
      assert.notEqual(answer.status, 'verified', `${entry.moduleId} has no measurement and must not be verified`);
      assert.equal(entry.status, 'unverified', `${entry.moduleId} catalog status`);
      assert.equal(entry.unverifiedReason, 'no-matching-measurement', `${entry.moduleId} reason`);
    } else {
      // Measured modules are either verified or explicitly limited, and a
      // limited result must still name its evidence and measurement scope.
      assert.ok(answer.status === 'verified' || answer.status === 'limited',
        `${entry.moduleId} measured status is ${answer.status}`);
      assert.equal(entry.status, answer.status, `${entry.moduleId} catalog status`);
      assert.equal(entry.unverifiedReason, null);
      assert.ok(entry.evidenceIds.length > 0);
      assert.ok(entry.measuredScopes.length > 0);
      assert.ok(entry.measuredScopes.every((scope) => scope.path === planPathId));
    }
  }

  const measuredStatuses = catalog.entries
    .filter((entry) => entry.measuredEvidenceCount > 0)
    .map((entry) => `${entry.moduleId}:${entry.status}`)
    .sort();
  assert.deepEqual(measuredStatuses, measuredModuleIds.map((id) => `${id}:${id === 'anae.sample-player' ? 'limited' : 'verified'}`).sort());
});

test('execution paths are distinguished and evidence is never borrowed across paths', () => {
  // Positive: the plan adapter runtime id resolves to the plan path, which owns
  // the baseline measurements.
  const planAnswer = queryModuleBehavior(builtinModuleBehaviors, definitions, 'anae.sine', '0.1.0', planBackendId, measuredConditions);
  assert.equal(planAnswer.status, 'verified');
  if (planAnswer.status !== 'verified') return;
  assert.equal(planAnswer.path, planPathId);
  assert.ok(planAnswer.scope.length > 0);
  assert.ok(planAnswer.scope.every((scope) => scope.path === planPathId));
  assert.ok(planAnswer.executionPaths?.some((path) => path.id === planPathId && path.status === 'verified'));

  // Negative: the legacy renderer path has no measurement, so the same module
  // is unverified there even though the family has evidence on another path.
  const legacyAnswer = queryModuleBehavior(
    builtinModuleBehaviors, definitions, 'anae.sine', '0.1.0', backendId,
    { ...measuredConditions, path: legacyPathId },
  );
  assert.equal(legacyAnswer.status, 'unverified');
  if (legacyAnswer.status === 'unverified') {
    assert.equal(legacyAnswer.reason, 'path-not-covered');
    assert.ok(legacyAnswer.measuredScopes?.every((scope) => scope.path === planPathId));
  }

  // A registered but unmeasured module still answers for the plan runtime id as
  // unverified (no measurement), not as an unknown backend.
  const unmeasuredPlan = queryModuleBehavior(builtinModuleBehaviors, definitions, 'anae.lowpass', '0.1.0', planBackendId, measuredConditions);
  assert.equal(unmeasuredPlan.status, 'unverified');
  if (unmeasuredPlan.status === 'unverified') {
    assert.equal(unmeasuredPlan.reason, 'no-matching-measurement');
  }

  const catalog = listModuleCatalog(definitions, backendId, measuredConditions);
  const sine = catalog.entries.find((entry) => entry.moduleId === 'anae.sine');
  assert.ok(sine !== undefined);
  assert.deepEqual(sine?.executionPaths.map((path) => `${path.id}:${path.backendId}:${path.status}`), [
    `${legacyPathId}:webaudio:unverified`,
    `${planPathId}:webaudio-plan:verified`,
  ]);
  const lowpass = catalog.entries.find((entry) => entry.moduleId === 'anae.lowpass');
  assert.deepEqual(lowpass?.executionPaths.map((path) => `${path.id}:${path.status}`), [
    `${legacyPathId}:unverified`,
    `${planPathId}:unverified`,
  ]);

  // The catalog path summary splits the counts instead of collapsing them.
  const planSummary = catalog.summary.paths.find((path) => path.id === planPathId);
  const legacySummary = catalog.summary.paths.find((path) => path.id === legacyPathId);
  assert.deepEqual(planSummary, {
    id: planPathId, backendId: 'webaudio-plan', verified: 9, limited: 1, unverified: 18,
  });
  assert.deepEqual(legacySummary, {
    id: legacyPathId, backendId: 'webaudio', verified: 0, limited: 0, unverified: 28,
  });
});

test('a runtime backend id and an explicit path must select the same execution path', () => {
  const base = builtinModuleBehaviors.find((record) => record.moduleId === 'anae.sine');
  assert.ok(base !== undefined);
  if (base === undefined) return;
  const measured = base.evidence.filter((item): item is Extract<ModuleBehavior['evidence'][number], { kind: 'measured' }> => item.kind === 'measured');
  const planEvidence = measured.find((item) => item.path === planPathId);
  assert.ok(planEvidence !== undefined);
  if (planEvidence === undefined) return;
  const legacyEvidence = {
    ...planEvidence,
    id: 'fixture-legacy-measurement',
    path: legacyPathId,
  };
  const fixture: ModuleBehavior = {
    ...base,
    evidence: [...base.evidence, legacyEvidence],
    executionPaths: [
      { id: legacyPathId, familyId: backendId, backendId: 'webaudio', status: 'verified', limitations: [] },
      { id: planPathId, familyId: backendId, backendId: 'webaudio-plan', status: 'verified', limitations: [] },
    ],
  };
  const records = [fixture];
  const ask = (queryBackendId: string, path?: string) => queryModuleBehavior(
    records, definitions, 'anae.sine', '0.1.0', queryBackendId,
    { ...measuredConditions, ...(path === undefined ? {} : { path }) },
  );

  // Runtime id resolves its own path, with or without the matching explicit path.
  const planAlias = ask('webaudio-plan');
  assert.equal(planAlias.status, 'verified');
  if (planAlias.status === 'verified') {
    assert.equal(planAlias.path, planPathId);
    assert.deepEqual(planAlias.evidenceIds, [planEvidence.id]);
    assert.equal(planAlias.executionPaths?.length, 2);
  }
  const planAliasAgreeing = ask('webaudio-plan', planPathId);
  assert.equal(planAliasAgreeing.status, 'verified');
  if (planAliasAgreeing.status === 'verified') assert.equal(planAliasAgreeing.path, planPathId);

  // Conflict: the runtime id says plan, the explicit path says legacy. This
  // must be a located diagnostic, never a verified answer with mixed selectors.
  const conflict = ask('webaudio-plan', legacyPathId);
  assert.equal(conflict.status, 'unverified');
  if (conflict.status === 'unverified') {
    assert.equal(conflict.reason, 'path-conflict');
    assert.match(conflict.diagnostic ?? '', /webaudio-plan/);
    assert.match(conflict.diagnostic ?? '', /legacy/);
    assert.equal((conflict as { evidenceIds?: unknown }).evidenceIds, undefined);
  }

  // Family id plus an explicit path still selects either measured path.
  const familyLegacy = ask(backendId, legacyPathId);
  assert.equal(familyLegacy.status, 'verified');
  if (familyLegacy.status === 'verified') {
    assert.equal(familyLegacy.path, legacyPathId);
    assert.deepEqual(familyLegacy.evidenceIds, ['fixture-legacy-measurement']);
  }
  const familyPlan = ask(backendId, planPathId);
  assert.equal(familyPlan.status, 'verified');
  if (familyPlan.status === 'verified') assert.deepEqual(familyPlan.evidenceIds, [planEvidence.id]);

  // A family query without a path keeps the any-path answer.
  const familyAny = ask(backendId);
  assert.equal(familyAny.status, 'verified');

  // Conditions still scope each path independently.
  const realtime = queryModuleBehavior(records, definitions, 'anae.sine', '0.1.0', 'webaudio-plan', {
    mode: 'realtime', sampleRateHz: 48000, channels: 1, path: planPathId,
  });
  assert.equal(realtime.status, 'unverified');
  if (realtime.status === 'unverified') assert.equal(realtime.reason, 'scope-not-covered');

  // The catalog surfaces the conflict with its diagnostic instead of a status.
  const conflictCatalog = listModuleCatalog(
    definitions, 'webaudio-plan', { ...measuredConditions, path: legacyPathId }, records,
  );
  const conflictEntry = conflictCatalog.entries.find((entry) => entry.moduleId === 'anae.sine');
  assert.equal(conflictEntry?.status, 'unverified');
  assert.equal(conflictEntry?.unverifiedReason, 'path-conflict');
  assert.match(conflictEntry?.diagnostic ?? '', /selects execution path plan/);
  const agreeingCatalog = listModuleCatalog(definitions, backendId, { ...measuredConditions, path: legacyPathId }, records);
  const agreeingEntry = agreeingCatalog.entries.find((entry) => entry.moduleId === 'anae.sine');
  assert.equal(agreeingEntry?.status, 'verified');
});

test('a limited answer needs matching evidence and reports its scope and limitations', () => {
  // Positive: an injected record that has matching plan-path measurements but
  // declares the backend limited still answers with evidence, scope and the
  // declared limitations.
  const gateRecord = builtinModuleBehaviors.find((record) => record.moduleId === 'anae.gate');
  assert.ok(gateRecord !== undefined);
  const limitedRecord: ModuleBehavior = {
    ...gateRecord!,
    backends: [{ id: backendId, status: 'limited', limitations: ['fixture limitation: event payload data is unsupported'] }],
  };
  const gate = queryModuleBehavior([limitedRecord], definitions, 'anae.gate', '0.1.0', planBackendId, measuredConditions);
  assert.equal(gate.status, 'limited');
  if (gate.status !== 'limited') return;
  assert.equal(gate.path, planPathId);
  assert.ok(gate.evidenceIds.length > 0);
  assert.ok(gate.scope.length > 0);
  assert.ok(gate.scope.every((scope) => scope.path === planPathId));
  assert.ok(gate.limitations.some((line) => line.includes('fixture limitation')));

  // Negative: a limited backend without a matching measurement stays
  // unverified; limitations alone never promote a module to limited.
  const lowpass = queryModuleBehavior(builtinModuleBehaviors, definitions, 'anae.lowpass', '0.1.0', planBackendId, measuredConditions);
  assert.equal(lowpass.status, 'unverified');
  if (lowpass.status === 'unverified') {
    assert.equal(lowpass.reason, 'no-matching-measurement');
  }

  // Conditions still scope a limited answer; realtime is not covered.
  const realtime = queryModuleBehavior(
    [limitedRecord], definitions, 'anae.gate', '0.1.0', planBackendId,
    { mode: 'realtime', sampleRateHz: 48000, channels: 1 },
  );
  assert.equal(realtime.status, 'unverified');
  if (realtime.status === 'unverified') assert.equal(realtime.reason, 'scope-not-covered');
});

test('run conditions scope the catalog the same way they scope the direct query', () => {
  const realtime = listModuleCatalog(definitions, backendId, { mode: 'realtime', sampleRateHz: 48000, channels: 1 });
  assert.equal(realtime.summary.verified, 0);
  for (const entry of realtime.entries) {
    assert.equal(entry.status, 'unverified');
    assert.ok(entry.unverifiedReason === 'scope-not-covered' || entry.unverifiedReason === 'no-matching-measurement');
  }

  const stereo = listModuleCatalog(definitions, backendId, { mode: 'offline', sampleRateHz: 48000, channels: 2 });
  assert.equal(stereo.summary.verified, 0);
  const otherRate = listModuleCatalog(definitions, backendId, { mode: 'offline', sampleRateHz: 44100, channels: 1 });
  assert.equal(otherRate.summary.verified, 0);
  const otherBackend = listModuleCatalog(definitions, 'native');
  assert.equal(otherBackend.summary.verified, 0);
  assert.ok(otherBackend.entries.every((entry) => entry.status === 'unverified' && entry.unverifiedReason === 'backend-not-listed'));
});

test('listModuleCatalog answers exactly like per-module queryModuleBehavior', () => {
  const catalog = listModuleCatalog(definitions, backendId, measuredConditions);
  assert.deepEqual(catalog.conditions, measuredConditions);
  assert.equal(catalog.summary.total, catalog.entries.length);
  assert.equal(catalog.summary.verified, catalog.entries.filter((entry) => entry.status === 'verified').length);
  assert.equal(catalog.summary.limited, catalog.entries.filter((entry) => entry.status === 'limited').length);
  assert.equal(catalog.summary.unverified, catalog.entries.filter((entry) => entry.status === 'unverified').length);
  assert.equal(catalog.summary.measured, catalog.entries.filter((entry) => entry.measuredEvidenceCount > 0).length);

  for (const entry of catalog.entries) {
    const direct = queryModuleBehavior(builtinModuleBehaviors, definitions, entry.moduleId, entry.moduleVersion, backendId, measuredConditions);
    assert.equal(entry.status, direct.status, entry.moduleId);
    if (direct.status === 'verified' || direct.status === 'limited') {
      assert.deepEqual(entry.evidenceIds, direct.evidenceIds, entry.moduleId);
      assert.equal(entry.unverifiedReason, null);
      assert.deepEqual(entry.measuredScopes, direct.scope, entry.moduleId);
    }
    if (direct.status === 'unverified') {
      assert.equal(entry.unverifiedReason, direct.reason, entry.moduleId);
    }
    const directBehavior = direct.status === 'unknown-module' || direct.status === 'unknown-version' ? null : direct.behavior;
    assert.deepEqual(entry.behavior, directBehavior ?? null, entry.moduleId);
  }
});

test('measured evidence resolves to an existing artifact, records its path and matches the traceable value', () => {
  const ids = new Set<string>();
  const derivedCases = artifactJson('tests/fixtures/handoff/anae-studio/measured-cases.json') as {
    provenance: { backendId: string; mode: string; sampleRateHz: number; channels: number; renderer: string };
    cases: { id: string; moduleId: string; metric: string; value: number; tolerance: number; sourceCaseId: string }[];
  };
  assert.equal(derivedCases.provenance.backendId, backendId);
  assert.equal(derivedCases.provenance.mode, 'offline');
  assert.equal(derivedCases.provenance.sampleRateHz, 48000);
  assert.equal(derivedCases.provenance.channels, 1);
  assert.match(derivedCases.provenance.renderer, /plan adapter/);

  const measured = builtinModuleBehaviors.flatMap((record) => record.evidence
    .filter((item): item is Extract<ModuleBehavior['evidence'][number], { kind: 'measured' }> => item.kind === 'measured'));
  assert.ok(measured.length >= 16, `expected the reviewed catalog to cite measurements, got ${measured.length}`);

  for (const evidence of measured) {
    assert.ok(!ids.has(evidence.id), `duplicate measured evidence id ${evidence.id}`);
    ids.add(evidence.id);
    assert.equal(evidence.backendId, backendId);
    assert.equal(evidence.path, planPathId, `${evidence.id} must name the execution path that produced it`);
    assert.equal(evidence.mode, 'offline');
    assert.equal(evidence.sampleRateHz, 48000);
    assert.equal(evidence.channels, 1);
    artifactJson(evidence.artifact);
    if (evidence.artifact === 'tests/fixtures/handoff/anae-studio/measured-cases.json') {
      const derived = derivedCases.cases.find((item) => item.id === evidence.caseId);
      assert.ok(derived !== undefined, `derived case ${evidence.caseId} missing`);
      if (derived !== undefined) {
        assert.equal(evidence.field, derived.metric);
        assert.equal(evidence.value, derived.value);
        assert.equal(evidence.tolerance, derived.tolerance);
        assert.ok(definitionOf(derived.moduleId, '0.1.0').id === derived.moduleId);
      }
    }
  }

  // The derived values themselves are checked against the baseline result file.
  const baseline = artifactJson('tests/fixtures/handoff/anae-studio/baseline-results.json') as {
    cases: { id: string; passed: boolean; observed: Record<string, unknown> }[];
  };
  for (const derived of derivedCases.cases) {
    const sourceCase = baseline.cases.find((item) => item.id === derived.sourceCaseId);
    assert.ok(sourceCase !== undefined, `baseline case ${derived.sourceCaseId} missing`);
    assert.equal(sourceCase?.passed, true);
  }
});

test('catalog answers are detached and frozen copies', () => {
  const catalog = listModuleCatalog(definitions, backendId, measuredConditions);
  const entry = catalog.entries.find((item) => item.moduleId === 'anae.gain');
  assert.ok(entry !== undefined);
  assert.throws(() => { (entry.ports.inputs as unknown as { id: string }[]).push({ id: 'extra' }); }, TypeError);
  assert.throws(() => { (entry.parameters as unknown as { default: number }[])[0]!.default = 1; }, TypeError);
  assert.throws(() => { (entry as { status: string }).status = 'limited'; }, TypeError);
  assert.throws(() => { (catalog.summary as { verified: number }).verified = 26; }, TypeError);
  assert.throws(() => { (entry.executionPaths as unknown as { status: string }[])[0]!.status = 'verified'; }, TypeError);
  assert.throws(() => { (catalog.summary.paths as unknown as { verified: number }[])[0]!.verified = 26; }, TypeError);
  const behavior = entry.behavior;
  assert.ok(behavior !== null);
  assert.throws(() => { (behavior as { moduleId: string }).moduleId = 'anae.other'; }, TypeError);

  const again = listModuleCatalog(definitions, backendId, measuredConditions);
  assert.deepEqual(again, catalog);
  assert.notEqual(again, catalog);
});

test('an external consumer reaches the same catalog through the public SDK listModules', async () => {
  const core = createAnaeCore(emptyGraph(), definitions);
  assert.ok(core.ok, JSON.stringify(core.ok ? undefined : core.error));
  if (!core.ok) return;
  const renderer = {
    async startPreview(): Promise<Result<PreviewSession>> {
      return { ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', message: 'listModules only' } };
    },
  };
  const engine = createPreviewEngine(core.value, renderer);
  const listed = await engine.listModules();
  assert.ok(listed.ok, JSON.stringify(listed.ok ? undefined : listed.error));
  if (!listed.ok) return;
  assert.equal(listed.value.length, 28);
  assert.deepEqual(listModuleCatalog(listed.value, backendId, measuredConditions),
    listModuleCatalog(definitions, backendId, measuredConditions));
});

test('the M3-first-batch and M2-R key modules are present with the documented state', () => {
  const catalog = listModuleCatalog(definitions, backendId, measuredConditions);
  const byId = new Map(catalog.entries.map((entry) => [entry.moduleId, entry]));
  const expected: Record<string, { status: string; role: string }> = {
    'anae.sine': { status: 'verified', role: 'source' },
    'anae.noise-burst': { status: 'verified', role: 'source' },
    'anae.white-noise': { status: 'verified', role: 'source' },
    'anae.lowpass': { status: 'unverified', role: 'processor' },
    'anae.distortion': { status: 'unverified', role: 'processor' },
    'anae.reverb': { status: 'unverified', role: 'processor' },
    'anae.gain': { status: 'verified', role: 'processor' },
    'anae.lfo': { status: 'verified', role: 'modulator' },
    'anae.gate': { status: 'verified', role: 'processor' },
    'anae.event-source': { status: 'verified', role: 'source' },
    'anae.mixer': { status: 'verified', role: 'router' },
    'anae.pan': { status: 'unverified', role: 'processor' },
    'anae.sample-player': { status: 'limited', role: 'source' },
    'anae.delay': { status: 'verified', role: 'processor' },
    'anae.fm': { status: 'unverified', role: 'source' },
    'anae.pink-noise': { status: 'unverified', role: 'source' },
    'anae.triangle': { status: 'unverified', role: 'source' },
    'anae.square': { status: 'unverified', role: 'source' },
    'anae.sawtooth': { status: 'unverified', role: 'source' },
  };
  for (const [moduleId, state] of Object.entries(expected)) {
    const entry = byId.get(moduleId);
    assert.ok(entry !== undefined, `${moduleId} missing from the catalog`);
    assert.equal(entry.status, state.status, `${moduleId} status`);
    assert.equal(entry.role, state.role, `${moduleId} role`);
  }
  // Unknown ids and versions keep their own query states; the catalog only lists registered modules.
  assert.equal(queryModuleBehavior(builtinModuleBehaviors, definitions, 'anae.absent', '0.1.0', backendId).status, 'unknown-module');
  assert.equal(queryModuleBehavior(builtinModuleBehaviors, definitions, 'anae.sine', '0.2.0', backendId).status, 'unknown-version');
  // An unknown runtime backend id is still reported as not listed.
  const native = queryModuleBehavior(builtinModuleBehaviors, definitions, 'anae.sine', '0.1.0', 'native');
  assert.equal(native.status, 'unverified');
  if (native.status === 'unverified') assert.equal(native.reason, 'backend-not-listed');
});