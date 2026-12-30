import { DishView } from './dish'
import { TerrainView } from './terrain'

// The 3D half of the Terminal, built on its own (js/scene.js) and fetched
// when a dashboard first shows, so the page never waits for it.
export type { DishView, TerrainView }
export type SceneKit = { DishView: typeof DishView; TerrainView: typeof TerrainView }
;(window as unknown as { __tmScene?: SceneKit }).__tmScene = { DishView, TerrainView }
