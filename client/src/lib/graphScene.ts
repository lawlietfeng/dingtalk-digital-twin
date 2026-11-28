import type { MemoryEdge, MemoryNode, RelationshipState } from './types';

export type GraphViewMode = 'owner' | 'all' | 'selected';
export type GraphFilter = 'all' | 'person' | 'team';

export interface GraphSceneNode {
  id: string;
  shape: 'circle' | 'rect';
  kind: 'owner' | 'person' | 'member' | 'group';
  memoryId: string | null;
  label: string;
  fullLabel: string;
  x: number;
  y: number;
  size: number | [number, number];
  width?: number;
  height?: number;
  groupId?: string;
  badge?: string;
  badgeKind?: 'membership' | 'count';
  prominent?: boolean;
  [key: string]: unknown;
}

export interface GraphSceneEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  kind: 'direct' | 'group' | 'other';
  [key: string]: unknown;
}

export interface GraphSceneStats {
  visibleNodes: number;
  visibleEdges: number;
  people: number;
  groups: number;
  collapsedGroups: number;
  hiddenSharedEdges: number;
  hiddenMemberEdges: number;
  truncatedPeople: number;
  overflowContacts: number;
  hiddenGroups: number;
}

export interface GraphScene {
  nodes: GraphSceneNode[];
  edges: GraphSceneEdge[];
  expandedGroupIds: string[];
  stats: GraphSceneStats;
}

export interface BuildGraphSceneInput {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  relationshipStates?: RelationshipState[];
  view: GraphViewMode;
  filter: GraphFilter;
  selectedId?: string | null;
  expandedGroupIds?: Iterable<string>;
  showAllContacts?: boolean;
  showAllLabels?: boolean;
}

const OWNER_ID = 'person:owner';
const MEGA_GROUP_THRESHOLD = 120;
const DEFAULT_EXPANDED_GROUPS = 6;
const OWNER_MEMBER_LIMIT = 8;
const SELECTED_MEMBER_LIMIT = 12;
const MEGA_MEMBER_LIMIT = 24;
const UNGROUPED_LIMIT = 20;
const ALL_VIEW_PEOPLE = 12;
const PERSON_VIEW_LIMIT = 48;
const OWNER_GROUP_LIMIT = 12;

