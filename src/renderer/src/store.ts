import { create } from 'zustand'
import type { BoardNode, BoardState, Group, Rect, Viewport, Workspace } from '@shared/types'
import { newId } from './ids'

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 2.5

/** Space a group frame keeps around its members. */
export const GROUP_PAD = 24

const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 }

// JSON saves a NaN as null, and a board that comes back with a null zoom never gets drawn.
const isSaneViewport = (vp: Viewport | undefined): vp is Viewport =>
  !!vp && Number.isFinite(vp.x) && Number.isFinite(vp.y) && Number.isFinite(vp.zoom) && vp.zoom > 0

const blankWorkspace = (name: string): Workspace => ({
  id: newId('ws'),
  name,
  viewport: { ...DEFAULT_VIEWPORT },
  nodes: [],
  groups: []
})

interface BoardStore {
  loaded: boolean
  workspaces: Workspace[]
  activeWorkspaceId: string
  activeNodeId: string | null
  /** Group a node being dragged would join if dropped now. */
  dropTargetId: string | null
  /** Group whose name is being edited in place. */
  editingGroupId: string | null

  hydrate(state: BoardState | null): void
  setViewport(viewport: Viewport): void
  addNode(node: BoardNode): void
  updateNode(id: string, patch: Partial<BoardNode>): void
  removeNode(id: string): void
  focusNode(id: string | null): void
  /** Re-decides a node's group from where its center now is, then grows that group to fit it. */
  dropNode(id: string): void
  setDropTarget(id: string | null): void
  setEditingGroup(id: string | null): void
  addGroup(group: Group, memberIds: string[]): void
  updateGroup(id: string, patch: Partial<Group>): void
  /** Moves the frame to (x, y) and its members by the same offset. */
  moveGroup(id: string, x: number, y: number): void
  /** Grows the frame so every member fits inside it again. */
  fitGroup(id: string): void
  /** Removes the frame; its nodes stay where they are. */
  ungroup(id: string): void
  addWorkspace(): void
  renameWorkspace(id: string, name: string): void
  removeWorkspace(id: string): void
  switchWorkspace(id: string): void
}

const mapActive = (s: BoardStore, fn: (w: Workspace) => Workspace): Workspace[] =>
  s.workspaces.map((w) => (w.id === s.activeWorkspaceId ? fn(w) : w))

/** Applies fn to whichever workspace holds the group. */
const mapGroupWs = (s: BoardStore, groupId: string, fn: (w: Workspace) => Workspace): Workspace[] =>
  s.workspaces.map((w) => (w.groups.some((g) => g.id === groupId) ? fn(w) : w))

const contains = (r: Rect, x: number, y: number): boolean => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h

/** Topmost (last drawn) group whose frame contains the point. */
export function groupAt(ws: Workspace, x: number, y: number): Group | undefined {
  return ws.groups.findLast((g) => contains(g, x, y))
}

/** The frame grown, never shrunk, to hold every member with padding. */
function fitted(g: Group, nodes: BoardNode[]): Group {
  const members = nodes.filter((n) => n.groupId === g.id)
  if (members.length === 0) return g
  const x = Math.min(g.x, ...members.map((n) => n.x - GROUP_PAD))
  const y = Math.min(g.y, ...members.map((n) => n.y - GROUP_PAD))
  const r = Math.max(g.x + g.w, ...members.map((n) => n.x + n.w + GROUP_PAD))
  const b = Math.max(g.y + g.h, ...members.map((n) => n.y + n.h + GROUP_PAD))
  return x === g.x && y === g.y && r === g.x + g.w && b === g.y + g.h ? g : { ...g, x, y, w: r - x, h: b - y }
}

const fitGroups = (w: Workspace, ids: Array<string | undefined>): Workspace => ({
  ...w,
  groups: w.groups.map((g) => (ids.includes(g.id) ? fitted(g, w.nodes) : g))
})

