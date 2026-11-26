import { useEffect, useRef } from 'react';
import { Graph } from '@antv/g6';
import type { MemoryEdge, MemoryNode } from '../lib/types';

export interface GraphActions {
  fit: () => void;
  focus: (id: string) => void;
}

interface GraphCanvasProps {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  theme: 'light' | 'dark';
  selectedId: string | null;
  onSelect: (node: MemoryNode | null) => void;
  onReady?: (actions: GraphActions) => void;
}

interface Palette {
  personFill: string;
  personStroke: string;
  groupFill: string;
  groupStroke: string;
  ownerFill: string;
  ownerStroke: string;
  ownerLabel: string;
  labelFill: string;
  labelBg: string;
  edge: string;
  edgeGroup: string;
  ink: string;
}

function paletteFor(theme: 'light' | 'dark'): Palette {
  if (theme === 'dark') {
    return {
      personFill: 'rgba(95, 156, 188, 0.52)',
      personStroke: 'rgba(164, 211, 230, 0.8)',
      groupFill: 'rgba(140, 197, 168, 0.44)',
      groupStroke: 'rgba(169, 216, 191, 0.72)',
      ownerFill: '#6fa8c5',
      ownerStroke: '#a4d3e6',
      ownerLabel: '#102127',
      labelFill: '#eaf4f4',
      labelBg: 'rgba(16, 27, 32, 0.82)',
      edge: 'rgba(164, 211, 230, 0.26)',
      edgeGroup: 'rgba(169, 216, 191, 0.24)',
      ink: '#eaf4f4',
    };
  }
  return {
    personFill: 'rgba(95, 156, 188, 0.3)',
    personStroke: 'rgba(63, 120, 152, 0.55)',
    groupFill: 'rgba(140, 197, 168, 0.32)',
    groupStroke: 'rgba(79, 132, 104, 0.5)',
    ownerFill: '#5f9cbc',
    ownerStroke: '#3f7898',
    ownerLabel: '#f8fcfd',
    labelFill: '#24363a',
    labelBg: 'rgba(251, 254, 253, 0.88)',
    edge: 'rgba(63, 120, 152, 0.24)',
    edgeGroup: 'rgba(79, 132, 104, 0.22)',
    ink: '#24363a',
  };
}

function nodeKind(node: MemoryNode): 'owner' | 'person' | 'team' {
  if (node.id === 'person:owner') return 'owner';
  return node.kind === 'team' ? 'team' : 'person';
}

function sizeFor(node: MemoryNode): number {
  const kind = nodeKind(node);
  if (kind === 'owner') return 64;
  if (kind === 'team') {
    const members = Number(node.properties?.member_count ?? 0);
    return Math.max(34, Math.min(52, 30 + Math.log10(Math.max(members, 1)) * 16));
  }
  return 36;
}

function shortLabel(value: string): string {
  const text = value.replace(/^工作通知[:：]/, '通知:');
  return text.length > 10 ? `${text.slice(0, 10)}…` : text;
}

function recencyOf(node: MemoryNode): number {
  const value = node.properties?.last_message_at;
  if (typeof value !== 'string') return 0;
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
}

function ringPositions(nodes: MemoryNode[]): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const owner = nodes.find((node) => node.id === 'person:owner');
  if (owner) positions.set(owner.id, { x: 0, y: 0 });

  const people = nodes.filter((node) => node.kind === 'person' && node.id !== owner?.id);
  people.forEach((node, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / Math.max(people.length, 1);
    positions.set(node.id, { x: Math.cos(angle) * 195, y: Math.sin(angle) * 115 });
  });

  const groups = nodes.filter((node) => node.kind === 'team');
  const ringCount = groups.length > 60 ? 3 : groups.length > 24 ? 2 : 1;
  const perRing = Math.ceil(groups.length / Math.max(ringCount, 1));
  groups.forEach((node, index) => {
    const ring = Math.floor(index / perRing);
    const indexInRing = index % perRing;
    const countInRing = Math.min(perRing, groups.length - ring * perRing);
    const angle =
      -Math.PI / 2 +
      (indexInRing * Math.PI * 2) / Math.max(countInRing, 1) +
      ring * 0.22;
    const radiusX = 340 + ring * 75;
    const radiusY = 185 + ring * 45;
    positions.set(node.id, { x: Math.cos(angle) * radiusX, y: Math.sin(angle) * radiusY });
  });

  return positions;
}

function toGraphData(nodes: MemoryNode[], edges: MemoryEdge[]) {
  const allowed = new Set(nodes.map((node) => node.id));
  const positions = ringPositions(nodes);
  const prominent = new Set<string>();
  nodes
    .filter((node) => node.kind === 'person' && node.id !== 'person:owner')
    .sort((a, b) => recencyOf(b) - recencyOf(a))
    .slice(0, 12)
    .forEach((node) => prominent.add(node.id));
  nodes
    .filter((node) => node.kind === 'team')
    .sort((a, b) => recencyOf(b) - recencyOf(a))
    .slice(0, 8)
    .forEach((node) => prominent.add(node.id));
  nodes
    .filter((node) => node.kind === 'team' && Number(node.properties?.member_count ?? 0) >= 50)
    .forEach((node) => prominent.add(node.id));
  const personPlacement = new Map<string, 'top' | 'bottom'>();
  nodes
    .filter((node) => node.kind === 'person')
    .forEach((node, index) => personPlacement.set(node.id, index % 2 === 0 ? 'top' : 'bottom'));
  return {
    nodes: nodes.map((node) => ({
      id: node.id,
      style: positions.get(node.id) ?? { x: 0, y: 0 },
      data: {
        kind: nodeKind(node),
        label: nodeKind(node) === 'owner'
          ? '我'
          : nodeKind(node) === 'person' || prominent.has(node.id)
            ? shortLabel(node.label)
            : '',
        fullLabel: nodeKind(node) === 'owner' ? '我（本人）' : node.label,
        placement: personPlacement.get(node.id) ?? 'bottom',
        size: sizeFor(node),
        memberCount: node.properties?.member_count ?? null,
        lastMessageAt: node.properties?.last_message_at ?? null,
        conversationType: node.properties?.conversation_type ?? null,
        groupType: node.properties?.group_type ?? null,
      },
    })),
    edges: edges
      .filter((edge) => allowed.has(edge.from) && allowed.has(edge.to))
      .map((edge) => ({
        id: edge.id,
        source: edge.from,
        target: edge.to,
        data: { relation: edge.relation },
      })),
  };
}

