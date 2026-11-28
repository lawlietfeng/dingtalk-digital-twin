import { useEffect, useMemo, useRef, useState } from 'react';
import { Graph, GraphEvent } from '@antv/g6';
import type { MemoryEdge, MemoryNode, RelationshipState } from '../lib/types';
import {
  buildGraphScene,
  type GraphFilter,
  type GraphScene,
  type GraphSceneStats,
  type GraphViewMode,
} from '../lib/graphScene';

export interface GraphActions {
  fit: () => void;
  focus: (id: string) => void;
  expandGroup: (id: string) => void;
}

interface GraphCanvasProps {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  relationshipStates?: RelationshipState[];
  theme: 'light' | 'dark';
  view: GraphViewMode;
  filter: GraphFilter;
  selectedId: string | null;
  onSelect: (node: MemoryNode | null) => void;
  onOpenGroup?: (node: MemoryNode) => void;
  onShowAllGroups?: () => void;
  onStats?: (stats: GraphSceneStats) => void;
  onReady?: (actions: GraphActions) => void;
}

interface Palette {
  personFill: string;
  personStroke: string;
  memberFill: string;
  memberStroke: string;
  groupFill: string;
  groupStroke: string;
  groupLabel: string;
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
      personFill: 'rgba(95, 156, 188, 0.6)',
      personStroke: 'rgba(164, 211, 230, 0.85)',
      memberFill: 'rgba(95, 156, 188, 0.72)',
      memberStroke: 'rgba(164, 211, 230, 0.9)',
      groupFill: 'rgba(140, 197, 168, 0.08)',
      groupStroke: 'rgba(169, 216, 191, 0.38)',
      groupLabel: '#d9efe3',
      ownerFill: '#6fa8c5',
      ownerStroke: '#a4d3e6',
      ownerLabel: '#102127',
      labelFill: '#eaf4f4',
      labelBg: 'rgba(16, 27, 32, 0.82)',
      edge: 'rgba(164, 211, 230, 0.28)',
      edgeGroup: 'rgba(169, 216, 191, 0.28)',
      ink: '#eaf4f4',
    };
  }
  return {
    personFill: 'rgba(95, 156, 188, 0.34)',
    personStroke: 'rgba(63, 120, 152, 0.6)',
    memberFill: 'rgba(95, 156, 188, 0.52)',
    memberStroke: 'rgba(63, 120, 152, 0.68)',
    groupFill: 'rgba(140, 197, 168, 0.1)',
    groupStroke: 'rgba(79, 132, 104, 0.3)',
    groupLabel: '#315b49',
    ownerFill: '#5f9cbc',
    ownerStroke: '#3f7898',
    ownerLabel: '#f8fcfd',
    labelFill: '#24363a',
    labelBg: 'rgba(251, 254, 253, 0.9)',
    edge: 'rgba(63, 120, 152, 0.26)',
    edgeGroup: 'rgba(79, 132, 104, 0.26)',
    ink: '#24363a',
  };
}

function toGraphData(scene: GraphScene) {
  return {
    nodes: scene.nodes.map((node) => ({
      id: node.id,
      data: node,
      style: {
        x: node.x,
        y: node.y,
        size: node.size,
      },
    })),
    edges: scene.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      data: edge,
    })),
  };
}