interface GroupEntry {
  node: MemoryNode;
  total: number;
  memberIds: string[];
  recency: number;
  mega: boolean;
  expanded: boolean;
  bubble: boolean;
  visibleMemberIds: string[];
  width: number;
  height: number;
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function timeOf(node: MemoryNode | undefined): number {
  const value = node?.properties?.last_message_at;
  if (typeof value !== 'string') return 0;
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
}

function shortLabel(value: string, limit = 9): string {
  const text = value.replace(/^工作通知[:：]/, '通知:').trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function relationshipScore(state: RelationshipState | undefined): number {
  if (!state) return 0;
  const d = state.dimensions;
  const affective = 0.45 * d.trust + 0.25 * d.closeness + 0.2 * d.warmth + 0.1 * (1 - d.friction);
  return Math.max(0, Math.min(1, state.confidence * affective));
}

function normalizeRecency(values: Map<string, number>): Map<string, number> {
  const times = [...values.values()].filter((value) => value > 0);
  if (times.length === 0) return new Map();
  const min = Math.min(...times);
  const max = Math.max(...times);
  const result = new Map<string, number>();
  for (const [id, value] of values) {
    result.set(id, max === min ? 0.5 : (value - min) / (max - min));
  }
  return result;
}

function ringPositions(
  items: Array<{ id: string; radius: number }>,
  minRadius: number,
  gap: number,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  let radius = minRadius;
  let index = 0;
  const maxRadius = items.reduce((max, item) => Math.max(max, item.radius), 0);
  const ringGap = Math.max(150, maxRadius * 2 + 18);
  while (index < items.length) {
    const capacity = Math.PI * 2 * radius;
    const ring: Array<{ id: string; radius: number }> = [];
    let used = 0;
    while (index < items.length) {
      const need = items[index].radius * 2 + gap;
      if (ring.length > 0 && used + need > capacity) break;
      ring.push(items[index]);
      used += need;
      index += 1;
    }
    let cursor = -Math.PI / 2;
    for (const item of ring) {
      const arc = item.radius * 2 + gap;
      const angle = cursor + arc / (2 * radius);
      positions.set(item.id, {
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
      });
      cursor += arc / radius;
    }
    radius += ringGap;
  }
  return positions;
}

function groupBubbleSize(memberCount: number): number {
  return Math.max(38, Math.min(64, 34 + Math.log2(Math.max(memberCount, 1)) * 3.2));
}

function containerSize(memberCount: number, expanded: boolean, mega: boolean): { width: number; height: number } {
  if (!expanded) {
    const width = 152 + Math.min(42, Math.log2(Math.max(memberCount, 1)) * 5);
    return { width, height: mega ? 68 : 64 };
  }
  const cols = Math.max(1, Math.min(4, memberCount));
  const rows = Math.max(1, Math.ceil(memberCount / 4));
  return {
    width: Math.max(152, cols * 38 + 28),
    height: Math.max(86, rows * 38 + 46),
  };
}

function chooseHomeGroup(
  personId: string,
  candidates: string[],
  groupById: Map<string, MemoryNode>,
  groupMembers: Map<string, string[]>,
  groupRecency: Map<string, number>,
  directContacts: Set<string>,
  roleByPair: Map<string, string>,
): string | null {
  if (candidates.length === 0) return null;
  let best: { groupId: string; score: number } | null = null;
  for (const groupId of candidates) {
    const group = groupById.get(groupId);
    if (!group) continue;
    const role = roleByPair.get(`${personId}|${groupId}`) ?? '';
    const roleScore = /群主|管理员|owner|admin|manager/i.test(role) ? 120 : 0;
    const total = Math.max(groupMembers.get(groupId)?.length ?? 0, Number(group.properties?.member_count ?? 0));
    const sizeScore = (1 - Math.min(total, 200) / 200) * 24;
    const recencyScore = (groupRecency.get(groupId) ?? 0) * 34;
    const directScore = directContacts.has(personId) ? 8 : 0;
    const tie = (stableHash(`${personId}|${groupId}`) % 1000) / 1000;
    const score = roleScore + sizeScore + recencyScore + directScore + tie;
    if (!best || score > best.score) best = { groupId, score };
  }
  return best?.groupId ?? null;
}

export function buildGraphScene(input: BuildGraphSceneInput): GraphScene {
  const { nodes, edges, relationshipStates = [], view, filter, selectedId } = input;
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const personNodes = nodes.filter((node) => node.kind === 'person');
  const personIds = new Set(personNodes.map((node) => node.id));
  const groupNodes = nodes.filter((node) => node.kind === 'team');
  const groupById = new Map(groupNodes.map((node) => [node.id, node]));

  const groupMembers = new Map<string, string[]>();
  const personGroups = new Map<string, string[]>();
  const roleByPair = new Map<string, string>();
  let hiddenSharedEdges = 0;
  let hiddenMemberEdges = 0;

  const directContacts = new Set<string>();
  for (const edge of edges) {
    if (edge.relation === 'direct_message') {
      if (edge.from === OWNER_ID) directContacts.add(edge.to);
      else if (edge.to === OWNER_ID) directContacts.add(edge.from);
    }
    if (edge.relation === 'shared_group_with') hiddenSharedEdges += 1;
    if (edge.relation !== 'member_of') continue;
    hiddenMemberEdges += 1;
    if (edge.from === OWNER_ID) continue;
    if (!personIds.has(edge.from) || !groupById.has(edge.to)) continue;
    const members = groupMembers.get(edge.to) ?? [];
    members.push(edge.from);
    groupMembers.set(edge.to, members);
    const groups = personGroups.get(edge.from) ?? [];
    groups.push(edge.to);
    personGroups.set(edge.from, groups);
    const role = edge.properties?.member_role;
    if (typeof role === 'string' && role.trim()) {
      roleByPair.set(`${edge.from}|${edge.to}`, role);
    }
  }

  const relationshipByTarget = new Map<string, RelationshipState>();
  for (const state of relationshipStates) {
    if (state.observer_id === OWNER_ID && state.context_id === 'global') {
      relationshipByTarget.set(state.target_id, state);
    }
  }

  const recencyRaw = new Map<string, number>();
  for (const node of personNodes) recencyRaw.set(node.id, timeOf(node));
  const recency = normalizeRecency(recencyRaw);
  const groupRecencyRaw = new Map<string, number>();
  for (const node of groupNodes) groupRecencyRaw.set(node.id, timeOf(node));
  const groupRecency = normalizeRecency(groupRecencyRaw);

  const scoreOf = (id: string): number => {
    const groups = personGroups.get(id)?.length ?? 0;
    return (
      relationshipScore(relationshipByTarget.get(id)) * 100 +
      (recency.get(id) ?? 0) * 24 +
      (directContacts.has(id) ? 18 : 0) +
      Math.min(groups, 6) * 3
    );
  };

  const homeGroup = new Map<string, string | null>();
  for (const person of personNodes) {
    if (person.id === OWNER_ID) continue;
    homeGroup.set(
      person.id,
      chooseHomeGroup(person.id, personGroups.get(person.id) ?? [], groupById, groupMembers, groupRecency, directContacts, roleByPair),
    );
  }

  const selectedPerson = selectedId && personIds.has(selectedId) && selectedId !== OWNER_ID ? selectedId : null;
  const selectedGroup = selectedId && groupById.has(selectedId) ? selectedId : null;
  const effectiveView: GraphViewMode = view === 'selected' && !selectedId ? 'owner' : view;

  let allowedGroups: string[] = [];
  if (filter !== 'person') {
    if (effectiveView === 'owner' || (effectiveView === 'selected' && selectedId === OWNER_ID)) {
      allowedGroups =
        filter === 'team'
          ? groupNodes.map((node) => node.id)
          : groupNodes
              .slice()
              .sort((left, right) => (groupRecency.get(right.id) ?? 0) - (groupRecency.get(left.id) ?? 0))
              .slice(0, OWNER_GROUP_LIMIT)
              .map((node) => node.id);
    } else if (effectiveView === 'all') {
      allowedGroups = groupNodes.map((node) => node.id);
    } else if (selectedGroup) {
      allowedGroups = [selectedGroup];
    } else if (selectedPerson) {
      allowedGroups = personGroups.get(selectedPerson) ?? [];
    }
  }
  const allowedGroupSet = new Set(allowedGroups);

  const explicitExpanded = input.expandedGroupIds ? new Set(input.expandedGroupIds) : null;
  const expanded = explicitExpanded ?? new Set<string>();
  if (!explicitExpanded) {
    if (effectiveView === 'owner' || (effectiveView === 'selected' && selectedId === OWNER_ID)) {
      const defaults = groupNodes
        .filter((group) => Math.max(Number(group.properties?.member_count ?? 0), groupMembers.get(group.id)?.length ?? 0) <= MEGA_GROUP_THRESHOLD)
        .sort((left, right) => timeOf(right) - timeOf(left))
        .slice(0, DEFAULT_EXPANDED_GROUPS)
        .map((group) => group.id);
      defaults.forEach((id) => expanded.add(id));
    }
    if (selectedGroup) expanded.add(selectedGroup);
    if (selectedPerson) {
      const home = homeGroup.get(selectedPerson);
      if (home) expanded.add(home);
    }
  }

  const groupEntries: GroupEntry[] = [] as GroupEntry[];
  for (const groupId of allowedGroups) {
    const group = groupById.get(groupId);
    if (!group) continue;
    const memberIds = (groupMembers.get(groupId) ?? []).filter((id) => id !== OWNER_ID);
    const total = Math.max(Number(group.properties?.member_count ?? 0), memberIds.length);
    const mega = total > MEGA_GROUP_THRESHOLD;
    const isExpanded = expanded.has(groupId) && filter !== 'team';
    let limit = effectiveView === 'selected' ? (mega ? MEGA_MEMBER_LIMIT : SELECTED_MEMBER_LIMIT) : OWNER_MEMBER_LIMIT;
    if (filter === 'team') limit = 0;
    const displayMemberIds = selectedGroup && effectiveView === 'selected'
      ? memberIds
      : memberIds.filter((id) => homeGroup.get(id) === groupId);
    const visibleMemberIds = isExpanded
      ? [...displayMemberIds].sort((left, right) => scoreOf(right) - scoreOf(left)).slice(0, limit)
      : [];
    const bubble = effectiveView === 'all' || filter === 'team';
    const size = bubble ? groupBubbleSize(total) : 0;
    const { width, height } = bubble
      ? { width: size, height: size }
      : containerSize(visibleMemberIds.length || (isExpanded ? 1 : 0), isExpanded, mega);
    groupEntries.push({
      node: group,
      total,
      memberIds,
      recency: groupRecency.get(groupId) ?? 0,
      mega,
      expanded: isExpanded,
      bubble,
      visibleMemberIds,
      width,
      height,
    });
  }

  const ungrouped = personNodes
    .filter((node) => node.id !== OWNER_ID && !homeGroup.get(node.id))
    .sort((left, right) => scoreOf(right.id) - scoreOf(left.id));
  let extraPeople: MemoryNode[] = [];
  if (filter === 'team') {
    extraPeople = [];
  } else if (filter === 'person') {
    extraPeople = [...personNodes]
      .filter((node) => node.id !== OWNER_ID)
      .sort((left, right) => scoreOf(right.id) - scoreOf(left.id))
      .slice(0, PERSON_VIEW_LIMIT);
    if (selectedPerson && !extraPeople.some((node) => node.id === selectedPerson)) {
      const node = nodeById.get(selectedPerson);
      if (node) extraPeople.unshift(node);
    }
  } else if (effectiveView === 'all') {
    extraPeople = [...personNodes]
      .filter((node) => node.id !== OWNER_ID)
      .sort((left, right) => scoreOf(right.id) - scoreOf(left.id))
      .slice(0, ALL_VIEW_PEOPLE);
  } else if (effectiveView === 'owner' || (effectiveView === 'selected' && selectedId === OWNER_ID)) {
    extraPeople = ungrouped.slice(0, input.showAllContacts ? ungrouped.length : UNGROUPED_LIMIT);
  } else if (selectedPerson && !homeGroup.get(selectedPerson)) {
    const node = nodeById.get(selectedPerson);
    if (node) extraPeople = [node];
  } else if (selectedPerson && homeGroup.get(selectedPerson) && !allowedGroupSet.has(homeGroup.get(selectedPerson) ?? '')) {
    const node = nodeById.get(selectedPerson);
    if (node) extraPeople = [node];
  }

  const visibleMemberTotal = groupEntries.reduce((sum, entry) => sum + entry.visibleMemberIds.length, 0);
  const truncatedPeople = Math.max(0, personNodes.length - 1 - extraPeople.length - visibleMemberTotal);

  const sceneNodes: GraphSceneNode[] = [];
  const owner = nodeById.get(OWNER_ID);
  if (owner) {
    sceneNodes.push({
      id: OWNER_ID,
      shape: 'circle',
      kind: 'owner',
      memoryId: OWNER_ID,
      label: '我',
      fullLabel: '我（本人）',
      x: 0,
      y: 0,
      size: 56,
      prominent: true,
    });
  }

  const extraIds = new Set(extraPeople.map((node) => node.id));
  extraPeople.forEach((node, index) => {
    const groups = personGroups.get(node.id)?.length ?? 0;
    sceneNodes.push({
      id: node.id,
      shape: 'circle',
      kind: 'person',
      memoryId: node.id,
      label:
        node.id === selectedPerson
          ? shortLabel(node.label, 10)
          : (input.showAllLabels || index < 8) && extraIds.has(node.id)
            ? shortLabel(node.label, 8)
            : '',
      fullLabel: node.label,
      x: 0,
      y: 0,
      size: node.id === selectedPerson ? 36 : 30,
      badge: groups > 1 ? `+${groups - 1}` : undefined,
      badgeKind: groups > 1 ? 'membership' : undefined,
      prominent: node.id === selectedPerson || directContacts.has(node.id),
    });
  });

  const peopleForRing = sceneNodes.filter((node) => node.kind === 'person');
  const peopleRing = ringPositions(
    peopleForRing
      .sort((left, right) => (left.memoryId ? scoreOf(right.memoryId ?? '') - scoreOf(left.memoryId ?? '') : 0))
      .map((node) => ({ id: node.id, radius: (typeof node.size === 'number' ? node.size : 30) / 2 })),
    130,
    18,
  );
  for (const node of sceneNodes) {
    const position = peopleRing.get(node.id);
    if (position) {
      node.x = position.x;
      node.y = position.y;
    }
  }

  const groupRingRadius = effectiveView === 'selected' || filter === 'team' ? 240 : 360;
  const groupRing = ringPositions(
    groupEntries
      .slice()
      .sort((left, right) => Number(right.expanded) - Number(left.expanded) || right.recency - left.recency || right.total - left.total)
      .map((entry) => ({ id: entry.node.id, radius: Math.hypot(entry.width, entry.height) / 2 })),
    groupRingRadius,
    18,
  );

  for (const entry of groupEntries) {
    const position = groupRing.get(entry.node.id) ?? { x: 0, y: 0 };
    const containerId = `container:${entry.node.id}`;
    if (entry.bubble) {
      sceneNodes.push({
        id: containerId,
        shape: 'circle',
        kind: 'group',
        memoryId: entry.node.id,
        label: shortLabel(entry.node.label, 6),
        fullLabel: `${entry.node.label}（${entry.total} 人）`,
        x: position.x,
        y: position.y,
        size: entry.width,
        groupId: entry.node.id,
        badge: String(entry.total),
        badgeKind: 'count',
        prominent: true,
      });
      continue;
    }
    sceneNodes.push({
      id: containerId,
      shape: 'rect',
      kind: 'group',
      memoryId: entry.node.id,
      label: `${shortLabel(entry.node.label, 8)} · ${entry.total}`,
      fullLabel: `${entry.node.label}（${entry.total} 人）`,
      x: position.x,
      y: position.y,
      size: [entry.width, entry.height],
      width: entry.width,
      height: entry.height,
      groupId: entry.node.id,
      badge: entry.total > entry.visibleMemberIds.length ? `+${entry.total - entry.visibleMemberIds.length}` : undefined,
      badgeKind: 'count',
      prominent: entry.expanded,
    });

    if (!entry.expanded || entry.visibleMemberIds.length === 0) continue;
    const cols = Math.max(1, Math.min(4, entry.visibleMemberIds.length));
    const left = position.x - ((cols - 1) * 38) / 2;
    const top = position.y - entry.height / 2 + 46;
    entry.visibleMemberIds.forEach((id, index) => {
      const node = nodeById.get(id);
      if (!node) return;
      const col = index % 4;
      const row = Math.floor(index / 4);
      const groups = personGroups.get(id)?.length ?? 0;
      sceneNodes.push({
        id,
        shape: 'circle',
        kind: 'member',
        memoryId: id,
        label: input.showAllLabels || selectedPerson === id ? shortLabel(node.label, 5) : '',
        fullLabel: node.label,
        x: left + col * 38,
        y: top + row * 38,
        size: selectedPerson === id ? 30 : 22,
        groupId: entry.node.id,
        badge: groups > 1 ? `+${groups - 1}` : undefined,
        badgeKind: groups > 1 ? 'membership' : undefined,
        prominent: index < 2 || selectedPerson === id,
      });
    });
  }

  const hiddenGroups = filter === 'person' || filter === 'team' || effectiveView !== 'owner'
    ? 0
    : Math.max(0, groupNodes.length - allowedGroups.length);
  const hasMoreContacts = effectiveView === 'owner' && !input.showAllContacts && ungrouped.length > UNGROUPED_LIMIT;
  const overflowContacts = hasMoreContacts ? ungrouped.length - UNGROUPED_LIMIT : 0;

  const sceneNodeIds = new Set(sceneNodes.map((node) => node.id));
  const renderedPeople = new Set(sceneNodes.filter((node) => node.memoryId && node.kind !== 'group').map((node) => node.memoryId as string));
  const sceneEdges: GraphSceneEdge[] = [];
  const seenEdges = new Set<string>();
  const pushEdge = (edge: GraphSceneEdge) => {
    if (seenEdges.has(edge.id)) return;
    if (!sceneNodeIds.has(edge.source) || !sceneNodeIds.has(edge.target)) return;
    seenEdges.add(edge.id);
    sceneEdges.push(edge);
  };

  for (const edge of edges) {
    if (edge.relation === 'member_of' || edge.relation === 'shared_group_with') continue;
    if (!renderedPeople.has(edge.from) || !renderedPeople.has(edge.to)) continue;
    pushEdge({
      id: edge.id,
      source: edge.from,
      target: edge.to,
      relation: edge.relation,
      kind: edge.relation === 'direct_message' ? 'direct' : 'other',
    });
  }

  if (filter !== 'person' && effectiveView !== 'all') {
    for (const entry of groupEntries.filter((item) => item.expanded)) {
      pushEdge({
        id: `edge:owner-container:${entry.node.id}`,
        source: OWNER_ID,
        target: `container:${entry.node.id}`,
        relation: 'member_of',
        kind: 'group',
      });
    }
  }

  const peopleCount = sceneNodes.filter((node) => node.kind === 'owner' || node.kind === 'person' || node.kind === 'member').length;
  const groupsCount = sceneNodes.filter((node) => node.kind === 'group').length;
  return {
    nodes: sceneNodes,
    edges: sceneEdges,
    expandedGroupIds: [...expanded],
    stats: {
      visibleNodes: sceneNodes.length,
      visibleEdges: sceneEdges.length,
      people: peopleCount,
      groups: groupsCount,
      collapsedGroups: groupEntries.filter((entry) => !entry.expanded).length,
      hiddenSharedEdges,
      hiddenMemberEdges,
      truncatedPeople,
      overflowContacts,
      hiddenGroups,
    },
  };
}
