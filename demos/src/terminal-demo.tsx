import { Stage } from './kit/stage'
import type { Act } from './kit/act'
import { Phone } from './kit/phone'
import { Tablet } from './tablet'
import { langOf } from './lang'
import { Console } from './terminal/App'
import type { Screen } from './terminal/model'
import './terminal-demo.css'

// The real Terminal, played by a script on an iPad (on a phone, in a phone):
// every village in Serian on one map. The operator taps one without coverage,
// its page opens on red ground, one tap adds it to the rollout plan, and the
// request goes out; the village turns blue on the map.

const VILLAGE = 'v21' // Kampung Riih Mawang, Tebakang, 152 homes
const OTHER = 'v24' // Kampung Lanchang SDA, already in the plan

type S = { stack: Screen[]; plan: string[]; sent: string[] | null }
const HOME: Screen = { k: 'home' }
const AT: Screen[] = [HOME, { k: 'zone', id: 'tebakang' }, { k: 'village', id: VILLAGE }]
const initial: S = { stack: [HOME], plan: [OTHER], sent: null }
const poster: S = { stack: AT, plan: [OTHER], sent: null }

async function script(a: Act<S>) {
  await a.wait(1800)
  await a.click({ at: 'pin', x: 0.5, y: 0.5 })
  await a.set({ stack: AT })
  await a.wait(2200)
  await a.click({ at: 'add', x: 0.6, y: 0.5 })
  await a.set({ plan: [OTHER, VILLAGE] })
  await a.wait(900)
  await a.click({ at: 'add', x: 0.6, y: 0.5 })
  await a.set({ stack: [...AT, { k: 'plan' }] })
  await a.wait(1400)
  await a.click({ at: 'send', x: 0.6, y: 0.5 })
  await a.set({ plan: [], sent: [OTHER, VILLAGE] })
  await a.wait(3200)
}

const date = langOf(document.getElementById('terminalDemo')) === 'ms' ? 'Kha 5 Nov' : 'Thu 5 Nov'

export function TerminalDemo() {
  return (
    <Stage<S>
      width={1072}
      height={600}
      compact={{ below: 700, width: 342, height: 440 }}
      initial={initial}
      poster={poster}
      script={script}
      play="once"
      cursor={{ at: { wide: { x: 900, y: 520 }, compact: { x: 300, y: 420 } }, style: 'circle' }}
      className="td"
    >
      {(s, _rect, layout) => {
        const app = <div className="td-app" {...{ inert: '' }}><Console preview={{ ...s, target: VILLAGE }} /></div>
        return layout === 'compact'
          ? <Phone width={286} time="1:05" dark className="td-phone">{app}</Phone>
          : <Tablet date={date} width={1096} className="td-ipad">{app}</Tablet>
      }}
    </Stage>
  )
}
