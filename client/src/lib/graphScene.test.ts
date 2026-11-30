import { describe, expect, it } from 'vitest';
import { buildGraphScene } from './graphScene';
import type { MemoryEdge, MemoryNode, RelationshipDimensions } from './types';

function person(id: string, label: string, lastMessage = '2026-11-30T00:00:00Z'): MemoryNode {
  return {
    id,
    kind: 'person',
    label,
    properties: { last_message_at: lastMessage },
  };
}

function team(id: string, label: string, memberCount: number, lastMessage = '2026-11-30T00:00:00Z'): MemoryNode {
  return {
    id,
    kind: 'team',
    label,
    properties: { member_count: memberCount, last_message_at: lastMessage },
  };
}

function edge(id: string, from: string, to: string, relation: string, properties: Record<string, unknown> = {}): MemoryEdge {
  return {
    id,
    from,
    to,
    relation,
    confidence: 1,
    status: 'active',
    sources: ['test'],
    properties,
  };
}

const dimensions: RelationshipDimensions = {
  closeness: 0.8,
  trust: 0.9,
  warmth: 0.7,
  friction: 0.1,
  formality: 0.3,
  commitment_caution: 0.5,
  disclosure_boundary: 'normal',
  address_form: '你',
};

const owner = person('person:owner', '林锋');
const alice = person('person:alice', 'Alice', '2026-11-30T10:00:00Z');
const bob = person('person:bob', 'Bob', '2026-11-29T10:00:00Z');
const carol = person('person:carol', 'Carol', '2026-11-28T10:00:00Z');
const groupA = team('team:a', '项目 A', 3, '2026-11-30T09:00:00Z');
const groupB = team('team:b', '项目 B', 2, '2026-11-29T09:00:00Z');

const nodes = [owner, alice, bob, carol, groupA, groupB];
const edges = [
  edge('e1', alice.id, groupA.id, 'member_of', { member_role: '群主' }),
  edge('e2', bob.id, groupA.id, 'member_of'),
  edge('e3', carol.id, groupB.id, 'member_of'),
  edge('e4', 'person:owner', alice.id, 'direct_message'),
  edge('e5', alice.id, bob.id, 'shared_group_with'),
  edge('e6', alice.id, bob.id, 'collaborates_with'),
];

const relationshipStates = [{
  id: 'relationship:alice',
  observer_id: 'person:owner',
  target_id: 'person:alice',
  context_id: 'global',
  dimensions,
  confidence: 0.9,
  status: 'active',
  sources: ['test'],
  evidence: [],
  method: 'test',
  updated_at: '2026-11-30T00:00:00Z',
}];

describe('buildGraphScene', () => {
  it('人员视图只显示人员和本人相关边', () => {
    const scene = buildGraphScene({
      nodes,
      edges,
      relationshipStates,
      view: 'owner',
      filter: 'person',
    });

    expect(scene.nodes.some((node) => node.kind === 'group')).toBe(false);
    expect(scene.nodes.filter((node) => node.kind === 'person')).toHaveLength(3);
    expect(scene.edges.map((item) => item.id)).toContain('e4');
    expect(scene.edges.map((item) => item.id)).not.toContain('e5');
  });

  it('团队视图只显示群组气泡', () => {
    const scene = buildGraphScene({
      nodes,
      edges,
      view: 'owner',
      filter: 'team',
    });

    expect(scene.nodes.filter((node) => node.kind === 'group')).toHaveLength(2);
    expect(scene.nodes.some((node) => node.kind === 'person' || node.kind === 'member')).toBe(false);
    expect(scene.stats.groups).toBe(2);
  });

  it('本人视图默认展开非超大群成员', () => {
    const scene = buildGraphScene({
      nodes,
      edges,
      view: 'owner',
      filter: 'all',
    });

    expect(scene.expandedGroupIds).toEqual(expect.arrayContaining(['team:a', 'team:b']));
    expect(scene.nodes.some((node) => node.id === 'person:alice' && node.kind === 'member')).toBe(true);
    expect(scene.edges.some((item) => item.kind === 'group')).toBe(true);
  });

  it('显式展开集合覆盖默认展开行为', () => {
    const scene = buildGraphScene({
      nodes,
      edges,
      view: 'owner',
      filter: 'all',
      expandedGroupIds: [],
    });

    expect(scene.expandedGroupIds).toEqual([]);
    expect(scene.nodes.some((node) => node.kind === 'member')).toBe(false);
    expect(scene.stats.collapsedGroups).toBe(2);
  });

  it('选中人员时只保留其所属群并避免人物重复渲染', () => {
    const scene = buildGraphScene({
      nodes,
      edges,
      relationshipStates,
      view: 'selected',
      filter: 'all',
      selectedId: alice.id,
    });
    const personOccurrences = scene.nodes.filter((node) => node.memoryId === alice.id);

    expect(scene.nodes.some((node) => node.memoryId === groupA.id)).toBe(true);
    expect(scene.nodes.some((node) => node.memoryId === groupB.id)).toBe(false);
    expect(personOccurrences).toHaveLength(1);
    expect(personOccurrences[0]?.prominent).toBe(true);
  });

  it('选中群组时展示成员和群容器', () => {
    const scene = buildGraphScene({
      nodes,
      edges,
      view: 'selected',
      filter: 'all',
      selectedId: groupA.id,
    });

    expect(scene.nodes.some((node) => node.id === `container:${groupA.id}`)).toBe(true);
    expect(scene.nodes.some((node) => node.memoryId === alice.id && node.kind === 'member')).toBe(true);
    expect(scene.nodes.some((node) => node.memoryId === bob.id && node.kind === 'member')).toBe(true);
    expect(scene.nodes.some((node) => node.memoryId === groupB.id)).toBe(false);
  });

  it('全部视图把超大群折叠成气泡', () => {
    const mega = team('team:mega', '超大群', 500);
    const scene = buildGraphScene({
      nodes: [owner, mega],
      edges: [edge('m1', alice.id, mega.id, 'member_of')],
      view: 'all',
      filter: 'all',
    });
    const container = scene.nodes.find((node) => node.memoryId === mega.id);

    expect(container).toMatchObject({ kind: 'group', shape: 'circle' });
    expect(scene.nodes.some((node) => node.kind === 'member')).toBe(false);
  });

  it('统计共享群和成员边为隐藏边', () => {
    const scene = buildGraphScene({
      nodes,
      edges,
      view: 'owner',
      filter: 'all',
    });

    expect(scene.stats.hiddenSharedEdges).toBe(1);
    expect(scene.stats.hiddenMemberEdges).toBe(3);
  });

  it('相同输入生成确定性的节点位置', () => {
    const first = buildGraphScene({ nodes, edges, view: 'owner', filter: 'all' });
    const second = buildGraphScene({ nodes, edges, view: 'owner', filter: 'all' });
    expect(first.nodes.map(({ id, x, y }) => [id, x, y])).toEqual(
      second.nodes.map(({ id, x, y }) => [id, x, y]),
    );
  });

  it('人员视图限制大图人数并记录截断数量', () => {
    const manyPeople = Array.from({ length: 60 }, (_, index) => person(`person:${index}`, `人员 ${index}`));
    const scene = buildGraphScene({
      nodes: [owner, ...manyPeople],
      edges: [],
      view: 'owner',
      filter: 'person',
    });

    expect(scene.nodes.filter((node) => node.kind === 'person')).toHaveLength(48);
    expect(scene.stats.truncatedPeople).toBe(12);
  });
});