export const useBoard = create<BoardStore>()((set, get) => ({
  loaded: false,
  workspaces: [],
  activeWorkspaceId: '',
  activeNodeId: null,
  dropTargetId: null,
  editingGroupId: null,

  hydrate(state) {
    // Boards saved before groups existed have none; drop memberships whose frame is gone.
    const workspaces = state?.workspaces.length
      ? state.workspaces.map((w) => {
          const groups = w.groups ?? []
          const nodes = w.nodes.map((n) =>
            n.groupId && !groups.some((g) => g.id === n.groupId) ? { ...n, groupId: undefined } : n
          )
          const viewport = isSaneViewport(w.viewport) ? w.viewport : { ...DEFAULT_VIEWPORT }
          return { ...w, viewport, nodes, groups }
        })
      : [blankWorkspace('Main')]
    const activeWorkspaceId = workspaces.some((w) => w.id === state?.activeWorkspaceId)
      ? state!.activeWorkspaceId
      : workspaces[0].id
    set({ loaded: true, workspaces, activeWorkspaceId, activeNodeId: null })
  },

  setViewport(viewport) {
    if (!isSaneViewport(viewport)) return
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, viewport.zoom))
    set((s) => ({ workspaces: mapActive(s, (w) => ({ ...w, viewport: { ...viewport, zoom } })) }))
  },

  addNode(node) {
    set((s) => ({ workspaces: mapActive(s, (w) => ({ ...w, nodes: [...w.nodes, node] })) }))
  },

  updateNode(id, patch) {
    set((s) => ({
      workspaces: s.workspaces.map((w) =>
        w.nodes.some((n) => n.id === id)
          ? { ...w, nodes: w.nodes.map((n) => (n.id === id ? ({ ...n, ...patch } as BoardNode) : n)) }
          : w
      )
    }))
  },

  removeNode(id) {
    set((s) => ({
      activeNodeId: s.activeNodeId === id ? null : s.activeNodeId,
      workspaces: s.workspaces.map((w) => ({ ...w, nodes: w.nodes.filter((n) => n.id !== id) }))
    }))
  },

  focusNode(id) {
    if (id === null) {
      set({ activeNodeId: null })
      return
    }
    const ws = activeWorkspace(get())
    const node = ws.nodes.find((n) => n.id === id)
    if (!node) return
    const top = Math.max(0, ...ws.nodes.map((n) => n.z))
    set({ activeNodeId: id })
    if (node.z < top || ws.nodes.filter((n) => n.z === top).length > 1) get().updateNode(id, { z: top + 1 })
  },

  dropNode(id) {
    set((s) => ({
      dropTargetId: null,
      workspaces: s.workspaces.map((w) => {
        const node = w.nodes.find((n) => n.id === id)
        if (!node) return w
        const groupId = groupAt(w, node.x + node.w / 2, node.y + node.h / 2)?.id
        const nodes = groupId === node.groupId ? w.nodes : w.nodes.map((n) => (n.id === id ? { ...n, groupId } : n))
        return fitGroups({ ...w, nodes }, [groupId])
      })
    }))
  },

  setDropTarget(id) {
    if (get().dropTargetId !== id) set({ dropTargetId: id })
  },

  setEditingGroup(id) {
    set({ editingGroupId: id })
  },

  addGroup(group, memberIds) {
    set((s) => ({
      workspaces: mapActive(s, (w) =>
        fitGroups(
          {
            ...w,
            groups: [...w.groups, group],
            nodes: w.nodes.map((n) => (memberIds.includes(n.id) ? { ...n, groupId: group.id } : n))
          },
          [group.id]
        )
      )
    }))
  },

  updateGroup(id, patch) {
    set((s) => ({
      workspaces: mapGroupWs(s, id, (w) => ({ ...w, groups: w.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }))
    }))
  },

  moveGroup(id, x, y) {
    set((s) => ({
      workspaces: mapGroupWs(s, id, (w) => {
        const g = w.groups.find((g) => g.id === id)!
        const dx = x - g.x
        const dy = y - g.y
        if (dx === 0 && dy === 0) return w
        return {
          ...w,
          groups: w.groups.map((g) => (g.id === id ? { ...g, x, y } : g)),
          nodes: w.nodes.map((n) => (n.groupId === id ? { ...n, x: n.x + dx, y: n.y + dy } : n))
        }
      })
    }))
  },

  fitGroup(id) {
    set((s) => ({ workspaces: mapGroupWs(s, id, (w) => fitGroups(w, [id])) }))
  },

  ungroup(id) {
    set((s) => ({
      workspaces: mapGroupWs(s, id, (w) => ({
        ...w,
        groups: w.groups.filter((g) => g.id !== id),
        nodes: w.nodes.map((n) => (n.groupId === id ? { ...n, groupId: undefined } : n))
      }))
    }))
  },

  addWorkspace() {
    const ws = blankWorkspace(`Workspace ${get().workspaces.length + 1}`)
    set((s) => ({ workspaces: [...s.workspaces, ws], activeWorkspaceId: ws.id, activeNodeId: null }))
  },

  renameWorkspace(id, name) {
    set((s) => ({ workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, name } : w)) }))
  },

  removeWorkspace(id) {
    set((s) => {
      if (s.workspaces.length <= 1) return s
      const idx = s.workspaces.findIndex((w) => w.id === id)
      const workspaces = s.workspaces.filter((w) => w.id !== id)
      const activeWorkspaceId =
        s.activeWorkspaceId === id ? workspaces[Math.max(0, idx - 1)].id : s.activeWorkspaceId
      return { workspaces, activeWorkspaceId, activeNodeId: null }
    })
  },

  switchWorkspace(id) {
    set({ activeWorkspaceId: id, activeNodeId: null })
  }
}))

export function activeWorkspace(s: Pick<BoardStore, 'workspaces' | 'activeWorkspaceId'> = useBoard.getState()): Workspace {
  return s.workspaces.find((w) => w.id === s.activeWorkspaceId) ?? s.workspaces[0]
}

export function serialize(s: BoardStore): BoardState {
  return { version: 1, activeWorkspaceId: s.activeWorkspaceId, workspaces: s.workspaces }
}