export function GraphCanvas({ nodes, edges, theme, selectedId, onSelect, onReady }: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<Graph | null>(null);
  const nodeMapRef = useRef(new Map<string, MemoryNode>());
  const selectRef = useRef(onSelect);

  useEffect(() => {
    selectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    nodeMapRef.current = new Map(nodes.map((node) => [node.id, node]));
  }, [nodes]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const palette = paletteFor(theme);

    let disposed = false;
    let rendering = false;
    const graph = new Graph({
      container,
      autoResize: true,
      background: 'transparent',
      data: toGraphData(nodes, edges),

      node: {
        type: 'circle',
        style: {
          size: (datum: any) => datum.data?.size ?? 36,
          fill: (datum: any) => {
            const kind = datum.data?.kind;
            if (kind === 'owner') return palette.ownerFill;
            return kind === 'team' ? palette.groupFill : palette.personFill;
          },
          stroke: (datum: any) => {
            const kind = datum.data?.kind;
            if (kind === 'owner') return palette.ownerStroke;
            return kind === 'team' ? palette.groupStroke : palette.personStroke;
          },
          lineWidth: 1.2,
          shadowColor: palette.personStroke,
          shadowBlur: 10,
          labelText: (datum: any) => datum.data?.label ?? '',
          labelFill: (datum: any) =>
            datum.data?.kind === 'owner' ? palette.ownerLabel : palette.labelFill,
          labelFontSize: (datum: any) => (datum.data?.kind === 'owner' ? 16 : 12),
          labelFontWeight: (datum: any) => (datum.data?.kind === 'owner' ? 600 : 400),
          labelFontFamily:
            'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
          labelPlacement: (datum: any) =>
            datum.data?.kind === 'owner' ? 'center' : (datum.data?.placement ?? 'bottom'),
          labelBackground: (datum: any) => datum.data?.kind !== 'owner',
          labelBackgroundFill: palette.labelBg,
          labelBackgroundRadius: 6,
          labelPadding: [2, 6],
        },
        state: {
          active: {
            lineWidth: 2.5,
            stroke: palette.ownerStroke,
            shadowBlur: 18,
            shadowColor: palette.personStroke,
          },
          inactive: { opacity: 0.16 },
          selected: {
            lineWidth: 3,
            stroke: palette.ownerStroke,
            shadowBlur: 24,
            shadowColor: palette.ownerStroke,
          },
        },
      },
      edge: {
        type: 'line',
        style: {
          stroke: (datum: any) =>
            datum.data?.relation === 'member_of' ? palette.edgeGroup : palette.edge,
          lineWidth: 1,
          opacity: 0.55,
        },
        state: {
          active: { stroke: palette.personStroke, lineWidth: 1.6, opacity: 0.85 },
          inactive: { opacity: 0.1 },
        },
      },
      behaviors: [
        'drag-canvas',
        'zoom-canvas',
        'drag-element',
        { type: 'hover-activate', degree: 1, direction: 'both', animation: true },
        { type: 'click-select', animation: true },
        { type: 'auto-adapt-label', padding: 5 },
      ] as never,
    });

    graphRef.current = graph;
    rendering = true;
    void graph
      .render()
      .then(() => {
        if (disposed) return;
        void graph.fitView({} as never, { duration: 400 } as never);
      })
      .catch(() => {})
      .finally(() => {
        rendering = false;
        if (disposed) {
          try {
            graph.destroy();
          } catch {
            // 画布已销毁
          }
        }
      });

    graph.on('afterlayout', () => {
      if (graphRef.current === graph) {
        void graph.fitView({} as never, { duration: 300 } as never);
      }
    });

    graph.on('node:click', (event: any) => {
      const id = event?.target?.id;
      if (typeof id === 'string') {
        const node = nodeMapRef.current.get(id);
        if (node) selectRef.current(node);
      }
    });
    graph.on('canvas:click', () => selectRef.current(null));

    onReady?.({
      fit: () => {
        void graph.fitView({} as never, { duration: 400 } as never);
      },
      focus: (id: string) => {
        void graph.focusElement(id, { duration: 500 } as never);
      },
    });

    return () => {
      disposed = true;
      if (!rendering) {
        graph.destroy();
      }
      graphRef.current = null;
    };
    // 只在主题变化时重建画布
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) return;
    const current = graph;
    graph.setData(toGraphData(nodes, edges));
    void graph.render().then(() => {
      if (graphRef.current !== current) return;
      void graph.fitView({} as never, { duration: 400 } as never);
    });
  }, [nodes, edges]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) return;
    if (selectedId) {
      graph.setElementState(selectedId, ['selected'], true);
    }
  }, [selectedId]);

  return (
    <div className="g6-canvas" ref={containerRef} role="img" aria-label="记忆关系图" />
  );
}
