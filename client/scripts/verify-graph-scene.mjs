import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGraphScene } from '../src/lib/graphScene.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const memoryPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(here, '../../work/relationship-test/memory.json');

if (!fs.existsSync(memoryPath)) {
  console.error(`memory snapshot not found: ${memoryPath}`);
  process.exit(1);
}

const snapshot = JSON.parse(fs.readFileSync(memoryPath, 'utf8'));
const nodes = snapshot.nodes ?? [];
const edges = snapshot.edges ?? [];
const relationshipStates = snapshot.relationship_states ?? [];
const teamCount = nodes.filter((node) => node.kind === 'team').length;
const personCount = nodes.filter((node) => node.kind === 'person' && node.id !== 'person:owner').length;

const groupSize = new Map();
const personGroupCount = new Map();
for (const edge of edges) {
  if (edge.relation !== 'member_of' || edge.from === 'person:owner') continue;
  groupSize.set(edge.to, (groupSize.get(edge.to) ?? 0) + 1);
  personGroupCount.set(edge.from, (personGroupCount.get(edge.from) ?? 0) + 1);
}
const selectedGroup = [...nodes]
  .filter((node) => node.kind === 'team')
  .sort((a, b) => (groupSize.get(b.id) ?? 0) - (groupSize.get(a.id) ?? 0))[0];
const selectedPerson = [...nodes]
  .filter((node) => node.kind === 'person' && node.id !== 'person:owner')
  .sort((a, b) => (personGroupCount.get(b.id) ?? 0) - (personGroupCount.get(a.id) ?? 0))[0];

const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

function boxOf(node) {
  if (Array.isArray(node.size)) return { width: node.size[0], height: node.size[1] };
  if (typeof node.size === 'number') return { width: node.size, height: node.size };
  return { width: node.width ?? 0, height: node.height ?? 0 };
}

function overlaps(a, b, gap = 8) {
  const boxA = boxOf(a);
  const boxB = boxOf(b);
  return (
    Math.abs(a.x - b.x) < (boxA.width + boxB.width) / 2 + gap &&
    Math.abs(a.y - b.y) < (boxA.height + boxB.height) / 2 + gap
  );
}

const cases = [
  { view: 'owner', filter: 'all', selectedId: null, maxNodes: 120, maxEdges: 200 },
  { view: 'all', filter: 'all', selectedId: null, maxNodes: 100, maxEdges: 150 },
  { view: 'selected', filter: 'all', selectedId: selectedPerson?.id ?? null, maxNodes: 100, maxEdges: 150 },
  { view: 'selected', filter: 'all', selectedId: selectedGroup?.id ?? null, maxNodes: 100, maxEdges: 150 },
  { view: 'owner', filter: 'person', selectedId: null, maxNodes: 120, maxEdges: 200 },
  { view: 'owner', filter: 'team', selectedId: null, maxNodes: 120, maxEdges: 200 },
];

console.log(`snapshot: people=${personCount} groups=${teamCount} edges=${edges.length}`);
for (const item of cases) {
  const scene = buildGraphScene({
    nodes,
    edges,
    relationshipStates,
    view: item.view,
    filter: item.filter,
    selectedId: item.selectedId,
  });
  const label = `${item.view}/${item.filter}${item.selectedId ? `/${item.selectedId}` : ''}`;
  console.log(
    `${label}: nodes=${scene.nodes.length} edges=${scene.edges.length} groups=${scene.stats.groups} hiddenShared=${scene.stats.hiddenSharedEdges}`,
  );

  check(scene.nodes.length <= item.maxNodes, `${label} nodes ${scene.nodes.length} > ${item.maxNodes}`);
  check(scene.edges.length <= item.maxEdges, `${label} edges ${scene.edges.length} > ${item.maxEdges}`);
  check(
    scene.edges.every((edge) => edge.relation !== 'shared_group_with'),
    `${label} still contains shared_group_with edges`,
  );

  const personOccurrences = new Map();
  for (const node of scene.nodes) {
    if (!node.memoryId || !['person', 'member'].includes(node.kind)) continue;
    personOccurrences.set(node.memoryId, (personOccurrences.get(node.memoryId) ?? 0) + 1);
  }
  for (const [id, count] of personOccurrences) {
    check(count === 1, `${label} person ${id} rendered ${count} times`);
  }

  if (item.filter === 'team') {
    check(
      scene.nodes.every((node) => !['person', 'member'].includes(node.kind)),
      `${label} team filter contains people`,
    );
  }
  if (item.filter === 'person') {
    check(scene.nodes.every((node) => node.kind !== 'group'), `${label} person filter contains groups`);
  }

  const containers = scene.nodes.filter((node) => node.kind === 'group');
  for (let i = 0; i < containers.length; i += 1) {
    for (let j = i + 1; j < containers.length; j += 1) {
      check(!overlaps(containers[i], containers[j]), `${label} container overlap ${containers[i].id} / ${containers[j].id}`);
    }
  }
}

const allScene = buildGraphScene({
  nodes,
  edges,
  relationshipStates,
  view: 'all',
  filter: 'all',
  selectedId: null,
});
const allGroups = allScene.nodes.filter((node) => node.kind === 'group');
check(allGroups.length === teamCount, `all view shows ${allGroups.length}/${teamCount} groups`);
const megaGroupIds = new Set(
  nodes
    .filter((node) => node.kind === 'team' && Number(node.properties?.member_count ?? 0) > 120)
    .map((node) => node.id),
);
for (const megaId of megaGroupIds) {
  const memberNodes = allScene.nodes.filter((node) => node.kind === 'member' && node.groupId === megaId);
  check(memberNodes.length === 0, `mega group ${megaId} is expanded in all view`);
}

const deterministicA = buildGraphScene({
  nodes,
  edges,
  relationshipStates,
  view: 'owner',
  filter: 'all',
  selectedId: null,
});
const deterministicB = buildGraphScene({
  nodes,
  edges,
  relationshipStates,
  view: 'owner',
  filter: 'all',
  selectedId: null,
});
check(
  JSON.stringify(deterministicA.nodes.map((node) => [node.id, node.x, node.y])) ===
    JSON.stringify(deterministicB.nodes.map((node) => [node.id, node.x, node.y])),
  'owner layout is not deterministic',
);

const ownerScene = buildGraphScene({
  nodes,
  edges,
  relationshipStates,
  view: 'owner',
  filter: 'all',
  selectedId: null,
});
check(ownerScene.stats.hiddenSharedEdges > 0, 'owner view did not hide shared_group edges');
check(ownerScene.stats.collapsedGroups > 0, 'owner view has no collapsed groups');

if (failures.length > 0) {
  console.error(`FAILED (${failures.length})`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log('graph scene verification passed');
