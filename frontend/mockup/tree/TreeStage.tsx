/** The tree of the hub (src/hub/tree) with the family of the mock-up in it. */
import { useTree as useAnyTree } from '../../src/hub/tree/TreeStage'
import type { CardSize } from '../../src/hub/tree/layout'
import { useFamily } from '../model/store'

export { TreeLines, TreeStage } from '../../src/hub/tree/TreeStage'
export const useTree = (root: number, size: CardSize) => useAnyTree(useFamily(), root, size)