export function GraphCanvas({
  nodes,
  edges,
  relationshipStates = [],
  theme,
  view,
  filter,
  selectedId,
  onSelect,
  onOpenGroup,
  onShowAllGroups,
  onStats,
  onReady,
}: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<Graph | null>(null);
  const sceneRef = useRef<GraphScene | null>(null);
  const nodeMapRef = useRef(new Map<string, MemoryNode>());
  const selectRef = useRef(onSelect);
  const openGroupRef = useRef(onOpenGroup);
  const statsRef = useRef(onStats);
  const fitOnRenderRef = useRef(true);
  const selectedElementRef = useRef<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string> | null>(null);
  const [showAllContacts, setShowAllContacts] = useState(false);
  const [lodLevel, setLodLevel] = useState(0);

  useEffect(() => {
    selectRef.current = onSelect;
    openGroupRef.current = onOpenGroup;
    statsRef.current = onStats;
  }, [onSelect, onOpenGroup, onShowAllGroups, onStats]);

  useEffect(() => {
    setExpandedGroups(null);
    setShowAllContacts(false);
    fitOnRenderRef.current = true;
  }, [view, filter, selectedId]);

  const scene = useMemo(
    () =>
      buildGraphScene({
        nodes,
        edges,
        relationshipStates,
        view,
        filter,
        selectedId,
        expandedGroupIds: expandedGroups ?? undefined,
        showAllContacts,
        showAllLabels: lodLevel >= 2,
      }),
    [nodes, edges, relationshipStates, view, filter, selectedId, expandedGroups, showAllContacts, lodLevel],
  );

  useEffect(() => {
    sceneRef.current = scene;
    const map = new Map<string, MemoryNode>();
    const byId = new Map(nodes.map((node) => [node.id, node]));
    for (const item of scene.nodes) {
      const memory = item.memoryId ? byId.get(item.memoryId) : undefined;
      if (memory) map.set(item.id, memory);
    }
    nodeMapRef.current = map;
    statsRef.current?.(scene.stats);
  }, [scene, nodes]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const palette = paletteFor(theme);
    const initialScene = sceneRef.current;
    if (!initialScene) return;

    let disposed = false;
    let rendering = false;
    const graph = new Graph({
      container,
      autoResize: true,
      background: 'transparent',
      data: toGraphData(initialScene),

      node: {
        type: (datum: any) => (datum.data?.shape === 'rect' ? 'rect' : 'circle'),
        style: {
          x: (datum: any) => datum.data?.x ?? 0,
          y: (datum: any) => datum.data?.y ?? 0,
          size: (datum: any) => datum.data?.size ?? 24,
          radius: (datum: any) => (datum.data?.shape === 'rect' ? 14 : 0),
          fill: (datum: any) => {
            const kind = datum.data?.kind;
            if (kind === 'owner') return palette.ownerFill;
            if (kind === 'group') return palette.groupFill;
            if (kind === 'member') return palette.memberFill;
            return palette.personFill;
          },
          stroke: (datum: any) => {
            const kind = datum.data?.kind;
            if (kind === 'owner') return palette.ownerStroke;
            if (kind === 'group') return palette.groupStroke;
            if (kind === 'member') return palette.memberStroke;
            return palette.personStroke;
          },
          lineWidth: (datum: any) => (datum.data?.kind === 'group' ? 1 : 1.2),
          shadowColor: (datum: any) =>
            datum.data?.kind === 'member' ? 'transparent' : palette.personStroke,
          shadowBlur: (datum: any) => {
            const kind = datum.data?.kind;
            if (kind === 'owner') return 14;
            if (kind === 'group') return 0;
            return datum.data?.prominent ? 8 : 0;
          },
          labelText: (datum: any) => datum.data?.label ?? '',
          labelFill: (datum: any) =>
            datum.data?.kind === 'owner'
              ? palette.ownerLabel
              : datum.data?.kind === 'group'
                ? palette.groupLabel
                : palette.labelFill,
          labelFontSize: (datum: any) => {
            const kind = datum.data?.kind;
            if (kind === 'owner') return 16;
            if (kind === 'group') return datum.data?.shape === 'circle' ? 10 : 13;
            return datum.data?.prominent ? 10 : 8.5;
          },
          labelFontWeight: (datum: any) =>
            datum.data?.kind === 'owner' || datum.data?.kind === 'group' ? 600 : 400,
          labelFontFamily:
            'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
          labelPlacement: (datum: any) => {
            const kind = datum.data?.kind;
            if (kind === 'owner') return 'center';
            if (kind === 'group') return datum.data?.shape === 'circle' ? 'bottom' : 'top';
            return 'bottom';
          },
          labelBackground: (datum: any) => datum.data?.kind === 'group' && datum.data?.shape === 'rect',
          labelBackgroundFill: palette.labelBg,
          labelBackgroundRadius: 6,
          labelPadding: [2, 6],
          badges: (datum: any) =>
            datum.data?.badge
              ? [
                  {
                    text: datum.data.badge,
                    placement: 'right-top',
                    fill: '#ffffff',
                    backgroundFill:
                      datum.data?.badgeKind === 'membership'
                        ? 'rgba(108, 176, 139, 0.95)'
                        : palette.ownerFill,
                    fontSize: 9,
                    padding: [1, 4],
                  },
                ]
              : [],
          cursor: 'pointer',
        },
        state: {
          active: {
            lineWidth: 2.4,
            stroke: palette.ownerStroke,
            shadowBlur: 18,
            shadowColor: palette.personStroke,
          },
          inactive: { opacity: 0.14 },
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
          stroke: (datum: any) => {
            if (datum.data?.kind === 'group') return palette.edgeGroup;
            return palette.edge;
          },
          lineWidth: (datum: any) => (datum.data?.kind === 'direct' ? 1.25 : 0.9),
          opacity: (datum: any) => (datum.data?.kind === 'group' ? 0.2 : 0.5),
        },
        state: {
          active: { stroke: palette.personStroke, lineWidth: 1.6, opacity: 0.9 },
          inactive: { opacity: 0.08 },
        },
      },
      behaviors: [
        'drag-canvas',
        'zoom-canvas',
        { type: 'hover-activate', degree: 1, direction: 'both', animation: true },
        { type: 'click-select', animation: true },
        { type: 'auto-adapt-label', padding: 6 },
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

    const sceneNode = (id: string) => sceneRef.current?.nodes.find((node) => node.id === id);

    graph.on('node:click', (event: any) => {
      const id = event?.target?.id;
      if (typeof id !== 'string') return;
      const item = sceneNode(id);
      if (!item) return;
      if (!item.memoryId) return;
      const memory = nodeMapRef.current.get(item.id);
      if (!memory) return;
      if (item.kind === 'group') {
        const isExpanded = sceneRef.current?.expandedGroupIds.includes(memory.id) ?? false;
        const isMega = Number(memory.properties?.member_count ?? 0) > 120;
        if (!isExpanded && !isMega) {
          fitOnRenderRef.current = true;
          setExpandedGroups((current) => {
            const next = new Set(current ?? sceneRef.current?.expandedGroupIds ?? []);
            next.add(memory.id);
            return next;
          });
        }
      }
      selectRef.current(memory);
    });

    graph.on('node:dblclick', (event: any) => {
      const id = event?.target?.id;
      if (typeof id !== 'string') return;
      const item = sceneNode(id);
      if (!item || item.kind !== 'group' || !item.memoryId) return;
      const memory = nodeMapRef.current.get(item.id);
      if (!memory) return;
      const isMega = Number(memory.properties?.member_count ?? 0) > 120;
      if (view === 'all' || isMega) {
        openGroupRef.current?.(memory);
        return;
      }
      setExpandedGroups((current) => {
        const next = new Set(current ?? sceneRef.current?.expandedGroupIds ?? []);
        if (next.has(memory.id)) next.delete(memory.id);
        else next.add(memory.id);
        return next;
      });
      fitOnRenderRef.current = false;
    });

    graph.on('canvas:click', () => selectRef.current(null));
    graph.on(GraphEvent.AFTER_RENDER, () => {
      const zoom = graph.getZoom();
      const next = zoom >= 1.2 ? 2 : zoom >= 0.65 ? 1 : 0;
      setLodLevel((current) => (current === next ? current : next));
    });

    onReady?.({
      fit: () => {
        void graph.fitView({} as never, { duration: 400 } as never);
      },
      focus: (id: string) => {
        const target = sceneRef.current?.nodes.find((node) => node.memoryId === id || node.id === id);
        if (target) void graph.focusElement(target.id, { duration: 500 } as never);
      },
      expandGroup: (id: string) => {
        fitOnRenderRef.current = true;
        setExpandedGroups((current) => {
          const next = new Set(current ?? sceneRef.current?.expandedGroupIds ?? []);
          next.add(id);
          return next;
        });
      },
    });

    return () => {
      disposed = true;
      if (!rendering) {
        graph.destroy();
      }
      graphRef.current = null;
      selectedElementRef.current = null;
    };
    // 只在主题变化时重建画布
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) return;
    const current = graph;
    graph.setData(toGraphData(scene));
    void graph.render().then(() => {
      if (graphRef.current !== current) return;
      if (fitOnRenderRef.current) {
        fitOnRenderRef.current = false;
        void graph.fitView({} as never, { duration: 400 } as never);
      }
    });
  }, [scene]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) return;
    if (selectedElementRef.current && selectedElementRef.current !== selectedId) {
      const previous = sceneRef.current?.nodes.find((node) => node.memoryId === selectedElementRef.current);
      if (previous) graph.setElementState(previous.id, [], true);
    }
    const target = sceneRef.current?.nodes.find(
      (node) => node.memoryId === selectedId && (node.kind === 'group' || node.kind === 'person' || node.kind === 'member' || node.kind === 'owner'),
    );
    if (target) {
      graph.setElementState(target.id, ['selected'], true);
      selectedElementRef.current = selectedId;
    }
  }, [selectedId, scene]);

  return (
    <div className="graph-canvas-shell">
      <div className="g6-canvas" ref={containerRef} role="img" aria-label="记忆关系图" />
      <div className="graph-overlay-chips">
        {scene.stats.overflowContacts > 0 ? (
          <button
            className="button small ghost"
            type="button"
            onClick={() => {
              fitOnRenderRef.current = true;
              setShowAllContacts(true);
            }}
          >
            其他联系人 +{scene.stats.overflowContacts}
          </button>
        ) : null}
        {scene.stats.hiddenGroups > 0 ? (
          <button className="button small ghost" type="button" onClick={() => onShowAllGroups?.()}>
            更多群 +{scene.stats.hiddenGroups}
          </button>
        ) : null}
      </div>
    </div>
  );
}
